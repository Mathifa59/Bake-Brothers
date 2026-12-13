import pg from 'pg'
import { env } from './env.js'

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  // Supabase exige TLS; en local (localhost) no hace falta.
  ssl: env.DATABASE_URL.includes('localhost') ? undefined : { rejectUnauthorized: false },
})

/**
 * Ejecuta `fn` dentro de una transacción. Bake Brothers es el único negocio
 * de este proyecto (0004_rediseno_alcance.sql retiró el aislamiento
 * multi-tenant y sus políticas RLS), así que ya no hace falta fijar ningún
 * GUC de tenant — `tenantId` se conserva como parámetro porque cada
 * repositorio sigue filtrando por columna `tenant_id` en su SQL.
 */
/**
 * Con quién se abre una transacción: el negocio (tenant) y, si la hace una persona del panel, su id. El id se deja en
 * la transacción como `app.usuario` (set_config local) para que los triggers sepan quién hizo el cambio aunque la
 * conexión sea la de la API (`auth.uid()` es nulo ahí): p. ej. `orders_reserva_al_cerrar` llena `creado_por` con él.
 */
export type ContextoTx = string | { tenantId: string; usuarioId?: string | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** El contexto de una petición: su negocio y la persona del panel que la hace (si la hay). */
export const contextoTx = (req: { tenantId: string; operador?: { id?: string | null } }): ContextoTx => ({
  tenantId: req.tenantId,
  usuarioId: req.operador?.id ?? null,
})

export async function withTenantTx<T>(
  contexto: ContextoTx,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const usuarioId = typeof contexto === 'string' ? null : contexto.usuarioId
  const client = await pool.connect()
  try {
    await client.query('begin')
    if (usuarioId && UUID.test(usuarioId)) await client.query(`select set_config('app.usuario', $1, true)`, [usuarioId])
    const result = await fn(client)
    await client.query('commit')
    return result
  } catch (err) {
    await client.query('rollback').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export interface Tenant {
  id: string
  slug: string
  nombre: string
  codigo_prefijo: string
}

const cacheTenants = new Map<string, Tenant>()

/** Resuelve un tenant por slug (la tabla tenants es de solo lectura para la API). */
export async function tenantPorSlug(slug: string): Promise<Tenant | null> {
  const cacheado = cacheTenants.get(slug)
  if (cacheado) return cacheado
  const { rows } = await pool.query<Tenant>(
    'select id, slug, nombre, codigo_prefijo from tenants where slug = $1',
    [slug]
  )
  const tenant = rows[0] ?? null
  if (tenant) cacheTenants.set(slug, tenant)
  return tenant
}
