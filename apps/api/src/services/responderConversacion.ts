import type pg from 'pg'
import { estadoVentana24h, puedeTransicionarConversacion, type EstadoConversacion } from '@bakebrothers/domain'
import { veTodosLosLocalesEn, type OperadorAutenticado } from '../auth/verificarJwtOperador.js'
import {
  conversacionPorId,
  phoneNumberIdPorSede,
  agregarMensajeOperador,
  nombreVisibleDelOperador,
} from '../repositories/conversacionesRepo.js'
import { enviarMensajeMeta } from '../bot/meta.js'

export type ResultadoResponderConversacion =
  | { ok: true }
  | { ok: false; error: string; detalle?: unknown }

type Conversacion = NonNullable<Awaited<ReturnType<typeof conversacionPorId>>>

/**
 * Lo que se revisa antes de mandar cualquier cosa por WhatsApp desde el panel (texto o archivo): que la conversación
 * exista, que esta persona pueda atenderla (su local), que la ventana de 24 h esté abierta y desde qué número sale.
 */
export async function prepararEnvioConversacion(
  client: pg.PoolClient,
  tenantId: string,
  operador: OperadorAutenticado,
  conversacionId: string
): Promise<{ ok: true; conversacion: Conversacion; phoneNumberId: string } | { ok: false; error: string; detalle?: unknown }> {
  const conversacion = await conversacionPorId(client, tenantId, conversacionId)
  if (!conversacion) {
    return { ok: false, error: 'CONVERSACION_NO_ENCONTRADA' }
  }

  // Una conversación SIN sede es del número del bot (la sede de cada pedido sale de lo que responde el
  // cliente): cualquier persona del personal puede atenderla, igual que la ve en su bandeja (RLS, 0030).
  // Una con sede solo la atiende un admin o el operador de esa sede.
  if (!veTodosLosLocalesEn(operador, 'conversaciones') && conversacion.sedeId !== null && conversacion.sedeId !== operador.sedeId) {
    return { ok: false, error: 'SIN_ACCESO_A_LA_CONVERSACION' }
  }

  // Ventana de 24 horas de WhatsApp: pasado ese tiempo desde el último mensaje del cliente, Meta rechaza el texto
  // libre — solo se pueden enviar plantillas aprobadas. Se corta aquí, antes de intentar enviar, con un motivo claro.
  if (conversacion.canal === 'whatsapp') {
    const ventana = estadoVentana24h(conversacion.historial)
    if (!ventana.abierta) {
      return {
        ok: false,
        error: 'VENTANA_24H_CERRADA',
        detalle: 'Pasaron más de 24 horas desde el último mensaje del cliente: WhatsApp solo permite enviar plantillas aprobadas.',
      }
    }
  }

  // Se responde desde el número por el que escribió el cliente; solo si la conversación no lo trae
  // (conversaciones antiguas) se cae al número de la sede.
  let phoneNumberId = conversacion.whatsappPhoneNumberId
  if (!phoneNumberId) {
    if (!conversacion.sedeId) {
      return { ok: false, error: 'CONVERSACION_SIN_SEDE_ASIGNADA' }
    }
    phoneNumberId = await phoneNumberIdPorSede(client, conversacion.sedeId)
    if (!phoneNumberId) {
      return { ok: false, error: 'SEDE_SIN_WHATSAPP_CONFIGURADO' }
    }
  }

  return { ok: true, conversacion, phoneNumberId }
}

/**
 * Bandeja de Conversaciones del dashboard: un operador responde de verdad
 * por WhatsApp. Reusa enviarMensajeMeta — la misma función real que ya usa
 * el bot (bot/procesarWebhookWhatsApp.ts), no una segunda implementación.
 *
 * Orden estricto a propósito: primero se manda el mensaje real, y SOLO si
 * el envío tiene éxito se actualiza historial/estado — un "listo" falso acá
 * dejaría al operador pensando que el cliente recibió algo que nunca le
 * llegó. Si el envío falla, se devuelve el motivo real (nunca en silencio,
 * mismo criterio que ya aplica procesarMensajeWhatsAppEnBackground del lado
 * del bot) para que el operador lo vea en pantalla y decida qué hacer.
 *
 * Nunca confía en sede_id que mande el cliente: la sede sale de la propia
 * fila de la conversación en la base, y el acceso de un operador (no admin)
 * se verifica contra su propia sede — mismo criterio que crearPedidoDashboard.
 */
export async function responderConversacion(
  client: pg.PoolClient,
  tenantId: string,
  operador: OperadorAutenticado,
  conversacionId: string,
  texto: string
): Promise<ResultadoResponderConversacion> {
  const prep = await prepararEnvioConversacion(client, tenantId, operador, conversacionId)
  if (!prep.ok) return prep
  const { conversacion, phoneNumberId } = prep

  let wamid: string | null
  try {
    ;({ wamid } = await enviarMensajeMeta(conversacion.canal, phoneNumberId, conversacion.externalId, texto))
  } catch (err) {
    return { ok: false, error: 'ENVIO_FALLIDO', detalle: err instanceof Error ? err.message : String(err) }
  }

  const estadoActual = conversacion.estado as EstadoConversacion
  const nuevoEstado: EstadoConversacion =
    estadoActual === 'escalada' && puedeTransicionarConversacion('escalada', 'atendida_por_operador')
      ? 'atendida_por_operador'
      : estadoActual

  const autor = await nombreVisibleDelOperador(client, operador.id)
  await agregarMensajeOperador(client, conversacionId, texto, nuevoEstado, {
    autor,
    autorId: operador.id,
    // Responder una conversación sin local es tomarla: queda en el local de quien contesta (un admin no tiene local).
    sedeAAsignar: conversacion.sedeId ? null : operador.sedeId,
    atendidaPor: nuevoEstado === 'atendida_por_operador' ? autor : null,
    wamid,
  })

  return { ok: true }
}
