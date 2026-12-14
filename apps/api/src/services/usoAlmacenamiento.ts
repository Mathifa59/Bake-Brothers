import type pg from 'pg'
import { usoContraLimite, type UsoContraLimite } from '@bakebrothers/domain'
import { cabecerasDeServicio, SupabaseAdminNoConfigurado, urlSupabase } from '../auth/supabaseAdmin.js'
import { BUCKET_WHATSAPP_MEDIA } from '../storage/whatsappMedia.js'

/**
 * Cuánto espacio usa el proyecto de Supabase, para Ajustes (solo Administración): archivos por bucket y la base.
 *
 * - `whatsapp-media`: la suma de `mensajes_media` guardados (lo que entra y sale por WhatsApp). Exacto y barato.
 * - Los demás buckets (el catálogo): se listan por la API de Storage con la llave de servicio.
 * - La base: `pg_database_size`.
 *
 * Los límites del plan no se pueden leer desde el proyecto: salen de variables (por defecto los del plan Free de
 * Supabase: 1 GB de archivos y 500 MB de base). Se recalcula como mucho cada 10 minutos.
 */
const MB = 1024 * 1024

export interface UsoBucket {
  id: string
  bytes: number
  archivos: number
  /** El número salió completo (false si se cortó el listado o falló un bucket). */
  completo: boolean
}

export interface UsoAlmacenamiento {
  plan: string
  archivos: UsoContraLimite & { buckets: UsoBucket[] }
  base: UsoContraLimite
  /** Algo no se pudo medir (sin llave de servicio, Storage caído): los totales pueden quedar cortos. */
  avisos: string[]
  calculadoEn: string
}

function limiteMb(variable: string, porDefecto: number): number {
  const v = Number(process.env[variable])
  return Number.isFinite(v) && v > 0 ? v : porDefecto
}

export function limitesDelPlan(): { plan: string; archivosBytes: number; baseBytes: number } {
  return {
    plan: process.env.SUPABASE_PLAN?.trim() || 'Free',
    archivosBytes: limiteMb('SUPABASE_LIMITE_STORAGE_MB', 1024) * MB,
    baseBytes: limiteMb('SUPABASE_LIMITE_BASE_MB', 500) * MB,
  }
}

const TOPE_LLAMADAS = 400

/** Suma recursiva de un bucket por la API de Storage (carpetas incluidas). */
async function medirBucket(bucket: string, cabeceras: Record<string, string>): Promise<UsoBucket> {
  let bytes = 0
  let archivos = 0
  let llamadas = 0
  const pendientes = ['']
  while (pendientes.length > 0) {
    const prefijo = pendientes.pop()!
    for (let offset = 0; ; offset += 1000) {
      if (++llamadas > TOPE_LLAMADAS) return { id: bucket, bytes, archivos, completo: false }
      const res = await fetch(`${urlSupabase()}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
        method: 'POST',
        headers: { ...cabeceras, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix: prefijo, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new Error(`Storage respondió ${res.status} al listar ${bucket}`)
      const lista = (await res.json()) as { name?: string; id?: string | null; metadata?: { size?: number } | null }[]
      for (const o of lista) {
        if (!o?.name) continue
        if (o.id === null || o.id === undefined) pendientes.push(prefijo ? `${prefijo}/${o.name}` : o.name)
        else {
          archivos++
          bytes += Number(o.metadata?.size) || 0
        }
      }
      if (lista.length < 1000) break
    }
  }
  return { id: bucket, bytes, archivos, completo: true }
}

let cache: { valor: UsoAlmacenamiento; vence: number } | null = null
const DURACION_CACHE_MS = 10 * 60_000

/** Solo para pruebas. */
export function olvidarUsoAlmacenamiento() {
  cache = null
}

export async function usoAlmacenamiento(db: pg.Pool | pg.PoolClient, ahora = Date.now()): Promise<UsoAlmacenamiento> {
  if (cache && cache.vence > ahora) return cache.valor
  const limites = limitesDelPlan()
  const avisos: string[] = []

  // Todo lo que no depende entre sí va a la vez (la base y Storage están lejos de la API).
  const [{ rows: base }, { rows: media }] = await Promise.all([
    db.query(`select pg_database_size(current_database())::bigint as bytes`),
    db.query(`select coalesce(sum(tamano_bytes), 0)::bigint as bytes, count(*)::int as archivos from mensajes_media where estado = 'guardado'`),
  ])
  const buckets: UsoBucket[] = [{ id: BUCKET_WHATSAPP_MEDIA, bytes: Number(media[0].bytes), archivos: media[0].archivos, completo: true }]

  try {
    const cabeceras = cabecerasDeServicio()
    const res = await fetch(`${urlSupabase()}/storage/v1/bucket`, { headers: cabeceras, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`Storage respondió ${res.status} al listar los buckets`)
    const lista = (await res.json()) as { id?: string }[]
    const medidos = await Promise.all(
      lista
        .filter((b) => b?.id && b.id !== BUCKET_WHATSAPP_MEDIA)
        .map((b) =>
          medirBucket(b.id!, cabeceras).catch(() => {
            avisos.push(`No se pudo medir el bucket «${b.id}».`)
            return { id: b.id!, bytes: 0, archivos: 0, completo: false }
          })
        )
    )
    buckets.push(...medidos)
  } catch (err) {
    avisos.push(
      err instanceof SupabaseAdminNoConfigurado
        ? 'Falta la llave de servicio de Supabase en el servidor: solo se cuentan los archivos de WhatsApp.'
        : 'No se pudo consultar Supabase Storage: solo se cuentan los archivos de WhatsApp.'
    )
  }
  if (buckets.some((b) => !b.completo) && !avisos.some((a) => a.startsWith('No se pudo medir'))) {
    avisos.push('Un bucket tiene demasiados archivos para contarlos todos: el total puede quedar corto.')
  }

  const totalArchivos = buckets.reduce((s, b) => s + b.bytes, 0)
  const valor: UsoAlmacenamiento = {
    plan: limites.plan,
    archivos: { ...usoContraLimite(totalArchivos, limites.archivosBytes), buckets: buckets.sort((a, b) => b.bytes - a.bytes) },
    base: usoContraLimite(Number(base[0].bytes), limites.baseBytes),
    avisos,
    calculadoEn: new Date(ahora).toISOString(),
  }
  cache = { valor, vence: ahora + DURACION_CACHE_MS }
  return valor
}
