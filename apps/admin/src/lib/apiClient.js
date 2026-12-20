import { supabase } from './supabase'

// El puente hacia apps/api — a diferencia del resto del dashboard (que
// habla directo con Supabase), la creación de un pedido pasa por acá:
// apps/api verifica el JWT real del operador y recalcula todo del lado del
// servidor, nunca confía en lo que arme el navegador.
// Sin VITE_API_URL: en un build de producción/vista previa se usa la API real
// (antes caía a localhost aunque el panel estuviera publicado); en desarrollo
// sigue siendo la API local.
const BASE_URL = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? 'https://api.bake-brothers.com' : 'http://localhost:3001')

async function pedirConAuth(path, options = {}) {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session) throw new Error('No hay sesión activa')

  return fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${session.access_token}`,
      ...options.headers,
    },
  })
}

/**
 * Llamada genérica a la API con la sesión del panel. Devuelve el JSON; si falla, lanza un Error con
 * .codigo (el código estable de la API), .detalle (el texto para mostrar) y .estado (HTTP).
 */
export async function llamarApi(path, { method = 'GET', body } = {}) {
  const res = await pedirConAuth(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.detalle || data.error || `Error del servidor (${res.status})`)
    err.codigo = data.error
    err.detalle = data.detalle
    err.estado = res.status
    throw err
  }
  return data
}

/** Crea un pedido real vía apps/api. Lanza un Error con .codigo/.detalle si falla. */
export async function crearPedidoDashboard(payload) {
  const res = await pedirConAuth('/api/dashboard/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || `Error del servidor (${res.status})`)
    err.codigo = data.error
    err.detalle = data.detalle
    throw err
  }
  return data
}

/** Responde de verdad por WhatsApp desde la bandeja de Conversaciones. Lanza un Error con .codigo/.detalle si falla. */
export async function responderConversacion(conversacionId, texto) {
  const res = await pedirConAuth(`/api/dashboard/conversaciones/${encodeURIComponent(conversacionId)}/responder`, {
    method: 'POST',
    body: JSON.stringify({ texto }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || `Error del servidor (${res.status})`)
    err.codigo = data.error
    err.detalle = data.detalle
    throw err
  }
  return data
}

/**
 * URL firmada (vence en 5 min) de un archivo que mandó el cliente. Con `descargar`, el navegador lo baja con su nombre.
 * Devuelve { url, tipo, mimeType, nombreArchivo, tamanoBytes }. Lanza un Error con .codigo/.detalle si falla.
 */
export const urlDeArchivoDeConversacion = (conversacionId, mediaId, descargar = false) =>
  llamarApi(
    `/api/dashboard/conversaciones/${encodeURIComponent(conversacionId)}/media/${encodeURIComponent(mediaId)}${descargar ? '?descargar=1' : ''}`
  )

/**
 * Plantillas aprobadas de Meta que se pueden mandar a esa conversación (se leen de Meta en el momento).
 * Devuelve { plantillas, noSoportadas, ventanaAbierta }. Lanza un Error con .codigo/.detalle si falla.
 */
export async function plantillasDeConversacion(conversacionId) {
  const res = await pedirConAuth(`/api/dashboard/conversaciones/${encodeURIComponent(conversacionId)}/plantillas`)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || `Error del servidor (${res.status})`)
    err.codigo = data.error
    err.detalle = data.detalle
    err.faltan = data.faltan
    throw err
  }
  return data
}

/** Envía una plantilla aprobada. `valores` es { [clave de variable]: texto }. Lanza un Error con .codigo/.detalle si falla. */
export async function enviarPlantillaConversacion(conversacionId, { nombre, idioma, valores }) {
  const res = await pedirConAuth(`/api/dashboard/conversaciones/${encodeURIComponent(conversacionId)}/plantilla`, {
    method: 'POST',
    body: JSON.stringify({ nombre, idioma, valores }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || `Error del servidor (${res.status})`)
    err.codigo = data.error
    err.detalle = data.detalle
    err.faltan = data.faltan
    throw err
  }
  return data
}

/**
 * Tomar / devolver al bot / cerrar una conversación (o, solo dirección, asignar su local con accion = 'sede').
 * Una conversación sin local queda en el local de quien la toma. Lanza un Error con .codigo/.detalle si falla.
 */
export async function gestionarConversacion(conversacionId, accion, cuerpo = {}) {
  const res = await pedirConAuth(`/api/dashboard/conversaciones/${encodeURIComponent(conversacionId)}/${accion}`, {
    method: 'POST',
    body: JSON.stringify(cuerpo),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || `Error del servidor (${res.status})`)
    err.codigo = data.error
    err.detalle = data.detalle
    throw err
  }
  return data
}

/**
 * Simulador del bot (solo admin): manda un mensaje "como cliente" al cerebro real
 * y devuelve su respuesta. No envía nada por WhatsApp. La conversación vive en el
 * navegador: se reenvía el historial en cada turno. Lanza un Error con .codigo/.detalle si falla.
 */
export async function simularMensajeBot({ mensaje, sedeId, estado, historial, campana }) {
  let res
  try {
    res = await pedirConAuth('/api/dashboard/simulador/mensaje', {
      method: 'POST',
      body: JSON.stringify({ mensaje, sedeId, estado, historial, campana: campana ?? null }),
    })
  } catch (e) {
    // fetch lanza TypeError ante CORS bloqueado, API caída o sin red.
    const err = new Error(e?.message === 'No hay sesión activa' ? e.message : 'No se pudo conectar con la API')
    err.codigo = e?.message === 'No hay sesión activa' ? 'SIN_SESION' : 'SIN_CONEXION'
    throw err
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || `Error del servidor (${res.status})`)
    err.codigo = data.error
    err.detalle = data.detalle
    err.status = res.status
    throw err
  }
  return data
}

/**
 * Importador de Mifact (solo admin): guarda los códigos de Mifact de las coincidencias que el admin dejó
 * marcadas — uno por unidad vendible y almacén. Solo guarda códigos: jamás un precio ni un nombre. Lanza un
 * Error con .codigo/.detalle si falla.
 */
export async function guardarCodigosMifact(asignaciones) {
  const res = await pedirConAuth('/api/dashboard/mifact/codigos', {
    method: 'POST',
    body: JSON.stringify({ asignaciones }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || `Error del servidor (${res.status})`)
    err.codigo = data.error
    err.detalle = data.detalle ?? (data.detalles ? data.detalles.map((d) => `${d.campo}: ${d.mensaje}`).join('; ') : undefined)
    throw err
  }
  return data
}

/**
 * Trae el comprobante como blob (no como link directo: el navegador no
 * manda el header de Authorization en una navegación normal) y devuelve una
 * URL de objeto lista para abrir/imprimir. Quien la use debe revocarla
 * (URL.revokeObjectURL) cuando ya no la necesite.
 */
export async function obtenerComprobantePdfUrl(numero) {
  const res = await pedirConAuth(`/api/dashboard/orders/${encodeURIComponent(numero)}/comprobante.pdf`)
  if (!res.ok) throw new Error(`No se pudo obtener el comprobante (${res.status})`)
  const blob = await res.blob()
  return URL.createObjectURL(blob)
}

// ——— Respuestas JSON con error legible (notificaciones push, órdenes, plan del día) ———
async function jsonOError(res) {
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || `Error del servidor (${res.status})`)
    err.codigo = data.error
    err.estado = res.status
    err.status = res.status
    // Algunas rutas (comprobantes) mandan además una frase lista para mostrar.
    err.mensaje = typeof data.mensaje === 'string' ? data.mensaje : undefined
    err.detalle = data.detalle ?? (data.detalles ? data.detalles.map((d) => `${d.campo}: ${d.mensaje}`).join('; ') : undefined)
    throw err
  }
  return data
}

async function llamar(path, { method = 'GET', body } = {}) {
  return jsonOError(await pedirConAuth(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }))
}

// ——— Notificaciones push ———
/** La clave pública VAPID con la que el navegador se suscribe. Lanza PUSH_NO_CONFIGURADO (503) si la API no la tiene. */
export const traerClavePush = async () => (await jsonOError(await pedirConAuth('/api/dashboard/push/clave'))).clave

export const guardarSuscripcionPush = async (suscripcion) =>
  jsonOError(
    await pedirConAuth('/api/dashboard/push/suscribir', {
      method: 'POST',
      body: JSON.stringify({ endpoint: suscripcion.endpoint, keys: suscripcion.keys, userAgent: navigator.userAgent.slice(0, 300) }),
    })
  )

export const quitarSuscripcionPush = async (endpoint) =>
  jsonOError(await pedirConAuth('/api/dashboard/push/desuscribir', { method: 'POST', body: JSON.stringify({ endpoint }) }))

/** Manda un aviso de prueba a los dispositivos de quien lo pide. */
export const probarPush = async () => jsonOError(await pedirConAuth('/api/dashboard/push/probar', { method: 'POST', body: '{}' }))

// ——— Órdenes, plan del día y hojas para imprimir ———

/** Plan de producción del día (por pedido + vitrina) y su hoja. `sedeId` solo lo usa la dirección; un empleado siempre ve la suya. */
export const traerPlanDelDia = (fecha, sedeId) =>
  llamar(`/api/dashboard/produccion/plan?fecha=${encodeURIComponent(fecha)}${sedeId ? `&sedeId=${encodeURIComponent(sedeId)}` : ''}`)

/** Marca un producto del plan como producido: deja el stock de la sede disponible (y suma el conteo si se lleva). */
export const marcarProducido = (cuerpo) => llamar('/api/dashboard/produccion/producido', { method: 'POST', body: cuerpo })
/** «Ajustar» lo reservado del día de un producto ya producido (con motivo). */
export const deshacerEntrega = (numero, motivo) => llamar(`/api/dashboard/orders/${encodeURIComponent(numero)}/deshacer-entrega`, { method: 'POST', body: { motivo } })
export const buscarClientes = (q) => llamar(`/api/dashboard/clientes/buscar?q=${encodeURIComponent(q)}`)
export const ajustarReserva = (cuerpo) => llamar('/api/dashboard/produccion/reserva', { method: 'POST', body: cuerpo })

export const registrarOrdenMayorista = (cuerpo) => llamar('/api/dashboard/ordenes/mayorista', { method: 'POST', body: cuerpo })
export const registrarOrdenRappi = (cuerpo) => llamar('/api/dashboard/ordenes/rappi', { method: 'POST', body: cuerpo })

/** Las líneas de la última orden de un mayorista («repetir el anterior»), o null si no tiene. */
export async function ultimaOrdenMayorista(clienteId) {
  try {
    return await llamar(`/api/dashboard/ordenes/mayorista/ultima?clienteId=${encodeURIComponent(clienteId)}`)
  } catch (err) {
    if (err.status === 404) return null
    throw err
  }
}

// ——— Comprobantes electrónicos (Mifact) de un pedido — solo administración ———
const idc = encodeURIComponent

/** Quién factura el pedido, a quién se emitiría, qué botones se habilitan y los comprobantes que ya tiene. */
export const traerFacturacionDePedido = (numero) => llamar(`/api/dashboard/pedidos/${idc(numero)}/facturacion`)

/** Emite la boleta o factura. El receptor sale del cliente del pedido (el servidor lo decide, aquí no se manda). */
export const emitirComprobante = (pedido, tipo) => llamar('/api/dashboard/comprobantes', { method: 'POST', body: { pedido, tipo } })

/** Boletas/facturas con más de 2 días esperando a Mifact/SUNAT (alerta del Resumen). */
export const traerComprobantesSinRespuesta = () => llamar('/api/dashboard/comprobantes/sin-respuesta')

export const consultarEstadoComprobante = (id) => llamar(`/api/dashboard/comprobantes/${idc(id)}/estado`, { method: 'POST', body: {} })
export const reintentarComprobante = (id) => llamar(`/api/dashboard/comprobantes/${idc(id)}/reintentar`, { method: 'POST', body: {} })
export const anularComprobante = (id, motivo) => llamar(`/api/dashboard/comprobantes/${idc(id)}/anular`, { method: 'POST', body: { motivo } })

/** Completa en el cliente lo que va en sus comprobantes. Solo se mandan los campos que cambian. */
export const guardarFacturacionDeCliente = (clienteId, datos) =>
  llamar(`/api/dashboard/clientes/${idc(clienteId)}/facturacion`, { method: 'PUT', body: datos })

export const abrirPdfDeComprobante = (id, nombreArchivo = 'comprobante.pdf') =>
  abrirPdfAutenticado(`/api/dashboard/comprobantes/${idc(id)}/pdf`, nombreArchivo)

/**
 * Abre una hoja en PDF (el navegador no manda el header de Authorization en una navegación normal, así que se
 * trae como blob). La pestaña se abre ANTES de pedir el PDF: los celulares bloquean una ventana abierta después
 * de un `await`. Si no se pudo abrir, se descarga.
 */
export async function abrirPdfAutenticado(path, nombreArchivo = 'hoja.pdf') {
  const ventana = window.open('', '_blank')
  try {
    const res = await pedirConAuth(path)
    if (!res.ok) throw new Error(`No se pudo generar la hoja (${res.status})`)
    const url = URL.createObjectURL(await res.blob())
    if (ventana) {
      ventana.location.href = url
    } else {
      const a = document.createElement('a')
      a.href = url
      a.download = nombreArchivo
      a.click()
    }
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000)
  } catch (err) {
    ventana?.close()
    throw err
  }
}

/**
 * Manda una foto (JPG/PNG) o un PDF al cliente por WhatsApp. El archivo va tal cual en el cuerpo; nombre y pie en la
 * query. Lanza un Error con .codigo/.detalle si falla (p. ej. ventana de 24 h cerrada o Meta rechazó el envío).
 */
export async function enviarAdjuntoConversacion(conversacionId, archivo, pie = '') {
  const params = new URLSearchParams({ nombre: archivo.name || '' })
  if (pie.trim()) params.set('pie', pie.trim())
  const res = await pedirConAuth(`/api/dashboard/conversaciones/${encodeURIComponent(conversacionId)}/adjunto?${params}`, {
    method: 'POST',
    body: archivo,
    headers: { 'Content-Type': archivo.type },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.detalle || data.error || `Error del servidor (${res.status})`)
    err.codigo = data.error
    err.detalle = data.detalle
    err.estado = res.status
    throw err
  }
  return data
}

/** Espacio usado en Supabase (archivos y base) frente al límite del plan. Solo Administración. */
export const usoAlmacenamiento = () => llamarApi('/api/dashboard/almacenamiento')

// ——— Venta tipo caja (Entrega B) ———

/** ¿Está Mifact configurado para la razón social de este local (recojo/mostrador) y para delivery? */
export const documentosDeCaja = (sedeId) =>
  llamarApi(`/api/dashboard/caja/documentos${sedeId ? `?sedeId=${encodeURIComponent(sedeId)}` : ''}`)

/** Cobra un pedido ya registrado (orden de mayorista o encargo por cobrar). `total` solo si aún no tiene precio. */
export const cobrarPedido = (numero, { medio, monto, total }) =>
  llamarApi(`/api/dashboard/orders/${encodeURIComponent(numero)}/cobros`, { method: 'POST', body: { medio, monto, total } })

/** «Comprobante pendiente · Reintentar» desde la venta. */
export const reintentarComprobanteDeVenta = (numero, tipo, comprobanteId) =>
  llamarApi(`/api/dashboard/orders/${encodeURIComponent(numero)}/comprobante`, { method: 'POST', body: { tipo, comprobanteId } })

/** Trae un PDF autenticado como URL local (para mostrarlo dentro del panel: vista previa, imprimir, descargar). */
export async function urlDePdf(path) {
  const res = await pedirConAuth(path)
  if (!res.ok) throw new Error(`No se pudo generar el PDF (${res.status})`)
  return URL.createObjectURL(await res.blob())
}

/** { numero: cobrado } de los pedidos de un día (para «Pagado / Por cobrar» en Órdenes). */
export const cobradoDelDia = (fecha, sedeId) =>
  llamarApi(`/api/dashboard/orders/cobrado?fecha=${encodeURIComponent(fecha)}${sedeId ? `&sedeId=${encodeURIComponent(sedeId)}` : ''}`)

// ——— Caja por local y turno (Entrega C) ———
const conSede = (sedeId) => (sedeId ? `?sedeId=${encodeURIComponent(sedeId)}` : '')
/** Estado de la caja del local: el turno abierto (o null), la sugerencia de efectivo inicial y a quién entregar. */
export const estadoDeCaja = (sedeId) => llamar(`/api/dashboard/caja${conSede(sedeId)}`)
export const abrirCaja = (cuerpo) => llamar('/api/dashboard/caja/abrir', { method: 'POST', body: cuerpo })
export const movimientoDeCaja = (cuerpo) => llamar('/api/dashboard/caja/movimientos', { method: 'POST', body: cuerpo })
export const cerrarCaja = (cuerpo) => llamar('/api/dashboard/caja/cerrar', { method: 'POST', body: cuerpo })
/** Historial de arqueos (solo Administración). */
export const historialDeCaja = (desde, hasta, sedeId) =>
  llamar(`/api/dashboard/caja/turnos?desde=${desde}&hasta=${hasta}${sedeId ? `&sedeId=${encodeURIComponent(sedeId)}` : ''}`)
export const rutaCierreDeCaja = (turnoId) => `/api/dashboard/caja/turnos/${turnoId}/cierre.pdf`

// ——— «Hoy»: turno del equipo y qué sale (Fase 2, D1) ———
const consulta = (params) => {
  const q = Object.entries(params).filter(([, v]) => v)
  return q.length ? `?${q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}` : ''
}
const enviar = (path, body = {}) => llamar(path, { method: 'POST', body })
/** Todo lo de la pantalla «Hoy» de un local y fecha (la API decide el local de una cuenta con local fijo). */
export const datosDeHoy = (sedeId, fecha) => llamar(`/api/dashboard/hoy${consulta({ sedeId, fecha })}`)
export const iniciarTurnoEquipo = (sedeId, recibir = false) => enviar('/api/dashboard/hoy/iniciar', { ...(sedeId ? { sedeId } : {}), recibir })
export const recibirTurnoEquipo = (sedeId) => enviar('/api/dashboard/hoy/recibir', sedeId ? { sedeId } : {})
export const cerrarTurnoEquipo = (sedeId, nota) => enviar('/api/dashboard/hoy/cerrar', { ...(sedeId ? { sedeId } : {}), nota })
export const asignarPuestoTurno = (sedeId, usuarioId, puestoId) => enviar('/api/dashboard/hoy/puestos', { ...(sedeId ? { sedeId } : {}), usuarioId, puestoId })
export const quitarPuestoTurno = (id) => enviar(`/api/dashboard/hoy/puestos/${id}/quitar`)
export const agregarPrioridadTurno = (sedeId, texto) => enviar('/api/dashboard/hoy/prioridades', { ...(sedeId ? { sedeId } : {}), texto })
export const cambiarPrioridadTurno = (id, cambio) => enviar(`/api/dashboard/hoy/prioridades/${id}`, cambio)
export const agregarPendienteTurno = (sedeId, texto, responsableId) =>
  enviar('/api/dashboard/hoy/pendientes', { ...(sedeId ? { sedeId } : {}), texto, responsableId: responsableId || null })
export const cambiarPendienteTurno = (id, cambio) => enviar(`/api/dashboard/hoy/pendientes/${id}`, cambio)
export const listaDePuestos = () => llamar('/api/dashboard/puestos')
export const guardarPuestoTurno = (puesto) => enviar('/api/dashboard/puestos', puesto)
export const rutaQueSaleHoy = (sedeId, fecha, formato = 'ticket') => `/api/dashboard/hoy/que-sale.pdf${consulta({ sedeId, fecha, formato })}`

// ——— Fase 2 · D2: empaque, despacho (entregas parciales), merma y etiquetas de bandeja ———
export const traerDespacho = (fecha, sedeId) =>
  llamar(`/api/dashboard/despacho?fecha=${encodeURIComponent(fecha)}${sedeId ? `&sedeId=${encodeURIComponent(sedeId)}` : ''}`)
export const guardarEmpaque = (numero, lineas) =>
  llamar(`/api/dashboard/orders/${encodeURIComponent(numero)}/empaque`, { method: 'POST', body: { lineas } })
export const registrarEntrega = (numero, lineas, nota) =>
  llamar(`/api/dashboard/orders/${encodeURIComponent(numero)}/entregas`, { method: 'POST', body: { lineas, nota: nota || null } })
export const deshacerEntregaParcial = (numero, entregaId, motivo) =>
  llamar(`/api/dashboard/orders/${encodeURIComponent(numero)}/entregas/${encodeURIComponent(entregaId)}/deshacer`, { method: 'POST', body: { motivo } })
export const registrarMerma = (cuerpo) => llamar('/api/dashboard/produccion/merma', { method: 'POST', body: cuerpo })
export function abrirEtiquetas({ fecha, sedeId, productId, tamano, area }) {
  const q = new URLSearchParams({ fecha })
  if (sedeId) q.set('sedeId', sedeId)
  if (productId) q.set('productId', productId)
  if (tamano) q.set('tamano', tamano)
  if (area) q.set('area', area)
  return abrirPdfAutenticado(`/api/dashboard/produccion/etiquetas.pdf?${q.toString()}`, `etiquetas-${fecha}.pdf`)
}
