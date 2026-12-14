import { describe, expect, it } from 'vitest'
import pg from 'pg'
import { consultasALaVez } from '../src/db.js'

// Con el pool las consultas van a la vez (cada una en su conexión); con una conexión de transacción, una tras otra:
// pg no admite dos consultas a la vez en la misma conexión (deprecado, se quita en pg@9).
const espera = (ms: number, v: string, log: string[]) => async () => {
  log.push(`empieza ${v}`)
  await new Promise((r) => setTimeout(r, ms))
  log.push(`termina ${v}`)
  return v
}

describe('consultasALaVez', () => {
  it('con una conexión (no pool) las corre una tras otra y respeta el orden', async () => {
    const log: string[] = []
    const conexion = { query: async () => ({ rows: [] }) }
    const r = await consultasALaVez(conexion as never, [espera(30, 'a', log), espera(5, 'b', log)] as const)
    expect(r).toEqual(['a', 'b'])
    expect(log).toEqual(['empieza a', 'termina a', 'empieza b', 'termina b'])
  })

  it('con el pool las corre a la vez y devuelve los resultados en orden', async () => {
    const log: string[] = []
    const pool = new pg.Pool({ connectionString: 'postgres://nadie@localhost:1/x' })
    const t0 = Date.now()
    const r = await consultasALaVez(pool, [espera(60, 'a', log), espera(60, 'b', log)] as const)
    expect(r).toEqual(['a', 'b'])
    expect(log.slice(0, 2)).toEqual(['empieza a', 'empieza b'])
    expect(Date.now() - t0).toBeLessThan(110)
    await pool.end()
  })
})
