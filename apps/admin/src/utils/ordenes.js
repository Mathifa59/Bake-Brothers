import { posicionSabor, saborDeEmpanada } from '@bakebrothers/domain'

/** Mensajes en español para los errores que devuelve la API de órdenes y producción. */
const MENSAJES = {
  SIN_ITEMS: 'Agrega al menos un producto.',
  FECHA_INVALIDA: 'La fecha no es válida.',
  HORA_INVALIDA: 'La hora no se entiende. Escríbela así: 7:30.',
  PRODUCTO_NO_ENCONTRADO: 'Uno de los productos ya no existe en el catálogo.',
  NO_ES_EMPANADA: 'Ese producto no es una empanada.',
  TAMANO_NO_DISPONIBLE: 'Ese producto no viene en ese tamaño.',
  TAMANO_INVALIDO: 'Ese tamaño no existe para ese producto.',
  CLIENTE_REQUERIDO: 'Elige un cliente o escribe el nombre de uno nuevo.',
  CLIENTE_NO_ENCONTRADO: 'No se encontró ese cliente.',
  REFERENCIA_REQUERIDA: 'Escribe el número de orden de Rappi.',
  TOTAL_INVALIDO: 'El total tiene que ser mayor que cero.',
  ORDEN_RAPPI_DUPLICADA: 'Esa orden de Rappi ya está registrada.',
  CANTIDAD_INVALIDA: 'La cantidad no es válida.',
  NO_ESTA_EN_EL_PLAN: 'Ese producto no está en el plan de ese día.',
  SEDE_REQUERIDA: 'Elige una sede.',
  SIN_SEDE_ASIGNADA: 'Tu cuenta no tiene un local asignado.',
  NO_AUTORIZADO: 'Tu sesión venció. Vuelve a entrar.',
  NO_ALCANZA: 'No hay tanto libre para reservar: ya está producido y apartado.',
  NO_PRODUCIDO: 'Primero marca lo producido de ese producto.',
  SIN_CONTEO: 'Ese producto no lleva conteo en este local.',
  TAMANO_NO_ENCONTRADO: 'Ese tamaño no existe para ese producto.',
}

export function mensajeDeError(err) {
  if (err?.codigo === 'ORDEN_RAPPI_DUPLICADA' && err.detalle?.numero) return `Esa orden de Rappi ya está registrada (${err.detalle.numero}).`
  return MENSAJES[err?.codigo] ?? err?.message ?? 'No se pudo completar la acción.'
}

/** Empanadas del catálogo, en el orden en que el equipo nombra los sabores. */
export function ordenarEmpanadas(productos) {
  return productos
    .filter((p) => /^empanada\b/i.test(p.nombre))
    .sort((a, b) => posicionSabor(saborDeEmpanada(a.nombre)) - posicionSabor(saborDeEmpanada(b.nombre)))
}

export const saborCorto = (nombre) => saborDeEmpanada(nombre)

/** Tamaños con precio de un producto (los que se venden en tienda); el tamaño oculto «Mediana» no cuenta. */
export const tamanosDeTienda = (p) => (p.product_sizes ?? []).filter((t) => t.precio !== null && t.visible_publico !== false)

export const hoyMasDias = (iso, dias) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

// ——— Hora de despacho/entrega ———
const PRIMERA_HORA_MIN = 6 * 60 // 6:00 a. m.
const ULTIMA_HORA_MIN = 21 * 60 + 30 // 9:30 p. m.
const PASO_MIN = 15

/** Minutos desde la medianoche → «7:30 am» / «1:30 pm» (el texto que entiende el servidor y se lee bien). */
function textoDeMinutos(min) {
  const h24 = Math.floor(min / 60)
  const m = min % 60
  const sufijo = h24 >= 12 ? 'pm' : 'am'
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(m).padStart(2, '0')} ${sufijo}`
}

/** Las horas del selector, de 15 en 15 minutos: { valor: '7:30 am', etiqueta: '7:30 a. m.' }. */
export function opcionesDeHora(desdeMin = null, hastaMin = null) {
  const lista = []
  // hastaMin: la hora de cierre del local (a esa hora exacta ya no se recoge).
  const ultima = hastaMin !== null ? hastaMin - 1 : ULTIMA_HORA_MIN
  for (let min = PRIMERA_HORA_MIN; min <= ultima; min += PASO_MIN) {
    if (desdeMin !== null && min < desdeMin) continue
    const valor = textoDeMinutos(min)
    lista.push({ valor, etiqueta: valor.replace(' am', ' a. m.').replace(' pm', ' p. m.') })
  }
  return lista
}

/**
 * Lleva una hora escrita de cualquier forma («7:30», «07:30», «1:30 pm», «16:00», «4pm») al formato del selector.
 * Sin am/pm se toma tal cual en reloj de 24 h: «7:30» es la mañana (los despachos de mayoristas son de madrugada) y
 * «16:00» las 4 p. m. Si no se entiende, se devuelve tal cual.
 */
export function aOpcionDeHora(texto) {
  const crudo = String(texto ?? '').trim().toLowerCase()
  const m = crudo.match(/^(\d{1,2})(?:[:.h](\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)?$/)
  if (!m) return String(texto ?? '')
  let h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  const sufijo = m[3]?.replace(/[\s.]/g, '')
  if (min > 59 || h > 23) return String(texto ?? '')
  if (sufijo === 'pm' && h < 12) h += 12
  else if (sufijo === 'am' && h === 12) h = 0
  return textoDeMinutos(h * 60 + min)
}

// ——— Fecha y local de Órdenes en la dirección (/ordenes?fecha=…&local=…) ———
const ISO_FECHA = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** La fecha de la dirección, solo si es una fecha de calendario real (si no, null). */
export function fechaDeLaDireccion(valor) {
  if (!valor || !ISO_FECHA.test(valor)) return null
  const d = new Date(`${valor}T12:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== valor ? null : valor
}

/** El local de la dirección: un id de local o «todos» (si no, null). */
export const localDeLaDireccion = (valor) => (valor === 'todos' || (valor && UUID.test(valor)) ? valor : null)

/** Ruta para volver a Órdenes: solo rutas propias de Órdenes (nunca otro sitio). */
export const volverAOrdenes = (valor) => (valor && /^\/ordenes(\?|$)/.test(valor) ? valor : null)

/** «lunes 15/12» (la fecha es de calendario, sin hora: se lee igual en cualquier huso). */
export function diaConFecha(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  const fecha = new Date(Date.UTC(y, m - 1, d, 12))
  const dia = new Intl.DateTimeFormat('es-PE', { weekday: 'long', timeZone: 'UTC' }).format(fecha)
  return `${dia} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`
}

/** «Registrando para el lunes 15/12 · Cedros» — lo que se ve arriba del formulario y en la barra de registrar. */
export function textoRegistrandoPara(fechaISO, nombreLocal) {
  if (!fechaISO) return 'Elige la fecha de entrega'
  return `Registrando para el ${diaConFecha(fechaISO)} · ${nombreLocal ?? 'sin local (se asigna después)'}`
}

/** Minutos del día en hora de Lima (no la del dispositivo): para no ofrecer horas que ya pasaron. */
export function minutosAhoraLima(ahora = new Date()) {
  const partes = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(ahora)
  const h = Number(partes.find((p) => p.type === 'hour')?.value ?? 0) % 24
  const m = Number(partes.find((p) => p.type === 'minute')?.value ?? 0)
  return h * 60 + m
}
