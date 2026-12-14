// Fase 2 · D1 (0069 y 0070) con el rol REAL `authenticated` y los claims del JWT (técnica de rlsCajaDelDia), dentro de
// una transacción que se deshace. Lo que el panel lee directo de Supabase sigue funcionando y no ve de más:
//  - Plan de vitrina (con la hora nueva): Administración lo lee y lo edita; Producción lee solo su local y no edita;
//    Caja no lo ve (no tiene esa pantalla).
//  - Las tablas del turno del equipo y las salidas a calle no se leen desde el panel: solo la API.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import pg from 'pg'
import { DATABASE_URL_PLACEHOLDER } from './testEnv.js'

const hayBase = !!process.env.DATABASE_URL && process.env.DATABASE_URL !== DATABASE_URL_PLACEHOLDER

const U = {
  caja: '77777777-0000-0000-0000-000000000001',
  produccion: '77777777-0000-0000-0000-000000000002',
  admin: '77777777-0000-0000-0000-000000000003',
}
const SOLO_API = ['turnos_equipo', 'turnos_equipo_puestos', 'turnos_equipo_prioridades', 'turnos_equipo_pendientes', 'puestos_turno', 'salidas_unidad']

describe.skipIf(!hayBase)('Fase 2 · D1: permisos de lo que el panel lee directo', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let c: pg.PoolClient
  let puede = false
  let sedeA = ''
  let sedeB = ''

  async function como<T>(uid: string, fn: () => Promise<T>): Promise<T> {
    await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: uid, role: 'authenticated' }), uid])
    await c.query('set local role authenticated')
    try {
      return await fn()
    } finally {
      await c.query('reset role')
    }
  }
  const planVisible = (uid: string) =>
    como(uid, async () => (await c.query(`select sede_id, hora_salida from plan_vitrina where sede_id in ($1, $2) order by hora_salida nulls last`, [sedeA, sedeB])).rows)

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
    sedeA = (await c.query(`insert into sedes (nombre) values ('D1 local A') returning id`)).rows[0].id
    sedeB = (await c.query(`insert into sedes (nombre) values ('D1 local B') returning id`)).rows[0].id
    for (const id of Object.values(U)) await c.query(`insert into auth.users (id) values ($1)`, [id])
    const cuentas: [string, string, string[], string | null][] = [
      [U.caja, 'operador', ['caja'], sedeA],
      [U.produccion, 'operador', ['produccion'], sedeA],
      [U.admin, 'admin', ['administracion'], null],
    ]
    for (const [id, rol, perfiles, s] of cuentas) await c.query(`insert into usuarios_dashboard (id, rol, sede_id, perfiles) values ($1, $2, $3, $4)`, [id, rol, s, perfiles])
    const [p1, p2] = (await c.query(`select id from products order by nombre limit 2`)).rows.map((r) => r.id)
    await c.query(`insert into plan_vitrina (sede_id, product_id, cantidad, hora_salida) values ($1, $2, 10, '8:40 am'), ($1, $3, 5, null), ($4, $2, 7, '9:00 am')`, [sedeA, p1, p2, sedeB])
  })
  afterAll(async () => {
    await c?.query('rollback')
    c?.release()
    await pool.end()
  })

  it('Administración ve el plan de los dos locales con su hora y la cambia', async () => {
    if (!puede) return
    expect(await planVisible(U.admin)).toEqual([
      { sede_id: sedeA, hora_salida: '8:40 am' },
      { sede_id: sedeB, hora_salida: '9:00 am' },
      { sede_id: sedeA, hora_salida: null },
    ])
    const n = await como(U.admin, async () => (await c.query(`update plan_vitrina set hora_salida = '7:30 am' where sede_id = $1 and hora_salida is null`, [sedeA])).rowCount)
    expect(n).toBe(1)
  })

  it('Producción ve solo el plan de su local (con la hora) y no lo puede cambiar', async () => {
    if (!puede) return
    const filas = await planVisible(U.produccion)
    expect(filas).toHaveLength(2)
    expect(filas.every((f) => f.sede_id === sedeA)).toBe(true)
    expect(filas.map((f) => f.hora_salida)).toContain('8:40 am')
    const n = await como(U.produccion, async () => (await c.query(`update plan_vitrina set hora_salida = '6:00 am' where sede_id = $1`, [sedeA])).rowCount)
    expect(n).toBe(0)
  })

  it('Caja no ve el plan de vitrina (no tiene esa pantalla)', async () => {
    if (!puede) return
    expect(await planVisible(U.caja)).toEqual([])
  })

  it('el turno del equipo y las salidas a calle no se leen desde el panel (solo la API)', async () => {
    if (!puede) return
    for (const uid of Object.values(U))
      for (const tabla of SOLO_API) {
        const error = await como(uid, async () => {
          await c.query('savepoint t')
          try {
            await c.query(`select 1 from ${tabla} limit 1`)
            await c.query('release savepoint t')
            return null
          } catch (e) {
            await c.query('rollback to savepoint t')
            return (e as { code?: string }).code
          }
        })
        expect(error, `${tabla} para ${uid}`).toBe('42501')
      }
  })
})
