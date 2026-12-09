import crypto from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import { pool } from '../db.js'
import { ArchivoMuyGrandeError, descargarArchivoWhatsApp, type ArchivoDescargado } from '../bot/meta.js'
import { rutaDeArchivoWhatsApp, subirArchivoWhatsApp } from '../storage/whatsappMedia.js'
import type { MensajeWhatsAppEntrante, TipoMediaWhatsApp } from '../bot/parsearMensajesWhatsApp.js'

/**
 * Archivos que manda el cliente por WhatsApp (foto, audio, documento, video, sticker). La URL de Meta vence en minutos,
 * así que se descarga APENAS llega el mensaje y se guarda en el bucket privado `whatsapp-media` (migración 0060).
 *
 * Nunca lanza: si algo falla, el mensaje igual se anota en la conversación con el archivo marcado «muy grande» o
 * «no se pudo guardar», para que una persona sepa que llegó algo y se lo pida al cliente por otro medio.
 */

export type EstadoMedia = 'guardado' | 'muy_grande' | 'fallo'

/** Lo que queda en el historial de la conversación (y lo que lee el panel para dibujar el archivo). */
export interface MediaEnHistorial {
  /** id de `mensajes_media` (null si ni siquiera se pudo registrar). El panel pide la URL firmada con este id. */
  id: string | null
  tipo: TipoMediaWhatsApp
  mimeType: string
  nombreArchivo?: string
  tamanoBytes?: number | null
  estado: EstadoMedia
  notaDeVoz?: boolean
  animado?: boolean
}

export interface MediaGuardada {
  enHistorial: MediaEnHistorial
  /** Los bytes, si se descargaron (para leer una captura de pago sin volver a bajarla). */
  archivo: ArchivoDescargado | null
}

export async function guardarMediaEntrante(
  logger: FastifyBaseLogger,
  tenantId: string,
  conversacionId: string,
  mensaje: MensajeWhatsAppEntrante
): Promise<MediaGuardada | null> {
  const media = mensaje.media
  if (!media) return null

  let estado: EstadoMedia = 'fallo'
  let error: string | null = null
  let archivo: ArchivoDescargado | null = null
  let tamanoBytes: number | null = null
  let ruta: string | null = null
  let mimeType = media.mimeType

  try {
    archivo = await descargarArchivoWhatsApp(mensaje.phoneNumberId, media.mediaId)
    tamanoBytes = archivo.tamanoBytes
    if (archivo.mimeType) mimeType = archivo.mimeType
    ruta = rutaDeArchivoWhatsApp(conversacionId, mensaje.mensajeId, mimeType, media.nombreArchivo)
    await subirArchivoWhatsApp(ruta, archivo.bytes, mimeType)
    estado = 'guardado'
  } catch (err) {
    if (err instanceof ArchivoMuyGrandeError) {
      estado = 'muy_grande'
      tamanoBytes = err.tamanoBytes
      error = 'El archivo pasa el límite de 25 MB: no se guardó.'
      archivo = null
    } else {
      error = err instanceof Error ? err.message : String(err)
      logger.warn({ err: error, conversacionId, mensajeId: mensaje.mensajeId, tipo: media.tipo }, 'No se pudo guardar un archivo de WhatsApp')
    }
    ruta = estado === 'guardado' ? ruta : null
  }

  const sha256 = media.sha256 ?? (archivo ? crypto.createHash('sha256').update(archivo.bytes).digest('base64') : null)
  let id: string | null = null
  try {
    const { rows } = await pool.query(
      `insert into mensajes_media
         (tenant_id, conversacion_id, mensaje_id, tipo, media_id_meta, mime_type, nombre_archivo, tamano_bytes, sha256, ruta_storage, estado, error)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       on conflict (mensaje_id) do update
         set estado = excluded.estado, ruta_storage = excluded.ruta_storage, tamano_bytes = excluded.tamano_bytes,
             mime_type = excluded.mime_type, error = excluded.error
       returning id`,
      [tenantId, conversacionId, mensaje.mensajeId, media.tipo, media.mediaId, mimeType, media.nombreArchivo ?? null, tamanoBytes, sha256, ruta, estado, error]
    )
    id = rows[0]?.id ?? null
  } catch (err) {
    logger.error({ err, conversacionId, mensajeId: mensaje.mensajeId }, 'No se pudo registrar un archivo de WhatsApp en mensajes_media')
    if (estado === 'guardado') estado = 'fallo'
  }

  return {
    enHistorial: {
      id,
      tipo: media.tipo,
      mimeType,
      ...(media.nombreArchivo ? { nombreArchivo: media.nombreArchivo } : {}),
      tamanoBytes,
      estado,
      ...(media.notaDeVoz ? { notaDeVoz: true } : {}),
      ...(media.animado ? { animado: true } : {}),
    },
    archivo,
  }
}

/** Campos que se agregan a la entrada del cliente en el historial (además de `rol`, `texto` y `en`). */
export function extraDeEntrada(mensaje: MensajeWhatsAppEntrante, media: MediaGuardada | null): Record<string, unknown> {
  return {
    wamid: mensaje.mensajeId,
    ...(mensaje.tipo !== 'text' ? { tipo: mensaje.tipo === 'no_soportado' ? `no_soportado:${mensaje.tipoOriginal}` : mensaje.tipo } : {}),
    ...(media ? { media: media.enHistorial } : {}),
    // Pie de foto/video/documento tal cual, para mostrarlo debajo del archivo.
    ...(media && mensaje.texto.trim() ? { pie: mensaje.texto.trim() } : {}),
    ...(mensaje.ubicacion ? { ubicacion: mensaje.ubicacion } : {}),
    ...(mensaje.contactos ? { contactos: mensaje.contactos } : {}),
    ...(mensaje.tipo === 'reaction' ? { noAbreVentana: true } : {}),
  }
}
