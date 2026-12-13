// Entrega C — buscador de clientes de Nuevo pedido. Desde la 0066 una cuenta de Caja solo ve por RLS los clientes con
// pedidos de hoy en su local; para no crear duplicados, la búsqueda pasa por la API y encuentra a CUALQUIER cliente,
// pero devuelve solo los datos para elegirlo y facturarle (sin historial ni totales). Contra Postgres real; solo se
// mockea la verificación del JWT.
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
    req.operador = { id: '77777777-0000-0000-0000-0000000000b9', rol: 'operador', sedeId: req.headers['x-test-sede'] ?? null, perfiles: lista }
  },
}))

const { buildApp } = await import('../src/app.js')

const NOMBRE = 'Zoila Ñañez Prueba Buscador'
const TEL = '+51987650123'
const DNI = '40998877'
const RUC = '20555666778'

describe.skipIf(!hayBase)('Buscador de clientes para Caja y Venta digital', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let app: Awaited<ReturnType<typeof buildApp>>
  let clienteId: string
  let internoId: string
  let sede: string

  const buscar = (q: string, perfiles: string | null) =>
    app.inject({
      method: 'GET',
      url: `/api/dashboard/clientes/buscar?q=${encodeURIComponent(q)}`,
      headers: perfiles ? { 'x-test-perfiles': perfiles, 'x-test-sede': sede } : {},
    })

  beforeAll(async () => {
    app = await buildApp()
    const tenant = (await pool.query(`select id from tenants limit 1`)).rows[0].id
    sede = (await pool.query(`select id from sedes where activo order by nombre limit 1`)).rows[0].id
    // Un cliente SIN pedidos: por RLS, una cuenta de Caja no lo vería.
    clienteId = (
      await pool.query(
        `insert into customers (tenant_id, nombre, telefono, dni, ruc, razon_social, direccion_fiscal, nombre_confirmado)
         values ($1, $2, $3, $4, $5, 'Ñañez Hermanos S.A.C.', 'Av. Prueba 123', true) returning id`,
        [tenant, NOMBRE, TEL, DNI, RUC]
      )
    ).rows[0].id
    internoId = (await pool.query(`insert into customers (tenant_id, nombre, es_interno) values ($1, 'TIENDA ÑAÑEZ PRUEBA BUSCADOR', true) returning id`, [tenant])).rows[0].id
  })

  afterAll(async () => {
    await pool.query(`delete from customers where id = any($1)`, [[clienteId, internoId]])
    await app?.close()
    await pool.end()
  })

  it('Caja encuentra a un cliente sin pedidos por nombre (sin tildes), teléfono, DNI y RUC', async () => {
    for (const q of ['zoila nanez', 'ÑAÑEZ prueba', '987650123', '987 650 123', DNI, RUC, 'hermanos s.a.c']) {
      const r = await buscar(q, 'caja')
      expect(r.statusCode, q).toBe(200)
      expect(r.json().clientes.map((c: { id: string }) => c.id), q).toContain(clienteId)
    }
  })

  it('devuelve solo los datos para elegirlo y facturarle: nada de historial ni totales', async () => {
    const c = (await buscar(DNI, 'caja')).json().clientes.find((x: { id: string }) => x.id === clienteId)
    expect(Object.keys(c).sort()).toEqual(['direccion_fiscal', 'dni', 'id', 'nombre', 'razon_social', 'ruc', 'telefono', 'telefono_secundario'])
    expect(c).toMatchObject({ nombre: NOMBRE, telefono: TEL, dni: DNI, ruc: RUC })
  })

  it('Venta digital y Administración también buscan; los clientes internos no salen', async () => {
    expect((await buscar('nanez prueba buscador', 'venta_digital')).json().clientes.map((c: { id: string }) => c.id)).toEqual([clienteId])
    expect((await buscar('nanez prueba buscador', 'administracion')).json().clientes.map((c: { id: string }) => c.id)).toEqual([clienteId])
  })

  it('un comodín de LIKE en el texto no lista a todos', async () => {
    const r = await buscar('%%', 'caja')
    expect(r.statusCode).toBe(200)
    expect(r.json().clientes).toEqual([])
  })

  it('Producción no puede buscar clientes; sin sesión, 401; texto muy corto, 400', async () => {
    expect((await buscar('zoila', 'produccion')).statusCode).toBe(403)
    expect((await buscar('zoila', null)).statusCode).toBe(401)
    expect((await buscar('z', 'caja')).statusCode).toBe(400)
  })
})
