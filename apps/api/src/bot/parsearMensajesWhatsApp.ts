import { errorDeEntrega, estadoEntregaDeMeta, type ErrorEntrega, type EstadoEntrega } from '@bakebrothers/domain'

/**
 * El mismo webhook de Meta recibe eventos de Messenger (`object: "page"`) e
 * Instagram (`object: "instagram"`) — ninguno de los dos tiene parser real
 * todavía (ver routes/webhook.ts). Se usa solo para saber a qué canal
 * corresponde un evento que se va a guardar sin procesar, no para leer nada
 * de su contenido.
 */
export function detectarCanalNoWhatsApp(payload: unknown): 'facebook' | 'instagram' | null {
  if (typeof payload !== 'object' || payload === null) return null
  const object = (payload as Record<string, unknown>).object
  if (object === 'page') return 'facebook'
  if (object === 'instagram') return 'instagram'
  return null
}

/** Tipos de archivo que se descargan y guardan en Storage. */
export type TipoMediaWhatsApp = 'image' | 'audio' | 'document' | 'video' | 'sticker'

/**
 * Qué clase de mensaje es. `no_soportado` = un tipo que Bake OS no sabe mostrar (encuesta, pedido de catálogo,
 * mensaje de sistema, uno que Meta marca `unsupported`…): igual se anota en la conversación como «Mensaje no
 * soportado (tipo X)» y pasa a una persona. Nada se descarta en silencio.
 */
export type TipoMensajeWhatsApp =
  | 'text'
  | TipoMediaWhatsApp
  | 'location'
  | 'contacts'
  | 'interactive'
  | 'button'
  | 'reaction'
  | 'no_soportado'

export interface MediaEntrante {
  tipo: TipoMediaWhatsApp
  mediaId: string
  mimeType: string
  /** Nombre del archivo (solo documentos). */
  nombreArchivo?: string
  sha256?: string
  /** Audio grabado como nota de voz (`voice: true`). */
  notaDeVoz?: boolean
  /** Sticker animado. */
  animado?: boolean
}

export interface UbicacionEntrante {
  latitud: number
  longitud: number
  nombre?: string
  direccion?: string
}

export interface ContactoEntrante {
  nombre: string
  telefonos: string[]
}

export interface MensajeWhatsAppEntrante {
  mensajeId: string
  telefono: string
  /**
   * Texto que escribió el cliente: el cuerpo de un texto, el pie de una foto/video/documento (puede venir vacío),
   * el título del botón que tocó, la ubicación o el contacto en palabras. Vacío en un audio o un sticker.
   */
  texto: string
  phoneNumberId: string
  tipo: TipoMensajeWhatsApp
  /** Nombre del perfil de WhatsApp de quien escribe (`contacts[].profile.name`), si Meta lo manda. */
  nombrePerfil?: string
  /** Solo si es una imagen (p. ej. la captura de un pago): la lee bot/procesarCapturaPago.ts con el bot encendido. */
  imagen?: { mediaId: string; mimeType: string }
  /** Foto, audio, documento, video o sticker: se descarga y se guarda en Storage al recibirlo. */
  media?: MediaEntrante
  ubicacion?: UbicacionEntrante
  contactos?: ContactoEntrante[]
  /** Reacción a un mensaje: el emoji (vacío si la quitó). */
  reaccion?: { emoji: string; aMensajeId?: string }
  /** El `type` tal como lo mandó Meta (útil en `no_soportado`). */
  tipoOriginal: string
}

const MIME_POR_DEFECTO: Record<TipoMediaWhatsApp, string> = {
  image: 'image/jpeg',
  audio: 'audio/ogg',
  document: 'application/octet-stream',
  video: 'video/mp4',
  sticker: 'image/webp',
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

/** Ubicación en una línea: «Ubicación: Bake Brothers · Av. X 123 (-12.17, -77.01)». */
export function textoDeUbicacion(u: UbicacionEntrante): string {
  const partes = [u.nombre, u.direccion].filter(Boolean).join(' · ')
  return `Ubicación: ${partes ? `${partes} ` : ''}(${u.latitud.toFixed(5)}, ${u.longitud.toFixed(5)})`
}

/** Contactos en una línea: «Contacto: Juan Pérez +51 999 999 999». */
export function textoDeContactos(cs: ContactoEntrante[]): string {
  return cs.map((c) => `Contacto: ${[c.nombre, ...c.telefonos].filter(Boolean).join(' ')}`).join('\n')
}

function leerMedia(tipo: TipoMediaWhatsApp, cuerpo: Record<string, unknown> | undefined): MediaEntrante | null {
  const id = str(cuerpo?.id)
  if (!id) return null
  const media: MediaEntrante = { tipo, mediaId: id, mimeType: str(cuerpo?.mime_type) ?? MIME_POR_DEFECTO[tipo] }
  const sha = str(cuerpo?.sha256)
  if (sha) media.sha256 = sha
  if (tipo === 'document') {
    const nombre = str(cuerpo?.filename)
    if (nombre) media.nombreArchivo = nombre.slice(0, 200)
  }
  if (tipo === 'audio' && cuerpo?.voice === true) media.notaDeVoz = true
  if (tipo === 'sticker' && cuerpo?.animated === true) media.animado = true
  return media
}

/**
 * Lee UN mensaje de Meta. Devuelve null solo si le faltan el id o el remitente (sin eso no hay a quién anotárselo);
 * cualquier tipo desconocido o mal formado vuelve como `no_soportado`, nunca se pierde.
 */
function leerMensaje(m: Record<string, unknown>, phoneNumberId: string, nombrePerfil: string | undefined): MensajeWhatsAppEntrante | null {
  const mensajeId = str(m.id)
  const telefono = str(m.from)
  if (!mensajeId || !telefono) return null
  const tipoOriginal = str(m.type) ?? 'desconocido'
  const base = { mensajeId, telefono, phoneNumberId, tipoOriginal, ...(nombrePerfil ? { nombrePerfil } : {}) }
  const noSoportado = (): MensajeWhatsAppEntrante => ({ ...base, tipo: 'no_soportado', texto: '' })
  const cuerpo = m[tipoOriginal] as Record<string, unknown> | undefined

  switch (tipoOriginal) {
    case 'text': {
      const texto = typeof (cuerpo as { body?: unknown } | undefined)?.body === 'string' ? ((cuerpo as { body: string }).body) : undefined
      return texto === undefined ? noSoportado() : { ...base, tipo: 'text', texto }
    }
    case 'image':
    case 'audio':
    case 'document':
    case 'video':
    case 'sticker': {
      const media = leerMedia(tipoOriginal, cuerpo)
      if (!media) return noSoportado()
      const texto = typeof cuerpo?.caption === 'string' ? cuerpo.caption : ''
      return {
        ...base,
        tipo: tipoOriginal,
        texto,
        media,
        ...(tipoOriginal === 'image' ? { imagen: { mediaId: media.mediaId, mimeType: media.mimeType } } : {}),
      }
    }
    case 'location': {
      const latitud = num(cuerpo?.latitude)
      const longitud = num(cuerpo?.longitude)
      if (latitud === undefined || longitud === undefined) return noSoportado()
      const ubicacion: UbicacionEntrante = { latitud, longitud }
      const nombre = str(cuerpo?.name)
      const direccion = str(cuerpo?.address)
      if (nombre) ubicacion.nombre = nombre
      if (direccion) ubicacion.direccion = direccion
      return { ...base, tipo: 'location', texto: textoDeUbicacion(ubicacion), ubicacion }
    }
    case 'contacts': {
      const lista = Array.isArray(m.contacts) ? (m.contacts as Record<string, unknown>[]) : []
      const contactos: ContactoEntrante[] = lista
        .map((c) => {
          const n = c?.name as Record<string, unknown> | undefined
          const nombre = str(n?.formatted_name) ?? [str(n?.first_name), str(n?.last_name)].filter(Boolean).join(' ')
          const telefonos = (Array.isArray(c?.phones) ? (c.phones as Record<string, unknown>[]) : [])
            .map((t) => str(t?.phone) ?? str(t?.wa_id))
            .filter((t): t is string => Boolean(t))
          return { nombre: nombre || 'Sin nombre', telefonos }
        })
        .filter((c) => c.nombre !== 'Sin nombre' || c.telefonos.length > 0)
      if (contactos.length === 0) return noSoportado()
      return { ...base, tipo: 'contacts', texto: textoDeContactos(contactos), contactos }
    }
    case 'interactive': {
      // Respuesta a un botón o a una lista que mandó el negocio: se trata como el texto que tocó el cliente.
      const sub = str(cuerpo?.type)
      const resp = (sub ? cuerpo?.[sub] : undefined) as Record<string, unknown> | undefined
      const titulo = str(resp?.title) ?? str(resp?.body)
      if (!titulo) return noSoportado()
      const descripcion = str(resp?.description)
      return { ...base, tipo: 'interactive', texto: descripcion ? `${titulo} — ${descripcion}` : titulo }
    }
    case 'button': {
      // Botón de respuesta rápida de una plantilla.
      const texto = str(cuerpo?.text) ?? str(cuerpo?.payload)
      return texto ? { ...base, tipo: 'button', texto } : noSoportado()
    }
    case 'reaction': {
      const emoji = typeof cuerpo?.emoji === 'string' ? cuerpo.emoji : ''
      const aMensajeId = str(cuerpo?.message_id)
      return { ...base, tipo: 'reaction', texto: emoji, reaccion: { emoji, ...(aMensajeId ? { aMensajeId } : {}) } }
    }
    default:
      return noSoportado()
  }
}

const ETIQUETA_MEDIA: Record<TipoMediaWhatsApp, string> = {
  image: '📷 Foto',
  audio: '🎤 Audio',
  document: '📄 Documento',
  video: '🎬 Video',
  sticker: 'Sticker',
}

/**
 * El texto que queda en el historial de la conversación (y en la lista, en el aviso y en la campana): legible aunque
 * el panel todavía no haya cargado el archivo. Un pie de foto se conserva.
 */
export function textoVisibleDeMensaje(m: Pick<MensajeWhatsAppEntrante, 'tipo' | 'texto' | 'media' | 'tipoOriginal' | 'reaccion'>): string {
  const texto = m.texto.trim()
  if (m.media) {
    const etiqueta = m.media.tipo === 'audio' && m.media.notaDeVoz ? '🎤 Nota de voz' : ETIQUETA_MEDIA[m.media.tipo]
    const nombre = m.media.nombreArchivo ? `: ${m.media.nombreArchivo}` : ''
    return texto ? `${etiqueta}${nombre} · ${texto}` : `${etiqueta}${nombre}`
  }
  if (m.tipo === 'reaction') return m.reaccion?.emoji ? `Reaccionó ${m.reaccion.emoji}` : 'Quitó su reacción'
  if (m.tipo === 'no_soportado') return `Mensaje no soportado (tipo ${m.tipoOriginal})`
  return texto
}

/**
 * Extrae los mensajes de un payload crudo de WhatsApp Cloud API (POST /webhook). Un solo delivery de Meta puede traer
 * varios mensajes agrupados (entry[]/changes[]), y también eventos que no son mensajes (statuses de entrega/lectura):
 * esos van por parsearEstadosWhatsApp.
 *
 * TODOS los tipos de mensaje vuelven (texto, foto, audio, documento, video, sticker, ubicación, contactos, botones,
 * reacciones); lo que no se reconoce vuelve como `no_soportado`. Nunca lanza: un payload con forma inesperada no
 * aporta mensajes (devuelve []), no rompe el webhook.
 */
export function parsearMensajesWhatsApp(payload: unknown): MensajeWhatsAppEntrante[] {
  const mensajes: MensajeWhatsAppEntrante[] = []
  if (typeof payload !== 'object' || payload === null) return mensajes
  const body = payload as Record<string, unknown>
  if (body.object !== 'whatsapp_business_account') return mensajes
  if (!Array.isArray(body.entry)) return mensajes

  for (const entry of body.entry) {
    const changes = (entry as Record<string, unknown> | null)?.changes
    if (!Array.isArray(changes)) continue

    for (const change of changes) {
      const value = (change as Record<string, unknown> | null)?.value as Record<string, unknown> | undefined
      const phoneNumberId = (value?.metadata as Record<string, unknown> | undefined)?.phone_number_id
      const listaMensajes = value?.messages
      if (typeof phoneNumberId !== 'string' || !Array.isArray(listaMensajes)) continue

      // Meta manda el nombre del perfil aparte, en `contacts`, enlazado por wa_id.
      const nombres = new Map<string, string>()
      if (Array.isArray(value?.contacts)) {
        for (const c of value.contacts as Record<string, unknown>[]) {
          const nombre = (c?.profile as Record<string, unknown> | undefined)?.name
          if (typeof c?.wa_id === 'string' && typeof nombre === 'string' && nombre.trim()) nombres.set(c.wa_id, nombre.trim())
        }
      }

      for (const msg of listaMensajes) {
        if (typeof msg !== 'object' || msg === null) continue
        const m = msg as Record<string, unknown>
        const nombrePerfil = typeof m.from === 'string' ? nombres.get(m.from) : undefined
        const leido = leerMensaje(m, phoneNumberId, nombrePerfil)
        if (leido) mensajes.push(leido)
      }
    }
  }
  return mensajes
}

/** Un cambio de estado de un mensaje que mandamos (bot o persona): enviado, entregado, leído o fallido. */
export interface EstadoWhatsAppEntrante {
  phoneNumberId: string
  /** wamid del mensaje que mandamos. */
  wamid: string
  /** A quién se mandó (wa_id del cliente). */
  destinatario: string
  estado: EstadoEntrega
  /** ISO, desde el `timestamp` de Meta (o ahora si no viene). */
  en: string
  error?: ErrorEntrega
}

/**
 * Extrae los `statuses` de un payload de WhatsApp Cloud API. Ignora los estados que no son de entrega (p. ej.
 * `deleted`) y lo mal formado. Nunca lanza.
 */
export function parsearEstadosWhatsApp(payload: unknown): EstadoWhatsAppEntrante[] {
  const estados: EstadoWhatsAppEntrante[] = []
  if (typeof payload !== 'object' || payload === null) return estados
  const body = payload as Record<string, unknown>
  if (body.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) return estados
  for (const entry of body.entry) {
    const changes = (entry as Record<string, unknown> | null)?.changes
    if (!Array.isArray(changes)) continue
    for (const change of changes) {
      const value = (change as Record<string, unknown> | null)?.value as Record<string, unknown> | undefined
      const phoneNumberId = (value?.metadata as Record<string, unknown> | undefined)?.phone_number_id
      if (typeof phoneNumberId !== 'string' || !Array.isArray(value?.statuses)) continue
      for (const s of value.statuses as Record<string, unknown>[]) {
        if (typeof s !== 'object' || s === null) continue
        const estado = estadoEntregaDeMeta(s.status)
        if (!estado || typeof s.id !== 'string' || !s.id || typeof s.recipient_id !== 'string') continue
        const segundos = typeof s.timestamp === 'string' ? Number(s.timestamp) : typeof s.timestamp === 'number' ? s.timestamp : NaN
        const en = Number.isFinite(segundos) ? new Date(segundos * 1000).toISOString() : new Date().toISOString()
        estados.push({
          phoneNumberId,
          wamid: s.id,
          destinatario: s.recipient_id,
          estado,
          en,
          ...(estado === 'fallido' ? { error: errorDeEntrega(Array.isArray(s.errors) ? s.errors[0] : undefined) } : {}),
        })
      }
    }
  }
  return estados
}
