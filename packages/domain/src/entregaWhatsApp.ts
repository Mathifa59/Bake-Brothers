/**
 * Estados de entrega de un mensaje que mandó Bake Brothers por WhatsApp (el bot o una persona), tal como los informa
 * Meta en los `statuses` del webhook: enviado → entregado → leído, o FALLIDO con un motivo. Lógica pura.
 */
export type EstadoEntrega = 'enviado' | 'entregado' | 'leido' | 'fallido'

export interface ErrorEntrega {
  codigo: number | null
  /** Motivo en palabras del equipo (lo que se muestra en la burbuja). */
  motivo: string
  /** Lo que dijo Meta, tal cual (para soporte). */
  detalleMeta?: string
}

export interface EntregaMensaje {
  estado: EstadoEntrega
  /** Instante del último cambio (ISO). */
  en: string
  error?: ErrorEntrega
}

const ESTADO_DE_META: Record<string, EstadoEntrega> = {
  sent: 'enviado',
  delivered: 'entregado',
  read: 'leido',
  failed: 'fallido',
}

/** `sent`/`delivered`/`read`/`failed` → estado propio; cualquier otro (p. ej. `deleted`, `warning`) → null. */
export function estadoEntregaDeMeta(status: unknown): EstadoEntrega | null {
  return typeof status === 'string' ? ESTADO_DE_META[status] ?? null : null
}

const ORDEN: Record<EstadoEntrega, number> = { enviado: 1, entregado: 2, leido: 3, fallido: 4 }

/**
 * Meta puede mandar los estados desordenados o repetidos (un `delivered` que llega después del `read`). Un estado
 * nunca retrocede; `fallido` gana siempre (si falló, eso es lo que el equipo tiene que ver).
 */
export function combinarEntrega(actual: EntregaMensaje | null | undefined, nuevo: EntregaMensaje): EntregaMensaje {
  if (!actual) return nuevo
  if (actual.estado === 'fallido' && nuevo.estado !== 'fallido') return actual
  return ORDEN[nuevo.estado] >= ORDEN[actual.estado] ? nuevo : actual
}

/** Motivos conocidos de la Cloud API de WhatsApp, en palabras del equipo. */
const MOTIVOS: Record<number, string> = {
  131047: 'Pasaron más de 24 horas desde el último mensaje del cliente: solo se puede enviar una plantilla.',
  470: 'Pasaron más de 24 horas desde el último mensaje del cliente: solo se puede enviar una plantilla.',
  131026: 'No se pudo entregar: el número puede no tener WhatsApp, usar una versión muy antigua o no haber aceptado las condiciones de WhatsApp.',
  131049: 'Meta no lo entregó para cuidar la experiencia del cliente (límite de mensajes de marketing). Prueba más tarde.',
  131050: 'El cliente pidió no recibir mensajes de marketing de este número.',
  131051: 'WhatsApp no admite este tipo de mensaje.',
  131052: 'WhatsApp no pudo descargar el archivo.',
  131053: 'No se pudo procesar el archivo: formato o tamaño no válido.',
  131042: 'Hay un problema con el método de pago de la cuenta de WhatsApp Business.',
  131048: 'Meta limitó los envíos de este número por calidad (demasiados reportes o bloqueos).',
  131056: 'Se mandaron demasiados mensajes seguidos a este cliente: espera un momento y vuelve a intentar.',
  131021: 'No se puede enviar un mensaje al mismo número que lo envía.',
  131031: 'La cuenta de WhatsApp Business está bloqueada.',
  368: 'El número está bloqueado temporalmente por Meta por incumplir sus políticas.',
  130472: 'Meta no entregó el mensaje (el número del cliente está en una prueba de Meta).',
  131000: 'Meta tuvo un error al enviar el mensaje. Vuelve a intentar.',
  132000: 'La plantilla no tiene la cantidad correcta de variables.',
  132001: 'La plantilla no existe o no está aprobada en ese idioma.',
  132007: 'La plantilla no cumple las políticas de Meta.',
  132012: 'Las variables de la plantilla no tienen el formato correcto.',
  132015: 'La plantilla está pausada por baja calidad.',
  132016: 'La plantilla está desactivada.',
}

/** Arma el motivo de un fallo a partir de `errors[0]` de un status `failed` de Meta. Nunca devuelve vacío. */
export function errorDeEntrega(errorMeta: unknown): ErrorEntrega {
  const e = (typeof errorMeta === 'object' && errorMeta !== null ? errorMeta : {}) as Record<string, unknown>
  const codigo = typeof e.code === 'number' ? e.code : typeof e.code === 'string' && /^\d+$/.test(e.code) ? Number(e.code) : null
  const datos = (e.error_data ?? {}) as Record<string, unknown>
  const partes = [e.title, e.message, datos.details].filter((x): x is string => typeof x === 'string' && x.trim() !== '')
  const detalleMeta = [...new Set(partes)].join(' · ') || undefined
  const conocido = codigo !== null ? MOTIVOS[codigo] : undefined
  const motivo = conocido ?? (codigo !== null ? `Meta no entregó el mensaje (código ${codigo}).` : 'Meta no entregó el mensaje.')
  return { codigo, motivo, ...(detalleMeta ? { detalleMeta } : {}) }
}
