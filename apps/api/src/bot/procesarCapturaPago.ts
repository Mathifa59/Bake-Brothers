import type pg from 'pg'
import type { FastifyBaseLogger } from 'fastify'
import { pool, withTenantTx } from '../db.js'
import { anotarWamidSalida } from '../repositories/conversacionesRepo.js'
import { comoImagenLegible, descargarMediaWhatsApp, enviarMensajeMeta, type MediaDescargada } from './meta.js'
import { leerComprobanteDePago } from './capturaPago.js'
import { registrarPagoReportado } from '../services/pagoReportado.js'
import { avisarAlEquipo } from '../services/avisos.js'
import type { MensajeWhatsAppEntrante } from './parsearMensajesWhatsApp.js'

/**
 * Procesa UNA imagen que mandó el cliente (típicamente la captura de su pago). Corre en segundo plano, igual
 * que los mensajes de texto (ver procesarWebhookWhatsApp.ts): Meta ya recibió su 200.
 *
 * Es un camino APARTE del cerebro conversacional, a propósito:
 *  - La captura llega muchas veces cuando la conversación ya está en manos de una persona (todo delivery y todo
 *    pedido sin datos de pago configurados se escalan), y el cerebro no se llama en una conversación escalada.
 *    La lectura de la imagen igual tiene que correr para que la trabajadora vea el pago reportado.
 *  - El bot solo LEE: deja el pedido como "pago reportado" y NUNCA lo marca pagado (ver 0036).
 *
 * Respuesta al cliente: solo si la conversación sigue activa (la maneja el bot). Si ya la tiene una persona, el
 * bot no habla — el pago reportado y una nota en el historial son lo que ve el equipo.
 */

const RESPUESTA_CAPTURA_RECIBIDA =
  '¡Gracias! Recibimos tu captura 🙌 El equipo confirma tu pago y te avisamos por aquí en cuanto esté listo.'
const RESPUESTA_IMAGEN_A_UNA_PERSONA =
  'Gracias por la imagen 🙌 La va a revisar una persona del equipo y te escribe en un momento.'

type EstadoConv = 'activa' | 'escalada' | 'atendida_por_operador' | 'cerrada'
type Entrada = { rol: 'cliente' | 'bot'; texto: string; [extra: string]: unknown }

async function anotarEnHistorial(
  client: pg.PoolClient,
  conversacionId: string,
  entradas: Entrada[],
  escalarPorMotivo?: string
): Promise<EstadoConv> {
  const ahora = new Date().toISOString()
  const json = JSON.stringify(entradas.map((e) => ({ ...e, en: ahora })))
  const { rows } = await client.query(
    `update conversaciones
        set historial = historial || $2::jsonb,
            ultimo_mensaje_en = now(),
            estado = case when $3::text is not null and estado = 'activa' then 'escalada' else estado end,
            contexto = case when $3::text is not null and estado = 'activa'
                            then contexto || jsonb_build_object('ultimaEscalacion', jsonb_build_object('motivo', $3::text, 'en', now()))
                            else contexto end
      where id = $1
      returning estado`,
    [conversacionId, json, escalarPorMotivo ?? null]
  )
  return (rows[0]?.estado ?? 'activa') as EstadoConv
}

/** Estado actual de la conversación (para saber si el bot puede responder). */
async function estadoDe(client: pg.PoolClient, conversacionId: string): Promise<EstadoConv> {
  const { rows } = await client.query(`select estado from conversaciones where id = $1`, [conversacionId])
  return (rows[0]?.estado ?? 'activa') as EstadoConv
}

export async function procesarCapturaWhatsApp(
  logger: FastifyBaseLogger,
  tenantId: string,
  conversacionId: string,
  mensaje: MensajeWhatsAppEntrante,
  /**
   * `extra`: datos de la entrada del cliente (la foto ya guardada en Storage, el wamid) para que el equipo la vea.
   * `archivo`: los bytes ya descargados al guardarla, para no volver a bajarla de Meta.
   */
  opciones: { extra?: Record<string, unknown>; archivo?: MediaDescargada | null } = {}
): Promise<{ estadoAntes: EstadoConv | null; estadoDespues: EstadoConv } | null> {
  if (!mensaje.imagen) return null
  let estadoAntes: EstadoConv | null = null
  let estadoDespues: EstadoConv = 'activa'
  const pieDeFoto = mensaje.texto.trim()
  const conPie = (t: string) => (pieDeFoto ? `${t} · Mensaje: "${pieDeFoto}"` : t)
  const cliente = (texto: string): Entrada => ({ ...(opciones.extra ?? {}), rol: 'cliente', texto })

  try {
    const media = opciones.archivo ? comoImagenLegible(opciones.archivo) : await descargarMediaWhatsApp(mensaje.phoneNumberId, mensaje.imagen.mediaId)
    const extraccion = await leerComprobanteDePago(media)

    const { respuesta, avisoPago } = await withTenantTx(tenantId, async (client) => {
      // 1) No es un comprobante (una foto de referencia de una torta, un meme…): lo ve una persona.
      if (!extraccion.esComprobante) {
        const antes = await estadoDe(client, conversacionId)
        estadoAntes = antes
        const entradas: Entrada[] = [
          cliente(conPie('[Imagen recibida — no parece un comprobante de pago]')),
        ]
        if (antes === 'activa') entradas.push({ rol: 'bot', texto: RESPUESTA_IMAGEN_A_UNA_PERSONA })
        estadoDespues = await anotarEnHistorial(client, conversacionId, entradas, 'El cliente mandó una imagen que no es un comprobante de pago (¿referencia de diseño?).')
        return { respuesta: antes === 'activa' ? RESPUESTA_IMAGEN_A_UNA_PERSONA : null, avisoPago: null }
      }

      // 2) Es un comprobante: se deja como pago reportado en su pedido pendiente.
      const antes = await estadoDe(client, conversacionId)
        estadoAntes = antes
      const resultado = await registrarPagoReportado(client, { conversacionId, extraccion, mediaId: mensaje.imagen!.mediaId })
      const datos = [
        extraccion.monto !== null ? `S/ ${extraccion.monto.toFixed(2)}` : 'monto no leído',
        extraccion.fecha ?? 'fecha no leída',
        extraccion.numeroOperacion ? `Op. ${extraccion.numeroOperacion}` : 'sin n.° de operación',
      ].join(' · ')

      if (!resultado.ok) {
        // Un comprobante, pero no hay un pedido pendiente de pago en esta conversación: lo ve una persona.
        const entradas: Entrada[] = [
          cliente(conPie(`[Captura de pago: ${datos}] — no hay un pedido pendiente de pago en esta conversación`)),
        ]
        if (antes === 'activa') entradas.push({ rol: 'bot', texto: RESPUESTA_CAPTURA_RECIBIDA })
        estadoDespues = await anotarEnHistorial(client, conversacionId, entradas, 'Llegó una captura de pago pero no hay un pedido pendiente de pago en la conversación.')
        return { respuesta: antes === 'activa' ? RESPUESTA_CAPTURA_RECIBIDA : null, avisoPago: null }
      }

      const revision = resultado.evaluacion.requiereRevision ? ` · REVISAR: ${resultado.evaluacion.motivos.join(' ')}` : ''
      const entradas: Entrada[] = [
        cliente(conPie(`[Captura de pago: ${datos}] — pedido ${resultado.numeroPedido}${revision}`)),
      ]
      if (antes === 'activa') entradas.push({ rol: 'bot', texto: RESPUESTA_CAPTURA_RECIBIDA })
      estadoDespues = await anotarEnHistorial(client, conversacionId, entradas)
      const sede = await client.query(`select sede_id from orders where numero = $1`, [resultado.numeroPedido])
      return {
        respuesta: antes === 'activa' ? RESPUESTA_CAPTURA_RECIBIDA : null,
        avisoPago: {
          numero: resultado.numeroPedido,
          sedeId: (sede.rows[0]?.sede_id as string | null | undefined) ?? null,
          resumen: `${datos}${resultado.evaluacion.requiereRevision ? ' · REVISAR' : ''}`,
        },
      }
    })

    // Una persona tiene que confirmar este pago: se avisa a quien tiene activo el «aviso de pagos» (campana y push).
    if (avisoPago) {
      await avisarAlEquipo(logger, {
        tipo: 'pago_reportado',
        titulo: `Pago por confirmar · ${avisoPago.numero}`,
        cuerpo: avisoPago.resumen,
        conversacionId,
        sedeId: avisoPago.sedeId,
        url: '/#/pedidos',
      })
    }

    if (respuesta) {
      const { wamid } = await enviarMensajeMeta('whatsapp', mensaje.phoneNumberId, mensaje.telefono, respuesta)
      await anotarWamidSalida(pool, conversacionId, respuesta, wamid).catch(() => {})
    }
    return { estadoAntes, estadoDespues }
  } catch (err) {
    // Ningún fallo puede quedar en silencio (Meta ya recibió su 200 y no va a reintentar): se loggea y la
    // conversación pasa a una persona con el motivo real, para que el cliente no se quede sin respuesta.
    logger.error({ err, mensajeId: mensaje.mensajeId, conversacionId }, 'Error procesando una imagen de WhatsApp — escalando como red de seguridad')
    await pool
      .query(
        `update conversaciones
            set historial = historial || $2::jsonb,
                ultimo_mensaje_en = now(),
                estado = case when estado = 'activa' then 'escalada' else estado end,
                contexto = contexto || jsonb_build_object('ultimoError', jsonb_build_object('motivo', $3::text, 'en', now()))
          where id = $1`,
        [
          conversacionId,
          JSON.stringify([{ ...(opciones.extra ?? {}), rol: 'cliente', texto: conPie('[Imagen recibida — no se pudo leer automáticamente]'), en: new Date().toISOString() }]),
          `No se pudo leer la imagen: ${err instanceof Error ? err.message : String(err)}`,
        ]
      )
      .catch((errEscalada) => logger.error({ err: errEscalada, conversacionId }, 'Además falló escalar la conversación de la imagen'))
    return { estadoAntes, estadoDespues: 'escalada' }
  }
}
