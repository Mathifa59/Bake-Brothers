// Caja ve y cambia solo los pedidos del día de su local, también en la base (0066). Probado con el rol REAL
// `authenticated` y los claims del JWT, dentro de una transacción que se deshace (misma técnica que rlsPerfiles).
// Los perfiles se suman: Caja + Producción en el mismo local ve todo su local, como Producción.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import pg from 'pg'
import { DATABASE_URL_PLACEHOLDER } from './testEnv.js'

const hayBase = !!process.env.DATABASE_URL && process.env.DATABASE_URL !== DATABASE_URL_PLACEHOLDER

const U = {
  caja: '66666666-0000-0000-0000-000000000001',
  produccion: '66666666-0000-0000-0000-000000000002',
  cajaYProduccion: '66666666-0000-0000-0000-000000000003',
  venta: '66666666-0000-0000-0000-000000000004',
  admin: '66666666-0000-0000-0000-000000000005',
}

describe.skipIf(!hayBase)('Caja: solo los pedidos del día, también en la base', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let c: pg.PoolClient
  let puede = false
  const ids: Record<'hoy' | 'registradoHoy' | 'viejo' | 'futuroViejo', string> = { hoy: '', registradoHoy: '', viejo: '', futuroViejo: '' }
  let clienteViejo = ''

  async function como<T>(uid: string, fn: () => Promise<T>): Promise<T> {
    await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: uid, role: 'authenticated' }), uid])
    await c.query('set local role authenticated')
    try {
      return await fn()
    } finally {
      await c.query('reset role')
    }
  }
  const visibles = (uid: string) =>
    como(uid, async () => (await c.query(`select numero from orders where numero like 'CDD-%' order by numero`)).rows.map((r) => r.numero as string))

  beforeAll(async () => {
    c = await pool.connect()
    await c.query('begin')
    try {
      await c.query('savepoint p')
      await c.query('set local role authenticated')
      await c.query('reset role')
      await c.query('release savepoint p')
      puede = true
    } catch {
      await c.query('rollback to savepoint p')
      return
    }
    const t = (await c.query(`select id from tenants where slug = 'bake-brothers'`)).rows[0].id
    const sede = (await c.query(`insert into sedes (nombre) values ('Caja del día') returning id`)).rows[0].id
    for (const id of Object.values(U)) await c.query(`insert into auth.users (id) values ($1)`, [id])
    const cuentas: [string, string[], string | null][] = [
      [U.caja, ['caja'], sede],
      [U.produccion, ['produccion'], sede],
      [U.cajaYProduccion, ['caja', 'produccion'], sede],
      [U.venta, ['venta_digital'], null],
      [U.admin, ['administracion'], null],
    ]
    for (const [id, perfiles, s] of cuentas) await c.query(`insert into usuarios_dashboard (id, rol, sede_id, perfiles) values ($1, 'operador', $2, $3)`, [id, s, perfiles])
    const hoy = `(now() at time zone 'America/Lima')::date`
    const pedido = async (numero: string, fecha: string, creado: string, nombre: string) => {
      const cli = (await c.query(`insert into customers (tenant_id, nombre) values ($1, $2) returning id`, [t, nombre])).rows[0].id
      const id = (
        await c.query(
          `insert into orders (tenant_id, numero, customer_id, canal, estado, tipo_entrega, sede_id, fecha_entrega, horario_entrega, metodo_pago, subtotal, total, creado_en)
           values ($1, $2, $3, 'presencial', 'confirmed', 'tienda', $4, ${fecha}, '4pm', 'efectivo', 10, 10, ${creado}) returning id`,
          [t, numero, cli, sede]
        )
      ).rows[0].id
      return { id, cli }
    }
    ids.hoy = (await pedido('CDD-1-hoy', hoy, `now() - interval '3 days'`, 'CDD Cliente 1')).id
    ids.registradoHoy = (await pedido('CDD-2-registrado-hoy', `${hoy} + 5`, 'now()', 'CDD Cliente 2')).id
    const v = await pedido('CDD-3-viejo', `${hoy} - 4`, `now() - interval '6 days'`, 'CDD Cliente viejo')
    ids.viejo = v.id
    clienteViejo = v.cli
    ids.futuroViejo = (await pedido('CDD-4-futuro-registrado-antes', `${hoy} + 2`, `now() - interval '2 days'`, 'CDD Cliente 4')).id
  })
  afterAll(async () => {
    await c.query('rollback')
    c.release()
    await pool.end()
  })

  it('Caja ve solo lo que se entrega hoy o se registró hoy (ni el pasado ni encargos de otros días)', async () => {
    if (!puede) return
    expect(await visibles(U.caja)).toEqual(['CDD-1-hoy', 'CDD-2-registrado-hoy'])
  })

  it('Producción, Venta digital y Administración ven todo; Caja + Producción suma (ve todo su local)', async () => {
    if (!puede) return
    const todos = ['CDD-1-hoy', 'CDD-2-registrado-hoy', 'CDD-3-viejo', 'CDD-4-futuro-registrado-antes']
    expect(await visibles(U.produccion)).toEqual(todos)
    expect(await visibles(U.venta)).toEqual(todos)
    expect(await visibles(U.admin)).toEqual(todos)
    expect(await visibles(U.cajaYProduccion)).toEqual(todos)
  })

  it('Caja no lee las líneas ni el cliente de un pedido viejo, y no lo puede cambiar', async () => {
    if (!puede) return
    await como(U.caja, async () => {
      expect((await c.query(`select 1 from order_items where order_id = $1`, [ids.viejo])).rowCount).toBe(0)
      expect((await c.query(`select 1 from customers where id = $1`, [clienteViejo])).rowCount).toBe(0)
      const r = await c.query(`update orders set nota = 'x' where id = $1`, [ids.viejo])
      expect(r.rowCount).toBe(0)
      const hoy = await c.query(`update orders set nota = 'x' where id = $1`, [ids.hoy])
      expect(hoy.rowCount).toBe(1)
    })
  })
})
