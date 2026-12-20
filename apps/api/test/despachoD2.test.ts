// Fase 2 · D2 (0071): empaque, despacho con entregas parciales, merma y etiquetas.
//  - Empacar: parcial no cambia nada; completo deja el pedido «Empacado» (en «Listo»).
//  - Entrega parcial: sale del stock solo lo entregado y libera esa parte de la reserva; el pedido sigue abierto.
//  - Entrega del resto: pasa a «Entregado» sin salidas dobles.
//  - Deshacer: una entrega parcial (devuelve y vuelve a reservar) y la entrega completa (0067: devuelve todo).
//  - Caja ve un pedido de ayer con entrega parcial; Métricas cuenta solo lo entregado mientras siga abierto.
//  - Merma con motivo de la lista; «otro» pide nota.
// Contra Postgres real y las rutas reales; solo se mockea la verificación del JWT. Local y cuentas temporales.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
import { fechaLimaISO, sumarDiasISO } from '@bakebrothers/domain'
import { DATABASE_URL_PLACEHOLDER } from './testEnv.js'

const hayBase = !!process.env.DATABASE_URL && process.env.DATABASE_URL !== DATABASE_URL_PLACEHOLDER

vi.mock('../src/auth/verificarJwtOperador.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/auth/verificarJwtOperador.js')>()),
  verificarJwtOperador: async (
    req: { headers: Record<string, string | undefined>; operador?: unknown },
    reply: { code: (n: number) => { send: (b: unknown) => unknown } }
  ) => {
    const perfiles = req.headers['x-test-perfiles']
    if (!perfiles) return reply.code(401).send({ error: 'NO_AUTORIZADO' })
    const lista = perfiles.split(',')
    req.operador = { id: req.headers['x-test-id'], rol: lista.includes('administracion') ? 'admin' : 'operador', sedeId: req.headers['x-test-sede'] ?? null, perfiles: lista }
  },
}))

const { buildApp } = await import('../src/app.js')

const CAJERA = '77777777-0000-0000-0000-0000000000e1'
const ADMIN = '77777777-0000-0000-0000-0000000000e2'
const OTRA = '77777777-0000-0000-0000-0000000000e3'

describe.skipIf(!hayBase)('Fase 2 · D2: empaque, despacho, merma (0071)', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let app: Awaited<ReturnType<typeof buildApp>>
  let sede = ''
  let otraSede = ''
  let cupcakes = ''
  let precio = 0
  const hoy = fechaLimaISO(new Date())
  const ayer = sumarDiasISO(hoy, -1)

  const caja = { 'x-test-perfiles': 'caja', 'x-test-id': CAJERA, 'x-test-sede': '' }
  const otra = { 'x-test-perfiles': 'caja', 'x-test-id': OTRA, 'x-test-sede': '' }
  const admin = { 'x-test-perfiles': 'administracion', 'x-test-id': ADMIN }
  const post = (url: string, headers: Record<string, string>, payload: unknown) => app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> })
  const get = (url: string, headers: Record<string, string>) => app.inject({ method: 'GET', url, headers })

  /** Encargo de cupcakes en el local, llevado a «Listo», con su reserva hecha. */
  const encargoListo = async (cantidad: number, fecha = hoy) => {
    const r = await post('/api/dashboard/orders', admin, {
      cliente: null,
      tipoEntrega: 'tienda',
      fechaEntrega: hoy,
      horario: '5:00 pm',
      items: [{ tipo: 'producto', productoId: 'cupcakes-artesanal', cantidad }],
      yaPago: true,
      metodoPago: 'efectivo',
      sedeId: sede,
    })
    expect(r.statusCode).toBe(201)
    const numero = r.json().numero as string
    const o = (await pool.query(`select id, tenant_id from orders where numero = $1`, [numero])).rows[0]
    for (const e of ['in_production', 'out_for_delivery']) await pool.query(`update orders set estado = $2 where id = $1`, [o.id, e])
    await pool.query(
      `insert into stock_movimientos (tenant_id, sede_id, product_id, tipo, cantidad, order_id) values ($1, $2, $3, 'reserva', $4, $5)`,
      [o.tenant_id, sede, cupcakes, cantidad, o.id]
    )
    if (fecha !== hoy) {
      await pool.query(`update orders set fecha_entrega = $2, creado_en = creado_en - interval '1 day' where id = $1`, [o.id, fecha])
    }
    const item = (await pool.query(`select id from order_items where order_id = $1`, [o.id])).rows[0].id as string
    return { numero, id: o.id as string, item }
  }
  const stock = async () => (await pool.query(`select cantidad, reservado from stock where sede_id = $1 and product_id = $2`, [sede, cupcakes])).rows[0]
  const pedido = async (id: string) =>
    (await pool.query(`select estado, empacado_en, entrega_parcial_en, monto_entregado::float as monto from orders where id = $1`, [id])).rows[0]
  const salidas = async (id: string) =>
    Number((await pool.query(`select coalesce(-sum(cantidad), 0) as n from stock_movimientos where order_id = $1 and tipo in ('venta','canje')`, [id])).rows[0].n) -
    Number((await pool.query(`select coalesce(sum(cantidad), 0) as n from stock_movimientos where order_id = $1 and tipo = 'devolucion'`, [id])).rows[0].n)

  beforeAll(async () => {
    app = await buildApp()
    sede = (await pool.query(`insert into sedes (nombre) values ('Prueba D2') returning id`)).rows[0].id
    otraSede = (await pool.query(`insert into sedes (nombre) values ('Prueba D2 otra') returning id`)).rows[0].id
    caja['x-test-sede'] = sede
    otra['x-test-sede'] = otraSede
    for (const id of [CAJERA, ADMIN, OTRA]) await pool.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [id])
    await pool.query(
      `insert into usuarios_dashboard (id, rol, sede_id, perfiles, nombre) values
         ($1, 'operador', $4, array['caja'], 'Cajera D2'), ($2, 'admin', null, array['administracion'], 'Admin D2'),
         ($3, 'operador', $5, array['caja'], 'Cajera otra D2')
       on conflict (id) do nothing`,
      [CAJERA, ADMIN, OTRA, sede, otraSede]
    )
    const p = (await pool.query(`select id, precio_base::float as precio from products where slug = 'cupcakes-artesanal'`)).rows[0]
    cupcakes = p.id
    precio = p.precio
    await pool.query(`insert into stock (sede_id, product_id, disponible, cantidad) values ($1, $2, true, 40)`, [sede, cupcakes])
  })

  afterAll(async () => {
    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(`set local session_replication_role = replica`)
      const pedidos = `select id from orders where sede_id = any($1::uuid[])`
      await c.query(`delete from entregas_pedido_items where entrega_id in (select id from entregas_pedido where order_id in (${pedidos}))`, [[sede, otraSede]])
      await c.query(`delete from entregas_pedido where order_id in (${pedidos})`, [[sede, otraSede]])
      await c.query(`delete from orders_entregas_deshechas where order_id in (${pedidos})`, [[sede, otraSede]])
      await c.query(`delete from cobros where order_id in (${pedidos})`, [[sede, otraSede]])
      await c.query(`delete from caja_movimientos where caja_turno_id in (select id from caja_turnos where sede_id = any($1::uuid[]))`, [[sede, otraSede]])
      await c.query(`delete from stock_movimientos where sede_id = any($1::uuid[])`, [[sede, otraSede]])
      await c.query(`delete from order_items where order_id in (${pedidos})`, [[sede, otraSede]])
      await c.query(`delete from orders where sede_id = any($1::uuid[])`, [[sede, otraSede]])
      await c.query(`delete from caja_turnos where sede_id = any($1::uuid[])`, [[sede, otraSede]])
      await c.query(`delete from stock where sede_id = any($1::uuid[])`, [[sede, otraSede]])
      await c.query('commit')
    } finally {
      c.release()
    }
    await pool.query(`delete from usuarios_dashboard where id = any($1::uuid[])`, [[CAJERA, ADMIN, OTRA]])
    await pool.query(`delete from sedes where id = any($1::uuid[])`, [[sede, otraSede]])
    await pool.query(`delete from auth.users where id = any($1::uuid[])`, [[CAJERA, ADMIN, OTRA]])
    await pool.query(`delete from customers where nombre = 'Cliente varios' and id not in (select customer_id from orders)`)
    await app.close()
    await pool.end()
  })

  it('empaque: parcial no lo da por empacado; completo sí, y sigue en «Listo»', async () => {
    const e = await encargoListo(4)
    let r = await post(`/api/dashboard/orders/${e.numero}/empaque`, caja, { lineas: [{ itemId: e.item, cantidad: 3 }] })
    expect(r.statusCode).toBe(200)
    expect(r.json().empacado).toBe(false)
    expect((await pedido(e.id)).empacado_en).toBeNull()
    r = await post(`/api/dashboard/orders/${e.numero}/empaque`, caja, { lineas: [{ itemId: e.item, cantidad: 4 }] })
    expect(r.json().empacado).toBe(true)
    const p = await pedido(e.id)
    expect(p.estado).toBe('out_for_delivery')
    expect(p.empacado_en).not.toBeNull()
    expect((await post(`/api/dashboard/orders/${e.numero}/empaque`, caja, { lineas: [{ itemId: e.item, cantidad: 5 }] })).statusCode).toBe(400)
    const lista = (await get(`/api/dashboard/despacho?fecha=${hoy}`, caja)).json().pedidos
    expect(lista.find((x: { numero: string }) => x.numero === e.numero)?.despacho).toBe('empacado')
  })

  let parcial: Awaited<ReturnType<typeof encargoListo>>
  it('entrega parcial: sale solo lo entregado, libera esa parte de la reserva y el pedido sigue abierto', async () => {
    const antes = await stock()
    parcial = await encargoListo(10)
    const s0 = await stock()
    expect(s0.reservado - antes.reservado).toBe(10)
    const r = await post(`/api/dashboard/orders/${parcial.numero}/entregas`, caja, { lineas: [{ itemId: parcial.item, cantidad: 6 }], nota: 'faltaron 4' })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toMatchObject({ completa: false, entrega: 1 })
    const s1 = await stock()
    expect(s1.cantidad).toBe(s0.cantidad - 6)
    expect(s1.reservado).toBe(s0.reservado - 6)
    const p = await pedido(parcial.id)
    expect(p.estado).toBe('out_for_delivery')
    expect(p.entrega_parcial_en).not.toBeNull()
    expect(p.monto).toBeCloseTo(precio * 6, 2)
    expect(await salidas(parcial.id)).toBe(6)
    // No se puede entregar más de lo que falta.
    expect((await post(`/api/dashboard/orders/${parcial.numero}/entregas`, caja, { lineas: [{ itemId: parcial.item, cantidad: 5 }] })).statusCode).toBe(400)
    // Otro local no lo despacha.
    expect((await post(`/api/dashboard/orders/${parcial.numero}/entregas`, otra, { lineas: [{ itemId: parcial.item, cantidad: 1 }] })).statusCode).toBe(403)
  })

  it('Métricas cuenta solo lo entregado mientras el pedido siga abierto', async () => {
    const c = await pool.connect()
    try {
      await c.query('begin')
      const v = (
        await c.query(`select venta_del_pedido(estado, entrega_parcial_en, total, monto_entregado)::float as v, total::float as total from orders where id = $1`, [parcial.id])
      ).rows[0]
      expect(v.v).toBeCloseTo(precio * 6, 2)
      expect(v.total).toBeGreaterThan(v.v)
      await c.query(`set local role authenticated`)
      await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: ADMIN, role: 'authenticated' }), ADMIN])
      const prods = (await c.query(`select cantidad::int from metricas_productos_vendidos($1, $1, $2) where id = $3`, [hoy, sede, cupcakes])).rows
      // Los 4 del pedido empacado (abierto, sin entregas: cuenta entero) + los 6 entregados de este.
      expect(prods[0]?.cantidad).toBe(4 + 6)
      await c.query('rollback')
    } finally {
      c.release()
    }
  })

  it('entrega del resto: pasa a «Entregado» sin salidas dobles', async () => {
    const s0 = await stock()
    const r = await post(`/api/dashboard/orders/${parcial.numero}/entregas`, caja, { lineas: [{ itemId: parcial.item, cantidad: 4 }] })
    expect(r.json()).toMatchObject({ completa: true, entrega: 2 })
    const s1 = await stock()
    expect(s1.cantidad).toBe(s0.cantidad - 4)
    expect(s1.reservado).toBe(s0.reservado - 4)
    expect((await pedido(parcial.id)).estado).toBe('delivered')
    expect(await salidas(parcial.id)).toBe(10)
  })

  it('deshacer la entrega completa (0067) devuelve todo y deja las entregas deshechas', async () => {
    const s0 = await stock()
    const r = await post(`/api/dashboard/orders/${parcial.numero}/deshacer-entrega`, admin, { motivo: 'prueba D2' })
    expect(r.statusCode).toBe(200)
    expect((await stock()).cantidad).toBe(s0.cantidad + 10)
    expect(await salidas(parcial.id)).toBe(0)
    const vigentes = (await pool.query(`select count(*)::int as n from entregas_pedido where order_id = $1 and deshecha_en is null`, [parcial.id])).rows[0].n
    expect(vigentes).toBe(0)
    expect((await pool.query(`select cantidad_entregada from order_items where id = $1`, [parcial.item])).rows[0].cantidad_entregada).toBe(0)
  })

  it('deshacer una entrega parcial: vuelve al stock y a la reserva', async () => {
    const e = await encargoListo(5)
    const s0 = await stock()
    const r = await post(`/api/dashboard/orders/${e.numero}/entregas`, caja, { lineas: [{ itemId: e.item, cantidad: 2 }] })
    const entregaId = (await pool.query(`select id from entregas_pedido where order_id = $1`, [e.id])).rows[0].id
    expect(r.statusCode).toBe(200)
    expect((await post(`/api/dashboard/orders/${e.numero}/entregas/${entregaId}/deshacer`, caja, { motivo: 'no' })).statusCode).toBe(403)
    const d = await post(`/api/dashboard/orders/${e.numero}/entregas/${entregaId}/deshacer`, admin, { motivo: 'se registró por error' })
    expect(d.statusCode).toBe(200)
    const s1 = await stock()
    expect(s1.cantidad).toBe(s0.cantidad)
    expect(s1.reservado).toBe(s0.reservado)
    const p = await pedido(e.id)
    expect(p.entrega_parcial_en).toBeNull()
    expect(p.monto).toBe(0)
  })

  it('Caja ve hoy un pedido de ayer con entrega parcial; uno de ayer sin nada pendiente no', async () => {
    const conParcial = await encargoListo(3, ayer)
    const sinNada = await encargoListo(3, ayer)
    expect((await post(`/api/dashboard/orders/${conParcial.numero}/entregas`, caja, { lineas: [{ itemId: conParcial.item, cantidad: 1 }] })).statusCode).toBe(200)
    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(`set local role authenticated`)
      await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: CAJERA, role: 'authenticated' }), CAJERA])
      const vistos = (await c.query(`select numero from orders where numero = any($1)`, [[conParcial.numero, sinNada.numero]])).rows.map((x) => x.numero)
      expect(vistos).toEqual([conParcial.numero])
      await c.query('rollback')
    } finally {
      c.release()
    }
    const lista = (await get(`/api/dashboard/despacho?fecha=${hoy}`, caja)).json().pedidos.map((x: { numero: string }) => x.numero)
    expect(lista).toContain(conParcial.numero)
    expect(lista).not.toContain(sinNada.numero)
  })

  it('un pedido anulado no se entrega', async () => {
    const e = await encargoListo(1)
    await pool.query(`update orders set estado = 'cancelled' where id = $1`, [e.id])
    expect((await post(`/api/dashboard/orders/${e.numero}/entregas`, caja, { lineas: [{ itemId: e.item, cantidad: 1 }] })).statusCode).toBe(409)
  })

  it('merma: con motivo de la lista, valorizada y en el turno; «otro» pide nota', async () => {
    const turno = (await post('/api/dashboard/caja/abrir', caja, { efectivoInicial: 0 })).json().turno.id
    const s0 = await stock()
    expect((await post('/api/dashboard/produccion/merma', caja, { productId: cupcakes, tamano: null, cantidad: 2, motivo: 'otro' })).statusCode).toBe(400)
    const r = await post('/api/dashboard/produccion/merma', caja, { productId: cupcakes, tamano: null, cantidad: 2, motivo: 'quemado' })
    expect(r.statusCode).toBe(201)
    expect(r.json().valor).toBeCloseTo(precio * 2, 2)
    expect((await stock()).cantidad).toBe(s0.cantidad - 2)
    const m = (await pool.query(`select merma_motivo, motivo, valor_unitario::float as v, caja_turno_id from stock_movimientos where id = $1`, [r.json().id])).rows[0]
    expect(m).toMatchObject({ merma_motivo: 'quemado', motivo: 'Quemado', v: precio, caja_turno_id: turno })
    const plan = (await get(`/api/dashboard/produccion/plan?fecha=${hoy}&sedeId=${sede}`, admin)).json()
    expect(plan.mermas.find((x: { productId: string }) => x.productId === cupcakes)?.cantidad).toBe(2)
  })

  it('etiquetas de bandeja: PDF de 80 mm', async () => {
    const r = await get(`/api/dashboard/produccion/etiquetas.pdf?fecha=${hoy}&sedeId=${sede}&productId=${cupcakes}`, admin)
    expect(r.statusCode).toBe(200)
    expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF')
  })
})
