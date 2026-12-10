/**
 * Bucket PRIVADO `whatsapp-media` de Supabase Storage (migración 0060): los archivos que manda un cliente por WhatsApp.
 * Solo la API lo toca, con la llave de servicio (ver auth/supabaseAdmin.ts). El panel nunca recibe la ruta para leerla
 * por su cuenta: pide a la API una URL firmada que vence en minutos, después de que la API revisó sus permisos.
 *
 * `fetch` directo contra el API REST de Storage (sin librería nueva). La llave nunca sale en un error ni en el log.
 */
import { cabecerasDeServicio, urlSupabase } from '../auth/supabaseAdmin.js'

export const BUCKET_WHATSAPP_MEDIA = 'whatsapp-media'
/** Duración de la URL firmada que recibe el panel. */
export const SEGUNDOS_URL_FIRMADA = 300
const TIEMPO_MAXIMO_MS = 60_000

/** Error de Storage con un mensaje que nunca lleva la llave. */
export class ErrorStorage extends Error {
  constructor(mensaje: string) {
    super(mensaje)
    this.name = 'ErrorStorage'
  }
}

const rutaCodificada = (ruta: string) => ruta.split('/').map(encodeURIComponent).join('/')

/** Sube (o reemplaza) un archivo en el bucket. */
export async function subirArchivoWhatsApp(ruta: string, bytes: Buffer, mimeType: string): Promise<void> {
  const cabeceras = cabecerasDeServicio()
  let res: Response
  try {
    res = await fetch(`${urlSupabase()}/storage/v1/object/${BUCKET_WHATSAPP_MEDIA}/${rutaCodificada(ruta)}`, {
      method: 'POST',
      headers: { ...cabeceras, 'Content-Type': mimeType || 'application/octet-stream', 'x-upsert': 'true', 'cache-control': '3600' },
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS),
    })
  } catch {
    throw new ErrorStorage('No se pudo hablar con Supabase Storage')
  }
  if (!res.ok) {
    const cuerpo = await res.text().catch(() => '')
    throw new ErrorStorage(`Supabase Storage respondió ${res.status} al guardar el archivo${cuerpo ? ` — ${cuerpo.slice(0, 200)}` : ''}`)
  }
}

/**
 * URL firmada de corta duración para ver o descargar el archivo. Con `descargarComo`, el navegador lo baja con ese
 * nombre en vez de abrirlo.
 */
export async function urlFirmadaWhatsApp(ruta: string, opciones: { segundos?: number; descargarComo?: string } = {}): Promise<string> {
  const cabeceras = cabecerasDeServicio()
  let res: Response
  try {
    res = await fetch(`${urlSupabase()}/storage/v1/object/sign/${BUCKET_WHATSAPP_MEDIA}/${rutaCodificada(ruta)}`, {
      method: 'POST',
      headers: { ...cabeceras, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: opciones.segundos ?? SEGUNDOS_URL_FIRMADA }),
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new ErrorStorage('No se pudo hablar con Supabase Storage')
  }
  const json = (await res.json().catch(() => ({}))) as { signedURL?: unknown; signedUrl?: unknown }
  const firmada = typeof json.signedURL === 'string' ? json.signedURL : typeof json.signedUrl === 'string' ? json.signedUrl : null
  if (!res.ok || !firmada) throw new ErrorStorage(`Supabase Storage no firmó la URL (${res.status})`)
  // Storage devuelve la ruta relativa a /storage/v1 (p. ej. «/object/sign/whatsapp-media/…?token=…»).
  const url = new URL(firmada.startsWith('http') ? firmada : `${urlSupabase()}/storage/v1${firmada.startsWith('/') ? '' : '/'}${firmada}`)
  if (opciones.descargarComo) url.searchParams.set('download', opciones.descargarComo)
  return url.toString()
}

const EXTENSION_POR_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
}

/** Extensión para guardar el archivo: la del nombre original si la tiene, si no la del tipo. */
export function extensionDeArchivo(mimeType: string, nombreArchivo?: string | null): string {
  const delNombre = nombreArchivo?.match(/\.([a-z0-9]{1,8})$/i)?.[1]
  if (delNombre) return delNombre.toLowerCase()
  const base = mimeType.split(';')[0].trim().toLowerCase()
  return EXTENSION_POR_MIME[base] ?? 'bin'
}

/** Ruta dentro del bucket: una carpeta por conversación y un archivo por mensaje (el wamid, saneado). */
export function rutaDeArchivoWhatsApp(conversacionId: string, mensajeId: string, mimeType: string, nombreArchivo?: string | null): string {
  const id = mensajeId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120)
  return `${conversacionId}/${id}.${extensionDeArchivo(mimeType, nombreArchivo)}`
}

/**
 * Borra varios archivos del bucket de una vez (`DELETE /storage/v1/object/{bucket}` con `prefixes`). Storage no
 * falla por una ruta que ya no existe: borrar dos veces es inofensivo.
 */
export async function borrarArchivosWhatsApp(rutas: string[]): Promise<void> {
  if (rutas.length === 0) return
  const cabeceras = cabecerasDeServicio()
  let res: Response
  try {
    res = await fetch(`${urlSupabase()}/storage/v1/object/${BUCKET_WHATSAPP_MEDIA}`, {
      method: 'DELETE',
      headers: { ...cabeceras, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: rutas }),
      signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS),
    })
  } catch {
    throw new ErrorStorage('No se pudo hablar con Supabase Storage')
  }
  if (!res.ok) {
    const cuerpo = await res.text().catch(() => '')
    throw new ErrorStorage(`Supabase Storage respondió ${res.status} al borrar archivos${cuerpo ? ` — ${cuerpo.slice(0, 200)}` : ''}`)
  }
}
