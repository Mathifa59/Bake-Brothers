// Entrega C — «Deshacer entrega» (0067): solo Administración, con motivo obligatorio; la base lo vuelve a exigir aunque
// el cambio venga de la API o del panel. Al deshacer, el stock vuelve como devolución al turno ABIERTO del local (nunca al
// turno cerrado de la venta); cobros y comprobante no se tocan y se avisa si hay uno vigente. Al volver a entregar, el
// stock sale otra vez. Contra Postgres real y las rutas reales; solo se mockea la verificación del JWT.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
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
const { withTenantTx } = await import('../src/db.js')

const ADMIN = '77777777-0000-0000-0000-0000000000d1'
const CAJERA = '77777777-0000-0000-0000-0000000000d2'

describe.skipIf(!hayBase)('Deshacer entrega (0067)', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let app: Awaited<ReturnType<typeof buildApp>>
  let sede: string
  let tenantId: string
  let cupcakes: string

  const admin = () => ({ 'x-test-perfiles': 'administracion', 'x-test-id': ADMIN })
  const caja = () => ({ 'x-test-perfiles': 'caja', 'x-test-id': CAJERA, 'x-test-sede': sede })
  const post = (url: string, headers: Record<string, string>, payload: unknown) => app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> })
  const saldo = async () => (await pool.query(`select cantidad from stock where sede_id = $1 and product_id = $2 and product_size_id is null`, [sede, cupcakes])).rows[0].cantidad
  const estado = async (numero: string) => (await pool.query(`select estado from orders where numero = $1`, [numero])).rows[0].estado
  const deshacer = (numero: string, headers: Record<string, string>, motivo: string) => post(`/api/dashboard/orders/${numero}/deshacer-entrega`, headers, { motivo })

  /** Venta de mostrador ya entregada (nace «entregado» y descuenta el stock). */
  const venderEntregado = async (cantidad = 2) => {
    const r = await post('/api/dashboard/orders', admin(), {
      cliente: null,
      tipoEntrega: 'tienda',
      seLlevaAhora: true,
      fechaEntrega: '2032-04-12',
      items: [{ tipo: 'producto', productoId: 'cupcakes-artesanal', cantidad }],
      yaPago: true,
      metodoPago: 'efectivo',
      sedeId: sede,
    })
    expect(r.statusCode, r.body).toBe(201)
    return r.json().numero as string
  }

  beforeAll(async () => {
    app = await buildApp()
    tenantId = (await pool.query(`select id from tenants where slug = 'bake-brothers'`)).rows[0].id
    sede = (await pool.query(`insert into sedes (nombre) values ('Prueba Deshacer Entrega') returning id`)).rows[0].id
    for (const id of [ADMIN, CAJERA]) await pool.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [id])
    await pool.query(
      `insert into usuarios_dashboard (id, rol, sede_id, perfiles, nombre) values
         ($1, 'admin', null, array['administracion'], 'Admin Deshacer'), ($2, 'operador', $3, array['caja'], 'Caja Deshacer')
       on conflict (id) do nothing`,
      [ADMIN, CAJERA, sede]
    )
    cupcakes = (await pool.query(`select id from products where slug = 'cupcakes-artesanal'`)).rows[0].id
    await pool.query(`insert into stock (sede_id, product_id, disponible, cantidad) values ($1, $2, true, 10)`, [sede, cupcakes])
  })

  afterAll(async () => {
    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(`set local session_replication_role = replica`) // registros inmutables: solo en esta limpieza local
      const pedidos = `select id from orders where sede_id = $1`
      await c.query(`delete from comprobantes where order_id in (${pedidos})`, [sede])
      await c.query(`delete from orders_entregas_deshechas where order_id in (${pedidos})`, [sede])
      await c.query(`delete from cobros where order_id in (${pedidos})`, [sede])
      await c.query(`delete from stock_movimientos where sede_id = $1`, [sede])
      await c.query(`delete from caja_movimientos where caja_turno_id in (select id from caja_turnos where sede_id = $1)`, [sede])
      await c.query(`delete from caja_turnos where sede_id = $1`, [sede])
      await c.query(`delete from order_items where order_id in (${pedidos})`, [sede])
      await c.query(`delete from orders where sede_id = $1`, [sede])
      await c.query(`delete from stock where sede_id = $1`, [sede])
      await c.query('commit')
    } finally {
      c.release()
    }
    await pool.query(`delete from usuarios_dashboard where id = any($1::uuid[])`, [[ADMIN, CAJERA]])
    await pool.query(`delete from sedes where id = $1`, [sede])
    await pool.query(`delete from auth.users where id = any($1::uuid[])`, [[ADMIN, CAJERA]])
    await app?.close()
    await pool.end()
  })

  it('Caja no puede deshacer: la API la rechaza y la base también', async () => {
    const numero = await venderEntregado()
    expect((await deshacer(numero, caja(), 'me equivoqué')).statusCode).toBe(403)
    // Aunque alguien salte la API: con Caja como usuario de la transacción, la base no deja el cambio.
    await expect(
      withTenantTx({ tenantId, usuarioId: CAJERA }, async (c) => {
        const id = (await c.query(`select id from orders where numero = $1`, [numero])).rows[0].id
        await c.query(`insert into orders_entregas_deshechas (tenant_id, order_id, motivo, deshecho_por) values ($1, $2, 'por error', $3)`, [tenantId, id, CAJERA])
        await c.query(`update orders set estado = 'out_for_delivery' where id = $1`, [id])
      })
    ).rejects.toMatchObject({ code: '42501' })
    expect(await estado(numero)).toBe('delivered')
  })

  it('el motivo es obligatorio: sin motivo la API responde 400 y la base no deja deshacer sin registrarlo', async () => {
    const numero = await venderEntregado()
    expect((await deshacer(numero, admin(), '')).statusCode).toBe(400)
    expect((await deshacer(numero, admin(), '  ')).statusCode).toBe(400)
    await expect(
      withTenantTx({ tenantId, usuarioId: ADMIN }, (c) => c.query(`update orders set estado = 'out_for_delivery' where numero = $1`, [numero]))
    ).rejects.toMatchObject({ code: '23514' })
    expect(await estado(numero)).toBe('delivered')
  })

  it('Administración deshace: vuelve a «Listo», el stock regresa y queda quién, cuándo y por qué; al reentregar sale de nuevo', async () => {
    const antes = await saldo()
    const numero = await venderEntregado(3)
    expect(await saldo()).toBe(antes - 3)
    const r = await deshacer(numero, admin(), 'Se marcó entregado por error')
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toMatchObject({ numero, estado: 'out_for_delivery', comprobanteVigente: null, aviso: null })
    expect(await estado(numero)).toBe('out_for_delivery')
    expect(await saldo()).toBe(antes)
    const registro = (
      await pool.query(`select d.motivo, d.deshecho_por, d.deshecho_en from orders_entregas_deshechas d join orders o on o.id = d.order_id where o.numero = $1`, [numero])
    ).rows
    expect(registro).toHaveLength(1)
    expect(registro[0]).toMatchObject({ motivo: 'Se marcó entregado por error', deshecho_por: ADMIN })
    expect(registro[0].deshecho_en).toBeInstanceOf(Date)
    const dev = (
      await pool.query(`select m.cantidad, m.creado_por from stock_movimientos m join orders o on o.id = m.order_id where o.numero = $1 and m.tipo = 'devolucion'`, [numero])
    ).rows
    expect(dev).toEqual([{ cantidad: 3, creado_por: ADMIN }])
    // Un pedido que ya no está entregado no se vuelve a deshacer.
    expect((await deshacer(numero, admin(), 'otra vez')).json().error).toBe('PEDIDO_NO_ENTREGADO')
    // Al volver a entregarlo, el stock sale otra vez (una sola vez).
    await pool.query(`update orders set estado = 'delivered' where numero = $1`, [numero])
    expect(await saldo()).toBe(antes - 3)
  })

  it('la devolución va al turno ABIERTO del local; el turno cerrado de la venta no cambia; sin turno abierto, sin turno', async () => {
    const abrir = async () =>
      (await pool.query(`insert into caja_turnos (tenant_id, sede_id, numero_turno, responsable_id, efectivo_inicial) values ($1, $2, 1, $3, 0) returning id`, [tenantId, sede, ADMIN])).rows[0].id
    const cerrar = (id: string) => pool.query(`update caja_turnos set cerrado_en = now(), cerrado_por = $2, arqueo = '[]'::jsonb where id = $1`, [id, ADMIN])
    const turnoA = await abrir()
    const numero = await venderEntregado(1)
    await cerrar(turnoA)
    const fotoA = (await pool.query(`select * from caja_turnos where id = $1`, [turnoA])).rows[0]
    const turnoB = await abrir()
    expect((await deshacer(numero, admin(), 'no se lo llevó')).statusCode).toBe(200)
    const dev = (await pool.query(`select m.caja_turno_id from stock_movimientos m join orders o on o.id = m.order_id where o.numero = $1 and m.tipo = 'devolucion'`, [numero])).rows
    expect(dev).toEqual([{ caja_turno_id: turnoB }])
    expect((await pool.query(`select * from caja_turnos where id = $1`, [turnoA])).rows[0]).toEqual(fotoA)

    await cerrar(turnoB)
    await pool.query(`update orders set estado = 'delivered' where numero = $1`, [numero])
    expect((await deshacer(numero, admin(), 'de nuevo por error')).statusCode).toBe(200)
    const ultima = (
      await pool.query(
        `select m.caja_turno_id from stock_movimientos m join orders o on o.id = m.order_id where o.numero = $1 and m.tipo = 'devolucion' order by m.creado_en desc limit 1`,
        [numero]
      )
    ).rows[0]
    expect(ultima.caja_turno_id).toBeNull()
  })

  it('no toca cobros ni el comprobante; si hay uno vigente, avisa que se emita una nota de crédito', async () => {
    const numero = await venderEntregado(1)
    const id = (await pool.query(`select id from orders where numero = $1`, [numero])).rows[0].id
    await pool.query(
      `insert into comprobantes (tenant_id, order_id, emisor, entorno, tipo, serie, correlativo, fecha_emision, receptor_tipo_doc, receptor_doc, receptor_nombre, gravado, igv, total, payload, estado)
       values ($1, $2, 'baker_brothers', 'demo', 'boleta', 'BZZ9', 999001, current_date, '0', '-', 'CLIENTE SIN NOMBRE', 1, 0.18, 1.18, '{}'::jsonb, 'aceptado')`,
      [tenantId, id]
    )
    const cobrosAntes = (await pool.query(`select * from cobros where order_id = $1 order by id`, [id])).rows
    const r = await deshacer(numero, admin(), 'el cliente lo devolvió')
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toMatchObject({
      comprobanteVigente: { numero: 'BZZ9-00999001', estado: 'aceptado' },
      aviso: 'El comprobante sigue vigente. Si la venta no se hizo, emite una nota de crédito.',
    })
    expect((await pool.query(`select * from cobros where order_id = $1 order by id`, [id])).rows).toEqual(cobrosAntes)
    expect((await pool.query(`select estado from comprobantes where order_id = $1`, [id])).rows).toEqual([{ estado: 'aceptado' }])
  })
})
