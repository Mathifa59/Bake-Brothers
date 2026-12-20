import { abrirPdfAutenticado, llamarApi } from './apiClient'

const q = (obj) => new URLSearchParams(Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ''))).toString()
const id = (v) => encodeURIComponent(v)

// ——— Fase 2 · D3: traslados entre locales ———
export const listarTraslados = (filtros = {}) => llamarApi(`/api/dashboard/traslados?${q(filtros)}`)
export const crearTraslado = (datos) => llamarApi('/api/dashboard/traslados', { method: 'POST', body: datos })
export const recibirTraslado = (trasladoId, lineas, nota) =>
  llamarApi(`/api/dashboard/traslados/${id(trasladoId)}/recibir`, { method: 'POST', body: { lineas, nota: nota || null } })
export const anularTraslado = (trasladoId, motivo) => llamarApi(`/api/dashboard/traslados/${id(trasladoId)}/anular`, { method: 'POST', body: { motivo } })

// ——— Fase 2 · D3: la ruta (ventas en ruta y liquidación) ———
export const listarRutas = (sedeId) => llamarApi(`/api/dashboard/ruta?${q({ sedeId })}`)
export const venderEnRuta = (rutaId, lineas, medio) => llamarApi(`/api/dashboard/ruta/${id(rutaId)}/ventas`, { method: 'POST', body: { lineas, medio } })
export const anularVentaRuta = (ventaId, motivo) => llamarApi(`/api/dashboard/ruta/ventas/${id(ventaId)}/anular`, { method: 'POST', body: { motivo } })
export const liquidarRuta = (rutaId, datos) => llamarApi(`/api/dashboard/ruta/${id(rutaId)}/liquidar`, { method: 'POST', body: datos })
export const historialRutas = (filtros) => llamarApi(`/api/dashboard/ruta/historial?${q(filtros)}`)
export const abrirLiquidacion = (rutaId, fecha) => abrirPdfAutenticado(`/api/dashboard/ruta/${id(rutaId)}/liquidacion.pdf`, `liquidacion-ruta-${fecha}.pdf`)

const MENSAJES = {
  SIN_SEDE_ASIGNADA: 'Tu cuenta no tiene un local asignado.',
  SIN_PERFIL_PARA_ESTA_ACCION: 'Tu perfil no puede hacer esto.',
  OTRO_LOCAL: 'Eso es de otro local.',
  CAJA_CERRADA: 'No hay una caja abierta en el local: ábrela para recibir el efectivo de la ruta.',
}
export const mensajeDeError = (err) => MENSAJES[err?.codigo] ?? err?.detalle ?? err?.message ?? 'No se pudo completar la acción.'
