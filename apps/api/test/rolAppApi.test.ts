// La API se conecta a la base con el rol `app_api`, que NO puede leer `auth.users` (ni en Supabase real ni aquí).
// Las demás pruebas corren como `postgres` y no lo notan: en producción abrir la caja, cobrar y anotar movimientos de
// stock fallaban con error interno porque el código buscaba a la persona en `auth.users`. Estas pruebas corren los
// servicios con `set local role app_api`, dentro de una transacción que se revierte.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import pg from 'pg'
import { DATABASE_URL_PLACEHOLDER } from './testEnv.js'
import { abrirCaja, cerrarCaja, registrarMovimientoCaja } from '../src/services/caja.js'
import { registrarMovimientoStock } from '../src/services/movimientosStock.js'

const hayBase = !!process.env.DATABASE_URL && process.env.DATABASE_URL !== DATABASE_URL_PLACEHOLDER
const PERSONA = '77777777-0000-0000-0000-0000000000e1'

describe.skipIf(!hayBase)('Servicios con el rol real de la API (app_api)', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let tenantId: string
  let sede: string
  let producto: string

  beforeAll(async () => {
    tenantId = (await pool.query(`select id from tenants limit 1`)).rows[0].id
    producto = (await pool.query(`select id from products where slug = 'cupcakes-artesanal'`)).rows[0].id
  })
  afterAll(async () => {
    await pool.end()
  })

  async function comoApi<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect()
    try {
      await c.query('begin')
      sede = (await c.query(`insert into sedes (nombre) values ('Prueba rol app_api') returning id`)).rows[0].id
      await c.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [PERSONA])
      await c.query(
        `insert into usuarios_dashboard (id, rol, sede_id, perfiles, nombre) values ($1, 'operador', $2, array['caja'], 'Prueba app_api')
         on conflict (id) do nothing`,
        [PERSONA, sede]
      )
      await c.query(`set local role app_api`)
      return await fn(c)
    } finally {
      await c.query('rollback').catch(() => {})
      c.release()
    }
  }

  it('el rol de la API no puede leer auth.users (por eso el código no debe consultarla)', async () => {
    await comoApi(async (c) => {
      await expect(c.query(`select 1 from auth.users limit 1`)).rejects.toThrow(/permission denied/)
    })
  })

  it('abre, mueve efectivo y cierra la caja anotando a la persona', async () => {
    await comoApi(async (c) => {
      const abierta = await abrirCaja(c, tenantId, { sedeId: sede, efectivoInicial: 100, usuarioId: PERSONA })
      expect(abierta.ok).toBe(true)
      const mov = await registrarMovimientoCaja(c, tenantId, { sedeId: sede, tipo: 'egreso', monto: 5, motivo: 'compra de prueba', usuarioId: PERSONA })
      expect(mov.ok).toBe(true)
      const cerrada = await cerrarCaja(c, { sedeId: sede, contado: { efectivo: 95 }, nota: null, entregadoA: null, usuarioId: PERSONA })
      expect(cerrada.ok).toBe(true)
      const { rows } = await c.query(
        `select t.responsable_id, t.cerrado_por, m.creado_por from caja_turnos t join caja_movimientos m on m.caja_turno_id = t.id where t.sede_id = $1`,
        [sede]
      )
      expect(rows[0]).toEqual({ responsable_id: PERSONA, cerrado_por: PERSONA, creado_por: PERSONA })
    })
  })

  it('anota un movimiento de stock con quién lo hizo', async () => {
    await comoApi(async (c) => {
      const m = await registrarMovimientoStock(c, {
        sedeId: sede,
        productId: producto,
        productSizeId: null,
        tipo: 'entrada_produccion',
        cantidad: 3,
        motivo: 'prueba app_api',
        usuarioId: PERSONA,
      } as Parameters<typeof registrarMovimientoStock>[1])
      expect(m).not.toBeNull()
      const { rows } = await c.query(`select creado_por from stock_movimientos where sede_id = $1`, [sede])
      expect(rows[0].creado_por).toBe(PERSONA)
    })
  })
})
