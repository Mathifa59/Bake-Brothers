import crypto from 'node:crypto'
import type pg from 'pg'
import { puedeTransicionarConversacion, type EstadoConversacion } from '@bakebrothers/domain'
import type { OperadorAutenticado } from '../auth/verificarJwtOperador.js'
import { agregarMensajeOperador, nombreVisibleDelOperador } from '../repositories/conversacionesRepo.js'
import { enviarMediaMeta, MAX_BYTES_ENVIO, MIMES_ENVIO_PERMITIDOS, subirMediaMeta, type MimeEnvio } from '../bot/meta.js'
import { rutaDeArchivoWhatsApp, subirArchivoWhatsApp } from '../storage/whatsappMedia.js'
import { prepararEnvioConversacion } from './responderConversacion.js'

export interface AdjuntoAEnviar {
  bytes: Buffer
  mimeType: string
  nombreArchivo: string
  pie?: string
}

export type ResultadoEnviarAdjunto = { ok: true } | { ok: false; error: string; detalle?: unknown }

/** Tope del pie de foto (WhatsApp admite 1024 caracteres). */
export const MAX_CARACTERES_PIE = 1024

/** Nombre de archivo seguro para mostrar y para WhatsApp (sin rutas ni caracteres de control). */
export function limpiarNombreArchivo(nombre: string, mimeType: MimeEnvio): string {
  const base = (nombre.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
  if (base) return base
  return mimeType === 'application/pdf' ? 'documento.pdf' : mimeType === 'image/png' ? 'foto.png' : 'foto.jpg'
}

/** Los primeros bytes tienen que corresponder al tipo declarado (evita mandar otra cosa con la etiqueta de PDF). */
export function firmaCoincide(bytes: Buffer, mimeType: MimeEnvio): boolean {
  if (mimeType === 'application/pdf') return bytes.subarray(0, 5).toString('latin1') === '%PDF-'
  if (mimeType === 'image/png') return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
}

/**
 * El equipo manda una foto o un PDF al cliente desde Conversaciones. Mismas reglas que responder con texto (acceso
 * por local, ventana de 24 h, número por el que escribió el cliente) y el mismo orden estricto: primero WhatsApp, y
 * SOLO si Meta lo aceptó se anota en el historial. Se guarda además una copia en el bucket privado para verla en el
 * chat; si esa copia falla, el mensaje igual quedó enviado y se anota (con el archivo «no se pudo guardar»).
 */
export async function enviarAdjuntoConversacion(
  client: pg.PoolClient,
  tenantId: string,
  operador: OperadorAutenticado,
  conversacionId: string,
  adjunto: AdjuntoAEnviar
): Promise<ResultadoEnviarAdjunto> {
  const mimeType = adjunto.mimeType.split(';')[0].trim().toLowerCase()
  if (!(MIMES_ENVIO_PERMITIDOS as readonly string[]).includes(mimeType)) {
    return { ok: false, error: 'TIPO_NO_PERMITIDO', detalle: 'Solo se pueden enviar fotos (JPG o PNG) y PDF.' }
  }
  const mime = mimeType as MimeEnvio
  if (adjunto.bytes.length === 0) return { ok: false, error: 'ARCHIVO_VACIO' }
  const maximo = MAX_BYTES_ENVIO[mime]
  if (adjunto.bytes.length > maximo) {
    return {
      ok: false,
      error: 'ARCHIVO_MUY_GRANDE',
      detalle: `${mime === 'application/pdf' ? 'El PDF' : 'La foto'} pasa el límite de ${Math.round(maximo / (1024 * 1024))} MB.`,
    }
  }
  if (!firmaCoincide(adjunto.bytes, mime)) {
    return { ok: false, error: 'ARCHIVO_NO_COINCIDE', detalle: 'El archivo no es realmente una foto JPG/PNG o un PDF.' }
  }
  const pie = adjunto.pie?.trim() ?? ''
  if (pie.length > MAX_CARACTERES_PIE) return { ok: false, error: 'PIE_MUY_LARGO', detalle: `Máximo ${MAX_CARACTERES_PIE} caracteres.` }

  const prep = await prepararEnvioConversacion(client, tenantId, operador, conversacionId)
  if (!prep.ok) return prep
  const { conversacion, phoneNumberId } = prep

  const tipo: 'image' | 'document' = mime === 'application/pdf' ? 'document' : 'image'
  const nombreArchivo = limpiarNombreArchivo(adjunto.nombreArchivo, mime)

  let mediaIdMeta: string
  let wamid: string | null
  try {
    mediaIdMeta = await subirMediaMeta(phoneNumberId, adjunto.bytes, mime, nombreArchivo)
    ;({ wamid } = await enviarMediaMeta(phoneNumberId, conversacion.externalId, tipo, mediaIdMeta, {
      ...(pie ? { pie } : {}),
      ...(tipo === 'document' ? { nombreArchivo } : {}),
    }))
  } catch (err) {
    return { ok: false, error: 'ENVIO_FALLIDO', detalle: err instanceof Error ? err.message : String(err) }
  }

  // Copia en el bucket privado (para verla en el chat). Nunca deshace el envío.
  const mensajeId = wamid ?? `salida-${crypto.randomUUID()}`
  const ruta = rutaDeArchivoWhatsApp(conversacionId, mensajeId, mime, nombreArchivo)
  let estado: 'guardado' | 'fallo' = 'guardado'
  let errorCopia: string | null = null
  try {
    await subirArchivoWhatsApp(ruta, adjunto.bytes, mime)
  } catch (err) {
    estado = 'fallo'
    errorCopia = err instanceof Error ? err.message : String(err)
  }
  const { rows } = await client.query(
    `insert into mensajes_media
       (tenant_id, conversacion_id, mensaje_id, tipo, media_id_meta, mime_type, nombre_archivo, tamano_bytes, sha256, ruta_storage, estado, error)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     on conflict (mensaje_id) do nothing
     returning id`,
    [
      tenantId,
      conversacionId,
      mensajeId,
      tipo,
      mediaIdMeta,
      mime,
      nombreArchivo,
      adjunto.bytes.length,
      crypto.createHash('sha256').update(adjunto.bytes).digest('base64'),
      estado === 'guardado' ? ruta : null,
      estado,
      errorCopia,
    ]
  )

  const estadoActual = conversacion.estado as EstadoConversacion
  const nuevoEstado: EstadoConversacion =
    estadoActual === 'escalada' && puedeTransicionarConversacion('escalada', 'atendida_por_operador') ? 'atendida_por_operador' : estadoActual
  const autor = await nombreVisibleDelOperador(client, operador.id)
  const etiqueta = tipo === 'image' ? '📷 Foto' : `📄 Documento: ${nombreArchivo}`
  await agregarMensajeOperador(client, conversacionId, pie ? `${etiqueta} · ${pie}` : etiqueta, nuevoEstado, {
    autor,
    autorId: operador.id,
    sedeAAsignar: conversacion.sedeId ? null : operador.sedeId,
    atendidaPor: nuevoEstado === 'atendida_por_operador' ? autor : null,
    wamid,
    extra: {
      tipo,
      media: {
        id: rows[0]?.id ?? null,
        tipo,
        mimeType: mime,
        nombreArchivo,
        tamanoBytes: adjunto.bytes.length,
        estado: rows[0]?.id ? estado : 'fallo',
      },
      ...(pie ? { pie } : {}),
    },
  })
  return { ok: true }
}
