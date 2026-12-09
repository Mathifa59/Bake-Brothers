import crypto from 'node:crypto'
import { env } from '../env.js'
import { normalizarPlantillaMeta, type ComponenteEnvio, type PlantillaWhatsApp } from '@bakebrothers/domain'
import { obtenerConexionConToken, obtenerTokenWhatsApp } from './tokensWhatsApp.js'

/**
 * Verifica X-Hub-Signature-256 de un webhook de Meta: HMAC-SHA256 del body
 * crudo (antes de parsear JSON) con el App Secret, formato `sha256=<hex>`.
 * Comparación en tiempo constante (timingSafeEqual) — nunca con `===`, para
 * no filtrar la firma esperada por temporización.
 *
 * Pura y sin efectos — quien la llama decide qué hacer con el resultado
 * (ver routes/webhook.ts: hoy no se enforza porque META_APP_SECRET todavía
 * no existe; en cuanto exista, se activa sin tocar esta función).
 */
export function verificarFirmaWebhook(
  rawBody: Buffer,
  firmaHeader: string | undefined,
  appSecret: string
): boolean {
  if (!firmaHeader) return false
  const [algoritmo, firmaRecibidaHex] = firmaHeader.split('=')
  if (algoritmo !== 'sha256' || !firmaRecibidaHex) return false

  const firmaEsperadaHex = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')

  let bufEsperada: Buffer
  let bufRecibida: Buffer
  try {
    bufEsperada = Buffer.from(firmaEsperadaHex, 'hex')
    bufRecibida = Buffer.from(firmaRecibidaHex, 'hex')
  } catch {
    return false
  }
  if (bufEsperada.length !== bufRecibida.length) return false
  return crypto.timingSafeEqual(bufEsperada, bufRecibida)
}

// Envío real contra la Cloud API de WhatsApp — bot/procesarWebhookWhatsApp.ts
// la llama después de procesarMensajeEntrante, con el texto real que generó
// el cerebro, y la bandeja del dashboard (services/responderConversacion.ts)
// la reusa para las respuestas de un operador. Solo WhatsApp por ahora
// (Messenger/Instagram no tienen parser de entrada real todavía, ver
// bot/parsearMensajesWhatsApp.ts — no tendría sentido implementar su envío
// antes que su recepción).
//
// El token sale de la conexión del número emisor (whatsapp_conexiones, ver
// bot/tokensWhatsApp.ts) — un token de negocio por número, obtenido en el
// Embedded Signup de la app de DevHorses (o registrado a mano para el número
// de prueba). Ya NO existe un token global en una variable de entorno. Sin
// conexión para ese número, falla visiblemente (nunca en silencio, nunca con
// el token de otro número) — mismo criterio de siempre.
export interface ResultadoEnvioMeta {
  /** wamid que devuelve Meta (messages[0].id) — null si la respuesta no lo trae. */
  wamid: string | null
}

export async function enviarMensajeMeta(
  canal: 'whatsapp' | 'facebook' | 'instagram',
  remitentePhoneNumberId: string,
  destinatarioId: string,
  texto: string
): Promise<ResultadoEnvioMeta> {
  if (canal !== 'whatsapp') {
    throw new Error(`enviarMensajeMeta: envío real para el canal "${canal}" todavía no implementado (solo WhatsApp)`)
  }
  const token = await obtenerTokenWhatsApp(remitentePhoneNumberId)

  const res = await fetch(`https://graph.facebook.com/${env.META_GRAPH_VERSION}/${remitentePhoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: destinatarioId,
      type: 'text',
      text: { body: texto },
    }),
  })

  const cuerpo = await res.text().catch(() => '')
  if (!res.ok) {
    throw new Error(`enviarMensajeMeta: la Cloud API de Meta respondió ${res.status} — ${cuerpo}`)
  }
  return { wamid: extraerWamid(cuerpo) }
}

/**
 * Las plantillas APROBADAS del WABA de ese número, leídas de Meta (`GET /{waba_id}/message_templates`): no se
 * escriben a mano en Bake OS. Devuelve todas las aprobadas, con `soportada` indicando cuáles se pueden mandar desde el
 * panel (solo texto). Sigue la paginación de Meta (hasta 5 páginas de 100). Falla visible si Meta responde error.
 */
export async function listarPlantillasMeta(remitentePhoneNumberId: string): Promise<PlantillaWhatsApp[]> {
  const { wabaId, token } = await obtenerConexionConToken(remitentePhoneNumberId)
  const campos = 'name,language,status,category,parameter_format,components'
  let url: string | null = `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${encodeURIComponent(wabaId)}/message_templates?fields=${campos}&status=APPROVED&limit=100`
  const plantillas: PlantillaWhatsApp[] = []
  for (let pagina = 0; url && pagina < 5; pagina++) {
    const res: Response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    const cuerpo = await res.text().catch(() => '')
    if (!res.ok) throw new Error(`listarPlantillasMeta: la Cloud API de Meta respondió ${res.status} — ${cuerpo}`)
    let json: { data?: unknown[]; paging?: { next?: unknown } } = {}
    try {
      json = JSON.parse(cuerpo)
    } catch {
      throw new Error('listarPlantillasMeta: Meta devolvió una respuesta que no es JSON')
    }
    for (const t of json.data ?? []) {
      const status = (t as { status?: unknown })?.status
      if (status !== undefined && status !== 'APPROVED') continue
      const p = normalizarPlantillaMeta(t)
      if (p) plantillas.push(p)
    }
    url = typeof json.paging?.next === 'string' ? json.paging.next : null
  }
  return plantillas.sort((a, b) => a.nombre.localeCompare(b.nombre) || a.idioma.localeCompare(b.idioma))
}

/** Envía una plantilla aprobada (`type: template`). Los `componentes` salen de `completarPlantilla` del dominio. */
export async function enviarPlantillaMeta(
  remitentePhoneNumberId: string,
  destinatarioId: string,
  nombre: string,
  idioma: string,
  componentes: ComponenteEnvio[]
): Promise<ResultadoEnvioMeta> {
  const token = await obtenerTokenWhatsApp(remitentePhoneNumberId)
  const res = await fetch(`https://graph.facebook.com/${env.META_GRAPH_VERSION}/${remitentePhoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: destinatarioId,
      type: 'template',
      template: { name: nombre, language: { code: idioma }, ...(componentes.length ? { components: componentes } : {}) },
    }),
  })
  const cuerpo = await res.text().catch(() => '')
  if (!res.ok) throw new Error(`enviarPlantillaMeta: la Cloud API de Meta respondió ${res.status} — ${cuerpo}`)
  return { wamid: extraerWamid(cuerpo) }
}

/** Imagen descargada de WhatsApp, lista para mandarla al modelo. */
export interface MediaDescargada {
  bytes: Buffer
  mimeType: string
}

/** Tope de lo que se descarga (una captura de pantalla pesa unos cientos de KB): evita bajar archivos enormes. */
export const MAX_BYTES_MEDIA = 5 * 1024 * 1024
const MIMES_IMAGEN_PERMITIDOS = ['image/jpeg', 'image/png', 'image/webp']

/** Tope de lo que se guarda de un archivo del cliente (audio y video de WhatsApp llegan hasta 16 MB). Igual que el bucket. */
export const MAX_BYTES_ARCHIVO = 25 * 1024 * 1024

/** El archivo pasa el tope: no se descarga. `tamanoBytes` es lo que informó Meta (o lo que se alcanzó a leer). */
export class ArchivoMuyGrandeError extends Error {
  constructor(public readonly tamanoBytes: number | null) {
    super('El archivo es demasiado grande')
    this.name = 'ArchivoMuyGrandeError'
  }
}

export interface ArchivoDescargado extends MediaDescargada {
  tamanoBytes: number
}

/**
 * Descarga cualquier archivo que mandó el cliente (WhatsApp Cloud API, dos pasos): `GET /{media_id}` devuelve la URL
 * temporal (vence en minutos) y su tipo; después se baja esa URL con el mismo token del número que recibió el mensaje.
 * Lanza ArchivoMuyGrandeError si pasa `maxBytes` (antes de bajarlo si Meta informa el tamaño). Nunca devuelve algo a
 * medias.
 */
export async function descargarArchivoWhatsApp(phoneNumberId: string, mediaId: string, maxBytes: number = MAX_BYTES_ARCHIVO): Promise<ArchivoDescargado> {
  const token = await obtenerTokenWhatsApp(phoneNumberId)
  const cabeceras = { Authorization: `Bearer ${token}` }

  const meta = await fetch(`https://graph.facebook.com/${env.META_GRAPH_VERSION}/${encodeURIComponent(mediaId)}`, { headers: cabeceras })
  if (!meta.ok) throw new Error(`descargarArchivoWhatsApp: Meta respondió ${meta.status} al pedir el archivo ${mediaId}`)
  const info = (await meta.json().catch(() => ({}))) as { url?: unknown; mime_type?: unknown; file_size?: unknown }
  if (typeof info.url !== 'string') throw new Error('descargarArchivoWhatsApp: Meta no devolvió la URL del archivo')
  const mimeType = typeof info.mime_type === 'string' ? info.mime_type : ''
  const tamanoInformado = typeof info.file_size === 'number' ? info.file_size : Number.isFinite(Number(info.file_size)) ? Number(info.file_size) : null
  if (tamanoInformado !== null && tamanoInformado > maxBytes) throw new ArchivoMuyGrandeError(tamanoInformado)

  const archivo = await fetch(info.url, { headers: cabeceras })
  if (!archivo.ok) throw new Error(`descargarArchivoWhatsApp: la descarga respondió ${archivo.status}`)
  const largo = Number(archivo.headers?.get?.('content-length') ?? NaN)
  if (Number.isFinite(largo) && largo > maxBytes) throw new ArchivoMuyGrandeError(largo)
  const bytes = Buffer.from(await archivo.arrayBuffer())
  if (bytes.length > maxBytes) throw new ArchivoMuyGrandeError(bytes.length)
  return { bytes, mimeType, tamanoBytes: bytes.length }
}

/**
 * Imagen para leer una captura de pago: la misma descarga, solo jpeg/png/webp y hasta MAX_BYTES_MEDIA. Falla visible
 * si el tipo no es una imagen soportada o si pesa demasiado.
 */
export async function descargarMediaWhatsApp(phoneNumberId: string, mediaId: string): Promise<MediaDescargada> {
  let archivo: ArchivoDescargado
  try {
    archivo = await descargarArchivoWhatsApp(phoneNumberId, mediaId, MAX_BYTES_MEDIA)
  } catch (err) {
    if (err instanceof ArchivoMuyGrandeError) throw new Error('descargarMediaWhatsApp: el archivo es demasiado grande')
    throw err
  }
  return comoImagenLegible(archivo)
}

/** Valida que un archivo ya descargado sea una imagen que el modelo puede leer. */
export function comoImagenLegible(archivo: MediaDescargada): MediaDescargada {
  const mimeType = archivo.mimeType.split(';')[0].trim()
  if (!MIMES_IMAGEN_PERMITIDOS.includes(mimeType)) throw new Error(`descargarMediaWhatsApp: tipo de archivo no soportado (${mimeType || 'desconocido'})`)
  if (archivo.bytes.length > MAX_BYTES_MEDIA) throw new Error('descargarMediaWhatsApp: el archivo es demasiado grande')
  return { bytes: archivo.bytes, mimeType }
}

function extraerWamid(cuerpo: string): string | null {
  try {
    const id = (JSON.parse(cuerpo) as { messages?: { id?: unknown }[] }).messages?.[0]?.id
    return typeof id === 'string' ? id : null
  } catch {
    return null
  }
}

/** Lo que el equipo puede mandar desde el panel: foto (JPEG/PNG, lo que acepta WhatsApp como imagen) y PDF. */
export const MIMES_ENVIO_PERMITIDOS = ['image/jpeg', 'image/png', 'application/pdf'] as const
export type MimeEnvio = (typeof MIMES_ENVIO_PERMITIDOS)[number]
/** WhatsApp acepta imágenes de hasta 5 MB; un documento se limita a 25 MB (igual que el bucket donde se guarda copia). */
export const MAX_BYTES_ENVIO: Record<MimeEnvio, number> = {
  'image/jpeg': 5 * 1024 * 1024,
  'image/png': 5 * 1024 * 1024,
  'application/pdf': MAX_BYTES_ARCHIVO,
}

/** Sube un archivo a WhatsApp (`POST /{phone_number_id}/media`) y devuelve su media_id. Falla visible. */
export async function subirMediaMeta(remitentePhoneNumberId: string, bytes: Buffer, mimeType: MimeEnvio, nombreArchivo: string): Promise<string> {
  const token = await obtenerTokenWhatsApp(remitentePhoneNumberId)
  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', mimeType)
  form.append('file', new Blob([new Uint8Array(bytes)], { type: mimeType }), nombreArchivo)
  const res = await fetch(`https://graph.facebook.com/${env.META_GRAPH_VERSION}/${remitentePhoneNumberId}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  })
  const cuerpo = await res.text().catch(() => '')
  if (!res.ok) throw new Error(`subirMediaMeta: la Cloud API de Meta respondió ${res.status} — ${cuerpo}`)
  let id: unknown
  try {
    id = (JSON.parse(cuerpo) as { id?: unknown }).id
  } catch {
    /* abajo */
  }
  if (typeof id !== 'string' || !id) throw new Error('subirMediaMeta: Meta no devolvió el id del archivo')
  return id
}

/** Envía una foto o un documento ya subido (`type: image` / `type: document`), con pie opcional. */
export async function enviarMediaMeta(
  remitentePhoneNumberId: string,
  destinatarioId: string,
  tipo: 'image' | 'document',
  mediaId: string,
  opciones: { pie?: string; nombreArchivo?: string } = {}
): Promise<ResultadoEnvioMeta> {
  const token = await obtenerTokenWhatsApp(remitentePhoneNumberId)
  const contenido =
    tipo === 'image'
      ? { id: mediaId, ...(opciones.pie ? { caption: opciones.pie } : {}) }
      : { id: mediaId, ...(opciones.pie ? { caption: opciones.pie } : {}), ...(opciones.nombreArchivo ? { filename: opciones.nombreArchivo } : {}) }
  const res = await fetch(`https://graph.facebook.com/${env.META_GRAPH_VERSION}/${remitentePhoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: destinatarioId, type: tipo, [tipo]: contenido }),
  })
  const cuerpo = await res.text().catch(() => '')
  if (!res.ok) throw new Error(`enviarMediaMeta: la Cloud API de Meta respondió ${res.status} — ${cuerpo}`)
  return { wamid: extraerWamid(cuerpo) }
}
