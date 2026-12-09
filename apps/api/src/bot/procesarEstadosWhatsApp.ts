import type { FastifyBaseLogger } from 'fastify'
import { pool, withTenantTx } from '../db.js'
import { avisarFalloDeEntrega } from '../services/avisos.js'
import { aplicarEstadoEntrega } from '../repositories/conversacionesRepo.js'
import type { EstadoWhatsAppEntrante } from './parsearMensajesWhatsApp.js'

/** Esperas antes de reintentar un estado cuyo mensaje todavía no está anotado (el envío y su escritura van en serie). */
export const ESPERAS_REINTENTO_ESTADO_MS = [3_000, 10_000, 30_000]

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Anota en el historial los estados de entrega que mandó Meta (enviado, entregado, leído, fallido). Corre en
 * segundo plano (el webhook ya respondió 200). Meta puede mandar el «enviado» antes de que terminemos de anotar el
 * mensaje: si todavía no aparece, se reintenta unas veces y después se descarta con un aviso en el log (un mensaje
 * viejo, de antes de guardar wamids, nunca va a aparecer). Un fallo queda siempre en el log como `warn` y, la
 * primera vez, se avisa por push a quien envió el mensaje (`avisarFalloDeEntrega`).
 */
export async function procesarEstadosWhatsApp(
  logger: FastifyBaseLogger,
  tenantId: string,
  estados: EstadoWhatsAppEntrante[],
  esperas: number[] = ESPERAS_REINTENTO_ESTADO_MS
): Promise<void> {
  for (const e of estados) {
    if (e.estado === 'fallido') {
      logger.warn({ wamid: e.wamid, error: e.error }, 'Meta informa que un mensaje NO se entregó')
    }
    for (let intento = 0; ; intento++) {
      let r: Awaited<ReturnType<typeof aplicarEstadoEntrega>>
      try {
        r = await withTenantTx(tenantId, (client) =>
          aplicarEstadoEntrega(client, {
            phoneNumberId: e.phoneNumberId,
            wamid: e.wamid,
            destinatario: e.destinatario,
            entrega: { estado: e.estado, en: e.en, ...(e.error ? { error: e.error } : {}) },
          })
        )
      } catch (err) {
        logger.error({ err, wamid: e.wamid }, 'No se pudo anotar un estado de entrega de WhatsApp')
        break
      }
      if (r.falloNuevo) await avisarFalloDeEntrega(pool, logger, r.falloNuevo)
      if (r.resultado !== 'no_encontrado') break
      if (intento >= esperas.length) {
        logger.info({ wamid: e.wamid, estado: e.estado }, 'Estado de entrega de un mensaje que no está en ninguna conversación — se ignora')
        break
      }
      await esperar(esperas[intento])
    }
  }
}
