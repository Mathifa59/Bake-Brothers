import pg from 'pg'
import { env } from './env.js'

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: 15,
  // La API y la base están lejos (cada viaje cuesta ~300 ms). Abrir una conexión nueva con TLS cuesta varios viajes, así
  // que las conexiones se mantienen abiertas 5 minutos en vez de los 10 s por defecto de pg.
  idleTimeoutMillis: 300_000,
  // Supabase exige TLS; en local (localhost) no hace falta.
  ssl: env.DATABASE_URL.includes('localhost') ? undefined : { rejectUnauthorized: false },
})

/**
 * Algo que puede hacer consultas: una conexión dentro de una transacción o el pool. Las pantallas de solo lectura
 * («Hoy», el plan del día) reciben el pool para que `Promise.all` reparta sus consultas en varias conexiones a la vez;
 * con una conexión de transacción las mismas consultas se hacen una tras otra (pg las encola) y el resultado es igual.
 */
export type Consultor = Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>

/**
 * Corre las consultas a la vez si `consultor` es el pool (cada una toma su propia conexión) y una tras otra si es una
 * conexión de transacción: pg no admite dos consultas a la vez en la misma conexión (está deprecado y se quita en
 * pg@9). Se pasan funciones, no promesas, para que nada empiece antes de decidir cómo correrlas.
 */
export async function consultasALaVez<T extends readonly (() => Promise<unknown>)[]>(
  consultor: Consultor,
  tareas: T
): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  if (consultor instanceof pg.Pool) return (await Promise.all(tareas.map((t) => t()))) as never
  const out: unknown[] = []
  for (const t of tareas) out.push(await t())
  return out as never
}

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
    // `begin` y el usuario en un solo viaje a la base (la base está a ~300 ms de la API). El id ya pasó por UUID (solo
    // hex y guiones), así que va escrito en el texto sin riesgo de inyección.
    if (usuarioId && UUID.test(usuarioId)) await client.query(`begin; select set_config('app.usuario', '${usuarioId.toLowerCase()}', true)`)
    else await client.query('begin')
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
