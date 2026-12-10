import type pg from 'pg'
import type { FastifyBaseLogger } from 'fastify'
import { pool, tenantPorSlug } from '../db.js'
import { borrarArchivosWhatsApp } from './whatsappMedia.js'

/**
 * Limpieza de archivos de WhatsApp (migración 0061): a los `MEDIA_DIAS_RETENCION` días (60 por defecto) el archivo se
 * borra del bucket `whatsapp-media` y su fila pasa a `vencido`; el chat muestra «Archivo borrado por antigüedad».
 * Vale para lo que manda el cliente y lo que envía el equipo. Corre DENTRO de la API (proceso persistente en
 * Coolify) cada 6 horas, en tandas. Se apaga con `MEDIA_LIMPIEZA_AUTOMATICA=false`.
 *
 * Orden seguro: primero se borran los archivos del bucket y recién después se marcan las filas. Si Storage falla, no
 * se marca nada (se reintenta en la próxima vuelta); si falla la base después de borrar, la próxima vuelta vuelve a
 * pedir el mismo borrado (inofensivo) y entonces marca.
 */

export const DIAS_RETENCION_POR_DEFECTO = 60
export const INTERVALO_MS = 6 * 60 * 60 * 1000
const PRIMERA_VUELTA_MS = 5 * 60 * 1000
/** Archivos por tanda (una llamada a Storage) y tandas por vuelta. */
export const TAMANO_TANDA = 100
const TANDAS_POR_VUELTA = 10

export function diasDeRetencion(env: Record<string, string | undefined>): number {
  const n = Number.parseInt((env.MEDIA_DIAS_RETENCION ?? '').trim(), 10)
  // Nunca menos de 7 días: un error de tipeo no puede borrar lo de esta semana.
  return Number.isFinite(n) && n >= 7 ? n : DIAS_RETENCION_POR_DEFECTO
}

export function limpiezaMediaActiva(env: Record<string, string | undefined>): boolean {
  const v = (env.MEDIA_LIMPIEZA_AUTOMATICA ?? '').trim().toLowerCase()
  return !['false', '0', 'no', 'off', 'apagada'].includes(v)
}

export interface ResultadoLimpieza {
  borrados: number
  bytesLiberados: number
}

/**
 * Borra los archivos guardados hace más de `dias` días. Además marca la entrada del historial de la conversación
 * (`media.estado = 'vencido'`), para que el chat lo muestre sin tener que preguntarle a la API.
 */
export async function limpiarArchivosVencidos(
  db: pg.Pool,
  tenantId: string,
  dias: number,
  tandas = TANDAS_POR_VUELTA
): Promise<ResultadoLimpieza> {
  const resultado: ResultadoLimpieza = { borrados: 0, bytesLiberados: 0 }
  for (let t = 0; t < tandas; t++) {
    const { rows } = await db.query<{ id: string; conversacion_id: string; ruta_storage: string; tamano_bytes: string | null }>(
      `select id, conversacion_id, ruta_storage, tamano_bytes
         from mensajes_media
        where tenant_id = $1 and estado = 'guardado' and creado_en < now() - make_interval(days => $2)
        order by creado_en
        limit $3`,
      [tenantId, dias, TAMANO_TANDA]
    )
    if (rows.length === 0) break
    await borrarArchivosWhatsApp(rows.map((r) => r.ruta_storage))

    const ids = rows.map((r) => r.id)
    const client = await db.connect()
    try {
      await client.query('begin')
      await client.query(
        `update mensajes_media set estado = 'vencido', ruta_storage = null, vencido_en = now()
          where id = any($1::uuid[]) and estado = 'guardado'`,
        [ids]
      )
      // Entradas del historial que muestran estos archivos.
      await client.query(
        `update conversaciones c
            set historial = (
              select jsonb_agg(
                       case when e->'media'->>'id' = any($1::text[])
                            then jsonb_set(e, '{media,estado}', '"vencido"')
                            else e end
                       order by ord)
                from jsonb_array_elements(c.historial) with ordinality as x(e, ord))
          where c.id = any($2::uuid[]) and jsonb_typeof(c.historial) = 'array' and jsonb_array_length(c.historial) > 0`,
        [ids, [...new Set(rows.map((r) => r.conversacion_id))]]
      )
      await client.query('commit')
    } catch (err) {
      await client.query('rollback').catch(() => {})
      throw err
    } finally {
      client.release()
    }
    resultado.borrados += rows.length
    resultado.bytesLiberados += rows.reduce((s, r) => s + Number(r.tamano_bytes ?? 0), 0)
    if (rows.length < TAMANO_TANDA) break
  }
  return resultado
}

let corriendo = false

/** Una vuelta. Nunca lanza y no se pisa con la anterior. */
export async function vueltaDeLimpiezaMedia(slugTenant: string, log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>, env = process.env): Promise<void> {
  if (corriendo) return
  corriendo = true
  try {
    const tenant = await tenantPorSlug(slugTenant)
    if (!tenant) {
      log.error({ slug: slugTenant }, 'Limpieza de archivos: no se pudo resolver el tenant')
      return
    }
    const r = await limpiarArchivosVencidos(pool, tenant.id, diasDeRetencion(env))
    if (r.borrados > 0) log.info({ ...r, dias: diasDeRetencion(env) }, 'Limpieza de archivos de WhatsApp')
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, 'Limpieza de archivos de WhatsApp: falló la vuelta (se reintenta en la próxima)')
  } finally {
    corriendo = false
  }
}

export function iniciarLimpiezaMedia(slugTenant: string, log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>): () => void {
  const primera = setTimeout(() => void vueltaDeLimpiezaMedia(slugTenant, log), PRIMERA_VUELTA_MS)
  const cada = setInterval(() => void vueltaDeLimpiezaMedia(slugTenant, log), INTERVALO_MS)
  primera.unref()
  cada.unref()
  return () => {
    clearTimeout(primera)
    clearInterval(cada)
  }
}
