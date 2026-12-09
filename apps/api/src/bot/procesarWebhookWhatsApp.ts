import type pg from 'pg'
import type { FastifyBaseLogger } from 'fastify'
import { pool, withTenantTx } from '../db.js'
import { sedePorPhoneNumberId, encontrarOCrearConversacion, vincularClienteConversacion, anotarWamidSalida } from '../repositories/conversacionesRepo.js'
import { procesarMensajeEntrante } from './cerebro.js'
import { enviarMensajeMeta } from './meta.js'
import { procesarCapturaWhatsApp } from './procesarCapturaPago.js'
import { extraerReferencia } from '@bakebrothers/domain'
import { leerConfiguracionBot } from '../repositories/configuracionBotRepo.js'
import { atenderMensajeSinBot } from './atencionSinBot.js'
import { avisarMensajeEntrante } from './avisarMensajeEntrante.js'
import { avisarAlEquipo } from '../services/avisos.js'
import { textoVisibleDeMensaje, type MensajeWhatsAppEntrante } from './parsearMensajesWhatsApp.js'
import { extraDeEntrada, guardarMediaEntrante, type MediaGuardada } from '../services/mediaEntrante.js'
import { anotarMensajeParaPersona, MOTIVO_PARA_PERSONA, RESPUESTA_PARA_PERSONA } from './mensajesParaPersona.js'

/** Tipos que el bot no puede leer: pasan a una persona aunque el bot esté encendido. */
const TIPOS_PARA_PERSONA = new Set(['audio', 'document', 'video', 'no_soportado'])

/**
 * Red de seguridad: fuerza `escalada` y deja un motivo real e inspeccionable
 * en `contexto` (no hay columna dedicada para esto en `conversaciones` —
 * `contexto` está documentada como estructura libre para justo este tipo de
 * bookkeeping interno, ver 0009). No pisa una conversación que ya está
 * `escalada`/`atendida_por_operador` — ya hay una persona ahí.
 */
async function forzarEscaladaDeSeguridad(pool: pg.Pool, conversacionId: string, motivo: string): Promise<void> {
  await pool.query(
    `update conversaciones
     set estado = 'escalada',
         contexto = contexto || jsonb_build_object('ultimoError', jsonb_build_object('motivo', $2::text, 'en', now()))
     where id = $1 and estado not in ('escalada', 'atendida_por_operador')`,
    [conversacionId, motivo]
  )
}

/**
 * Procesa UN mensaje de WhatsApp ya marcado como nuevo (ver
 * marcarMensajeComoProcesado) — corre DESPUÉS de que routes/webhook.ts ya le
 * respondió 200 a Meta (fire-and-forget, sin bloquear esa respuesta). Meta
 * nunca se entera si esto falla (ya recibió su 200, no va a reintentar), así
 * que ningún fallo acá puede quedar en silencio: se loggea siempre, y se
 * fuerza `escalada` (con el motivo real guardado en `contexto`) para que
 * quede visible en el dashboard — nunca dejar un mensaje real sin respuesta
 * y sin que nadie se entere. Esto cubre TANTO que el cerebro falle al
 * calcular la respuesta COMO que el envío real por WhatsApp falle después de
 * calcularla bien (ej. el número sin conexión activa en whatsapp_conexiones) — desde el punto de
 * vista del cliente, las dos son "nunca le llegó nada".
 *
 * Dos transacciones separadas a propósito (no una sola) para resolver la
 * conversación vs. para procesar el mensaje: si la segunda (evaluarTurno vía
 * procesarMensajeEntrante) falla y hace rollback, la conversación de la
 * primera tiene que seguir existiendo para poder escalarla — si todo fuera
 * una sola transacción, el rollback también borraría la conversación recién
 * creada y no habría nada que escalar.
 */
export async function procesarMensajeWhatsAppEnBackground(
  logger: FastifyBaseLogger,
  tenantId: string,
  mensaje: MensajeWhatsAppEntrante
): Promise<void> {
  let conversacionId: string
  try {
    conversacionId = await withTenantTx(tenantId, async (client) => {
      const sedeId = await sedePorPhoneNumberId(client, mensaje.phoneNumberId)
      return encontrarOCrearConversacion(client, tenantId, 'whatsapp', mensaje.telefono, sedeId, mensaje.phoneNumberId)
    })
  } catch (err) {
    logger.error(
      { err, mensajeId: mensaje.mensajeId },
      'Fallo resolviendo/creando la conversación para un mensaje de WhatsApp entrante'
    )
    return
  }

  // Etapa 4 (clientes): la conversación queda enlazada al cliente por su teléfono (E.164); si no existe, se crea con el
  // nombre de su perfil de WhatsApp. Va en su propia transacción y NUNCA corta el mensaje: si falla, se anota y la
  // conversación sigue (el enlace se reintenta con el próximo mensaje).
  try {
    await withTenantTx(tenantId, (client) =>
      vincularClienteConversacion(client, tenantId, conversacionId, mensaje.telefono, mensaje.nombrePerfil ?? null)
    )
  } catch (err) {
    logger.warn({ err, conversacionId }, 'No se pudo enlazar la conversación con su cliente (se reintenta con el próximo mensaje)')
  }

  // Un archivo (foto, audio, documento, video, sticker) se descarga YA y se guarda en Storage: la URL de Meta vence en
  // minutos. Nunca lanza; si falla, el mensaje igual se anota con el archivo marcado «no se pudo guardar».
  let media: MediaGuardada | null = null
  if (mensaje.media) media = await guardarMediaEntrante(logger, tenantId, conversacionId, mensaje)
  const extra = extraDeEntrada(mensaje, media)
  const textoVisible = textoVisibleDeMensaje(mensaje)

  // Una reacción (👍 a un mensaje) solo queda anotada: no cambia el estado, no pasa al bot, no avisa.
  if (mensaje.tipo === 'reaction') {
    try {
      await withTenantTx(tenantId, (client) =>
        anotarMensajeParaPersona(client, conversacionId, { ...extra, texto: textoVisible }, { moverAlFrente: false })
      )
    } catch (err) {
      logger.error({ err, mensajeId: mensaje.mensajeId, conversacionId }, 'No se pudo anotar una reacción de WhatsApp')
    }
    return
  }

  // Interruptor del bot (configuracion_bot, lo cambia el admin desde el panel sin redeploy). Apagado: nada de Claude
  // ni de herramientas — el mensaje se anota y la conversación queda esperando a una persona (ver atencionSinBot.ts).
  // Si la lectura de la configuración falla, se trata como apagado: nunca se llama al modelo «por las dudas».
  let config
  try {
    config = await leerConfiguracionBot(pool)
  } catch (err) {
    logger.warn({ err, conversacionId }, 'No se pudo leer configuracion_bot — se atiende como bot apagado')
    config = { botActivo: false, bienvenidaActiva: false, mensajeBienvenida: '' }
  }
  if (!config.botActivo) {
    try {
      const atendido = await atenderMensajeSinBot(logger, tenantId, conversacionId, mensaje, config, { textoVisible, extra })
      // Cada mensaje lo responde una persona: tiene que enterarse (campana + push). Va aparte y nunca lanza.
      if (atendido) {
        await avisarMensajeEntrante(logger, tenantId, conversacionId, {
          tipo: atendido.pasoAEsperando ? 'esperando_persona' : 'mensaje_nuevo',
          texto: mensaje.tipo === 'text' ? mensaje.texto : textoVisible,
          telefono: mensaje.telefono,
        })
      }
    } catch (err) {
      // Esto SÍ es un error real (no se pudo ni anotar el mensaje): se loggea y se deja visible.
      logger.error({ err, mensajeId: mensaje.mensajeId, conversacionId }, 'No se pudo registrar un mensaje de WhatsApp con el bot apagado')
    }
    return
  }

  // Una imagen (la captura de un pago) no pasa por el cerebro conversacional: la lee procesarCapturaPago.ts y
  // deja el pedido como "pago reportado" para que una persona lo confirme. El bot nunca da un pago por confirmado.
  if (mensaje.imagen) {
    const r = await procesarCapturaWhatsApp(logger, tenantId, conversacionId, mensaje, { extra, archivo: media?.archivo ?? null })
    // Si la imagen quedó para una persona (no es un comprobante, o la conversación ya la tiene alguien), se avisa.
    if (r && (r.estadoDespues === 'escalada' || r.estadoDespues === 'atendida_por_operador')) {
      const recienDerivada = r.estadoAntes !== 'escalada' && r.estadoAntes !== 'atendida_por_operador'
      await avisarMensajeEntrante(logger, tenantId, conversacionId, {
        tipo: recienDerivada ? 'esperando_persona' : 'mensaje_nuevo',
        texto: textoVisible,
        telefono: mensaje.telefono,
        motivo: recienDerivada ? 'El cliente mandó una imagen' : null,
      })
    }
    return
  }

  // Audio, documento, video y tipos no soportados: el bot no los puede leer → pasan a una persona (con aviso), y si
  // el bot llevaba la conversación el cliente recibe un aviso fijo. Un sticker solo se anota (no pide nada); si ya lo
  // atiende una persona, se le avisa igual.
  if (TIPOS_PARA_PERSONA.has(mensaje.tipo) || mensaje.tipo === 'sticker') {
    const paraPersona = mensaje.tipo !== 'sticker'
    try {
      const r = await withTenantTx(tenantId, (client) =>
        anotarMensajeParaPersona(client, conversacionId, { ...extra, texto: textoVisible }, {
          escalarMotivo: paraPersona ? MOTIVO_PARA_PERSONA[mensaje.tipo] : null,
          respuesta: paraPersona ? RESPUESTA_PARA_PERSONA[mensaje.tipo] : null,
        })
      )
      if (!r) return
      if (r.respuesta) {
        const respuestaFija = r.respuesta
        await enviarMensajeMeta('whatsapp', mensaje.phoneNumberId, mensaje.telefono, respuestaFija)
          .then(({ wamid }) => anotarWamidSalida(pool, conversacionId, respuestaFija, wamid))
          .catch((err) => {
            logger.warn({ err, conversacionId }, 'No se pudo enviar el aviso fijo al cliente (la conversación igual quedó para una persona)')
          })
      }
      const conPersona = r.estadoDespues === 'escalada' || r.estadoDespues === 'atendida_por_operador'
      if (conPersona) {
        await avisarMensajeEntrante(logger, tenantId, conversacionId, {
          tipo: r.pasoAEsperando ? 'esperando_persona' : 'mensaje_nuevo',
          texto: textoVisible,
          telefono: mensaje.telefono,
          motivo: r.pasoAEsperando ? MOTIVO_PARA_PERSONA[mensaje.tipo] : null,
        })
      }
    } catch (err) {
      logger.error({ err, mensajeId: mensaje.mensajeId, conversacionId }, 'No se pudo anotar un mensaje multimedia de WhatsApp — forzando escalada')
      await forzarEscaladaDeSeguridad(pool, conversacionId, `No se pudo anotar un ${mensaje.tipo}: ${err instanceof Error ? err.message : String(err)}`).catch(() => {})
      await avisarMensajeEntrante(logger, tenantId, conversacionId, { tipo: 'esperando_persona', texto: textoVisible, telefono: mensaje.telefono, motivo: 'No se pudo anotar el mensaje' })
    }
    return
  }

  // Atribución de campañas: la landing agrega "(ref: tt-halloween)" al mensaje
  // prellenado de WhatsApp. Se saca del texto (el modelo nunca la ve ni queda en
  // el historial) y se guarda en la conversación; el pedido que cree el bot la
  // lleva en orders.campana. La referencia MÁS RECIENTE gana: si la misma persona
  // vuelve por otra campaña, sus pedidos nuevos se atribuyen a esa.
  const { texto, referencia } = extraerReferencia(mensaje.texto)
  if (referencia) {
    await pool
      .query(
        `update conversaciones set contexto = contexto || jsonb_build_object('campana', $2::text) where id = $1`,
        [conversacionId, referencia]
      )
      .catch((err) => {
        // Perder la atribución no justifica dejar sin respuesta al cliente.
        logger.error({ err, conversacionId }, 'No se pudo guardar la referencia de campaña de la conversación')
      })
  }

  try {
    const resultado = await withTenantTx(tenantId, (client) =>
      procesarMensajeEntrante(client, tenantId, conversacionId, texto, extra)
    )
    // null = la conversación ya estaba escalada/atendida por un operador —
    // procesarMensajeEntrante no generó ninguna respuesta del bot que mandar.
    if (resultado) {
      const { wamid } = await enviarMensajeMeta('whatsapp', mensaje.phoneNumberId, mensaje.telefono, resultado.textoRespuesta)
      await anotarWamidSalida(pool, conversacionId, resultado.textoRespuesta, wamid).catch((err) =>
        logger.warn({ err, conversacionId }, 'No se pudo anotar el wamid de la respuesta del bot (sin estados de entrega para ese mensaje)')
      )
    }
    // Todo pedido que el bot registra se avisa al equipo (campana + push, a quien tiene el «aviso de órdenes» y del local
    // del pedido). Uno PARA HOY ya viene validado (stock, horario del local, no solo por encargo) y el local tiene que
    // prepararlo ya: se distingue en el título.
    for (const p of resultado?.pedidosCreados ?? []) {
      await avisarAlEquipo(logger, {
        tipo: 'pedido_nuevo',
        titulo: p.paraHoy ? `Pedido para hoy ${p.numero}` : `Pedido nuevo ${p.numero}`,
        cuerpo: p.resumen ?? (p.paraHoy ? 'Pedido nuevo para hoy' : 'Pedido nuevo'),
        conversacionId,
        sedeId: p.sedeId ?? null,
      })
    }
    // Con el bot encendido el equipo solo se entera de lo que le toca: el bot derivó la conversación (esperando
    // persona) o el cliente escribió en una que ya está esperando / la tiene alguien (el bot no responde).
    if (!resultado || resultado.nuevoEstado === 'escalada') {
      await avisarMensajeEntrante(logger, tenantId, conversacionId, {
        tipo: resultado ? 'esperando_persona' : 'mensaje_nuevo',
        texto,
        telefono: mensaje.telefono,
        motivo: resultado?.motivoEscalacion ?? null,
      })
    }
  } catch (err) {
    logger.error(
      { err, mensajeId: mensaje.mensajeId, conversacionId },
      'Error interno procesando/enviando un mensaje de WhatsApp — forzando escalada como red de seguridad'
    )
    await forzarEscaladaDeSeguridad(
      pool,
      conversacionId,
      `Error interno al procesar: ${err instanceof Error ? err.message : String(err)}`
    ).catch((errEscalada) => {
      logger.error({ err: errEscalada, conversacionId }, 'Además falló forzar la escalada de seguridad')
    })
    // El cliente se quedó sin respuesta: que una persona se entere.
    await avisarMensajeEntrante(logger, tenantId, conversacionId, {
      tipo: 'esperando_persona',
      texto,
      telefono: mensaje.telefono,
      motivo: 'El bot no pudo responder',
    })
  }
}
