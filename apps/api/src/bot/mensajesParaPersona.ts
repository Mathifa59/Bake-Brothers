import type pg from 'pg'

/**
 * Mensajes que el bot NO puede leer (con el bot encendido): audio, documento, video y los tipos no soportados. No
 * pasan por el modelo. Se anotan en la conversación y pasan a una persona; si la conversación la llevaba el bot, el
 * cliente recibe un aviso fijo (sin IA) de que alguien le responde.
 *
 * También anota stickers y reacciones, que no se derivan (no piden nada) pero sí quedan en el historial.
 */

export type EstadoConv = 'activa' | 'escalada' | 'atendida_por_operador' | 'cerrada'

export const RESPUESTA_PARA_PERSONA: Record<string, string> = {
  audio: 'Recibimos tu audio 🙌 Una persona del equipo lo escucha y te responde en un momento.',
  document: 'Recibimos tu archivo 🙌 Una persona del equipo lo revisa y te responde en un momento.',
  video: 'Recibimos tu video 🙌 Una persona del equipo lo revisa y te responde en un momento.',
  no_soportado: 'Recibimos tu mensaje 🙌 Una persona del equipo lo revisa y te responde en un momento.',
}

export const MOTIVO_PARA_PERSONA: Record<string, string> = {
  audio: 'El cliente mandó un audio: el bot no puede escucharlo.',
  document: 'El cliente mandó un documento: el bot no puede leerlo.',
  video: 'El cliente mandó un video: el bot no puede verlo.',
  no_soportado: 'El cliente mandó un tipo de mensaje que el bot no puede leer.',
}

export interface ResultadoParaPersona {
  estadoAntes: EstadoConv
  estadoDespues: EstadoConv
  /** true si la conversación pasó a «esperando persona» con este mensaje. */
  pasoAEsperando: boolean
  /** Texto fijo que hay que mandarle al cliente (ya anotado en el historial), o null. */
  respuesta: string | null
}

/**
 * Anota la entrada del cliente (y, si corresponde, la respuesta fija del bot) dentro de la transacción del caller.
 * - `escalar`: la conversación pasa a `escalada` si estaba con el bot (activa o cerrada); si ya la tiene una persona,
 *   no cambia de estado.
 * - `respuesta`: solo se anota/manda si la conversación la llevaba el bot (activa o cerrada).
 * - `moverAlFrente`: false para una reacción (no reordena la bandeja).
 */
export async function anotarMensajeParaPersona(
  client: pg.PoolClient,
  conversacionId: string,
  entradaCliente: Record<string, unknown>,
  opciones: { escalarMotivo?: string | null; respuesta?: string | null; moverAlFrente?: boolean } = {}
): Promise<ResultadoParaPersona | null> {
  const { rows } = await client.query(`select estado from conversaciones where id = $1 for update`, [conversacionId])
  if (!rows[0]) return null
  const estadoAntes = rows[0].estado as EstadoConv
  const conBot = estadoAntes === 'activa' || estadoAntes === 'cerrada'
  const escalar = Boolean(opciones.escalarMotivo) && conBot
  const respuesta = conBot && opciones.respuesta ? opciones.respuesta : null

  // cerrada → activa → escalada: son las transiciones que permite la máquina de estados (y el trigger de la base).
  if (escalar && estadoAntes === 'cerrada') {
    await client.query(`update conversaciones set estado = 'activa' where id = $1`, [conversacionId])
  }

  const ahora = new Date().toISOString()
  const entradas: Record<string, unknown>[] = [{ ...entradaCliente, rol: 'cliente', en: ahora }]
  if (respuesta) entradas.push({ rol: 'bot', texto: respuesta, en: ahora, automatico: true })

  const { rows: despues } = await client.query(
    `update conversaciones
        set historial = historial || $2::jsonb,
            ultimo_mensaje_en = case when $4::boolean then now() else ultimo_mensaje_en end,
            estado = case when $3::text is not null then 'escalada' else estado end,
            contexto = case when $3::text is not null
                            then contexto || jsonb_build_object('ultimaEscalacion', jsonb_build_object('motivo', $3::text, 'en', now()))
                            else contexto end
      where id = $1
      returning estado`,
    [conversacionId, JSON.stringify(entradas), escalar ? opciones.escalarMotivo : null, opciones.moverAlFrente !== false]
  )
  return {
    estadoAntes,
    estadoDespues: despues[0].estado as EstadoConv,
    pasoAEsperando: escalar,
    respuesta,
  }
}
