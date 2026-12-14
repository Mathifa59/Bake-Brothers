// Hallazgos de la prueba de la Entrega C en producción (2026-12-14), migración 0068:
//  1. Una venta de mostrador («Se lleva ahora», en caja) no es un encargo: queda marcada y no entra al plan de
//     producción ni a la hoja de agendados. Un encargo con fecha de entrega sí.
//  2. Al entregar un pedido, la salida de stock (venta) queda en el turno de caja abierto del local; sin turno
//     abierto, sin turno.
// Contra Postgres real y las rutas reales; solo se mockea la verificación del JWT. Local y cuentas temporales.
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
const { cargarAgendados } = await import('../src/services/planProduccionDia.js')

const CAJERA = '77777777-0000-0000-0000-0000000000d1'
const ADMIN = '77777777-0000-0000-0000-0000000000d2'

describe.skipIf(!hayBase)('Hallazgos de la Entrega C (0068)', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let app: Awaited<ReturnType<typeof buildApp>>
  let sede: string
  let tenantId: string
  let cupcakes: string
  let hoy = ''

  const caja = { 'x-test-perfiles': 'caja', 'x-test-id': CAJERA, 'x-test-sede': '' }
  const admin = { 'x-test-perfiles': 'administracion', 'x-test-id': ADMIN }
  const post = (url: string, headers: Record<string, string>, payload: unknown) => app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> })
  const get = (url: string, headers: Record<string, string>) => app.inject({ method: 'GET', url, headers })

  const mostrador = () =>
    post('/api/dashboard/orders', caja, {
      cliente: null,
      tipoEntrega: 'tienda',
      seLlevaAhora: true,
      fechaEntrega: '2032-04-12',
      items: [{ tipo: 'producto', productoId: 'cupcakes-artesanal', cantidad: 2 }],
      yaPago: true,
      metodoPago: 'efectivo',
      sedeId: sede,
    })
  const encargo = (cantidad: number) =>
    post('/api/dashboard/orders', admin, {
      cliente: null,
      tipoEntrega: 'tienda',
      fechaEntrega: hoy,
      horario: '5:00 pm',
      items: [{ tipo: 'producto', productoId: 'cupcakes-artesanal', cantidad }],
      yaPago: false,
      sedeId: sede,
    })
  const entregar = async (numero: string) => {
    for (const estado of ['in_production', 'out_for_delivery', 'delivered']) {
      await pool.query(`update orders set estado = $2 where numero = $1`, [numero, estado])
    }
  }
  const salidasDe = async (numero: string) =>
    (
      await pool.query(
        `select m.tipo, m.cantidad, m.caja_turno_id from stock_movimientos m join orders o on o.id = m.order_id
          where o.numero = $1 and m.tipo in ('venta', 'canje') order by m.creado_en, m.id`,
        [numero]
      )
    ).rows

  beforeAll(async () => {
    app = await buildApp()
    tenantId = (await pool.query(`select id from tenants limit 1`)).rows[0].id
    sede = (await pool.query(`insert into sedes (nombre) values ('Prueba Hallazgos C') returning id`)).rows[0].id
    caja['x-test-sede'] = sede
    for (const id of [CAJERA, ADMIN]) await pool.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [id])
    await pool.query(
      `insert into usuarios_dashboard (id, rol, sede_id, perfiles, nombre) values
         ($1, 'operador', $3, array['caja'], 'Cajera Hallazgos'), ($2, 'admin', null, array['administracion'], 'Admin Hallazgos')
       on conflict (id) do nothing`,
      [CAJERA, ADMIN, sede]
    )
    cupcakes = (await pool.query(`select id from products where slug = 'cupcakes-artesanal'`)).rows[0].id
    await pool.query(`insert into stock (sede_id, product_id, disponible, cantidad) values ($1, $2, true, 20)`, [sede, cupcakes])
  })

  afterAll(async () => {
    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(`set local session_replication_role = replica`)
      const turnos = `select id from caja_turnos where sede_id = $1`
      await c.query(`delete from caja_movimientos where caja_turno_id in (${turnos})`, [sede])
      await c.query(`delete from cobros where order_id in (select id from orders where sede_id = $1)`, [sede])
      await c.query(`delete from stock_movimientos where sede_id = $1`, [sede])
      await c.query(`delete from order_items where order_id in (select id from orders where sede_id = $1)`, [sede])
      await c.query(`delete from orders where sede_id = $1`, [sede])
      await c.query(`delete from caja_turnos where sede_id = $1`, [sede])
      await c.query(`delete from stock where sede_id = $1`, [sede])
      await c.query('commit')
    } finally {
      c.release()
    }
    await pool.query(`delete from usuarios_dashboard where id = any($1::uuid[])`, [[CAJERA, ADMIN]])
    await pool.query(`delete from sedes where id = $1`, [sede])
    await pool.query(`delete from auth.users where id = any($1::uuid[])`, [[CAJERA, ADMIN]])
    await pool.query(`delete from customers where nombre = 'Cliente varios' and id not in (select customer_id from orders)`)
    await app.close()
    await pool.end()
  })

  let turno = ''
  let encargoNumero = ''

  it('una venta de mostrador queda marcada y NO entra al plan ni a agendados; un encargo con fecha sí', async () => {
    turno = (await post('/api/dashboard/caja/abrir', caja, { efectivoInicial: 50 })).json().turno.id
    const v = await mostrador()
    expect(v.statusCode).toBe(201)
    const venta = (await pool.query(`select es_mostrador, fecha_entrega::text as fecha from orders where numero = $1`, [v.json().numero])).rows[0]
    expect(venta.es_mostrador).toBe(true)
    hoy = venta.fecha

    const e = await encargo(3)
    expect(e.statusCode).toBe(201)
    encargoNumero = e.json().numero
    expect((await pool.query(`select es_mostrador from orders where numero = $1`, [encargoNumero])).rows[0].es_mostrador).toBe(false)

    const plan = (await get(`/api/dashboard/produccion/plan?fecha=${hoy}&sedeId=${sede}`, admin)).json()
    const linea = plan.lineas.find((l: { productId: string }) => l.productId === cupcakes)
    expect(linea?.porPedido).toBe(3) // solo el encargo: los 2 de mostrador no se producen por pedido

    const c = await pool.connect()
    try {
      const agendados = await cargarAgendados(c, tenantId, hoy, sede)
      const numeros = agendados.map((g) => g.pedido)
      expect(numeros).toContain(encargoNumero)
      expect(numeros).not.toContain(v.json().numero)
    } finally {
      c.release()
    }
  })

  it('al entregar, la venta sale en el turno de caja abierto del local', async () => {
    await entregar(encargoNumero)
    const salidas = await salidasDe(encargoNumero)
    expect(salidas).toHaveLength(1)
    expect(salidas[0]).toMatchObject({ tipo: 'venta', cantidad: -3, caja_turno_id: turno })
  })

  it('sin turno abierto, la venta al entregar queda sin turno', async () => {
    const t = (await get('/api/dashboard/caja', caja)).json().abierto
    const contado = Object.fromEntries(t.arqueo.map((l: { medio: string; esperado: number }) => [l.medio, l.esperado]))
    expect((await post('/api/dashboard/caja/cerrar', caja, { contado })).statusCode).toBe(200)
    const e = await encargo(1)
    expect(e.statusCode).toBe(201)
    await entregar(e.json().numero)
    const salidas = await salidasDe(e.json().numero)
    expect(salidas).toHaveLength(1)
    expect(salidas[0]).toMatchObject({ tipo: 'venta', cantidad: -1, caja_turno_id: null })
  })
})
