import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { contextoTx, withTenantTx } from '../db.js'
import { exigirAdmin, exigirPerfil, verificarJwtOperador } from '../auth/verificarJwtOperador.js'
import { responderConversacion } from '../services/responderConversacion.js'
import { enviarPlantillaConversacion, plantillasDeConversacion } from '../services/plantillasConversacion.js'
import { urlDeMediaDeConversacion } from '../services/mediaConversacion.js'
import { enviarAdjuntoConversacion, MAX_CARACTERES_PIE } from '../services/adjuntoConversacion.js'
import { MAX_BYTES_ARCHIVO, MIMES_ENVIO_PERMITIDOS } from '../bot/meta.js'
import { asignarSedeDeConversacion, gestionarConversacion, type AccionConversacion } from '../services/gestionarConversacion.js'

const ERROR_A_CODIGO_HTTP: Record<string, number> = {
  CONVERSACION_NO_ENCONTRADA: 404,
  SIN_ACCESO_A_LA_CONVERSACION: 403,
  CONVERSACION_SIN_SEDE_ASIGNADA: 422,
  SEDE_SIN_WHATSAPP_CONFIGURADO: 422,
  SEDE_NO_VALIDA: 422,
  // Pasaron más de 24 h desde el último mensaje del cliente: solo plantillas aprobadas.
  VENTANA_24H_CERRADA: 409,
  TRANSICION_NO_VALIDA: 409,
  // El envío falló contra la Cloud API real de Meta (o falta el token
  // todavía) — es un fallo de un servicio externo, no un error del cliente.
  ENVIO_FALLIDO: 502,
  // No se pudo leer la lista de plantillas de Meta (servicio externo).
  PLANTILLAS_NO_DISPONIBLES: 502,
  PLANTILLAS_SOLO_WHATSAPP: 422,
  PLANTILLA_NO_APROBADA: 422,
  PLANTILLA_NO_SOPORTADA: 422,
  FALTAN_VARIABLES: 422,
  // Hay que tomar la conversación antes de escribirle.
  CONVERSACION_NO_TOMADA: 409,
  ARCHIVO_NO_ENCONTRADO: 404,
  // El archivo llegó pero no se guardó (muy grande o falló la descarga).
  ARCHIVO_NO_GUARDADO: 410,
  ARCHIVO_VENCIDO: 410,
  STORAGE_NO_CONFIGURADO: 503,
  STORAGE_NO_DISPONIBLE: 502,
  // Enviar un archivo: tipo, tamaño o contenido no válidos.
  TIPO_NO_PERMITIDO: 415,
  ARCHIVO_VACIO: 400,
  ARCHIVO_MUY_GRANDE: 413,
  ARCHIVO_NO_COINCIDE: 415,
  PIE_MUY_LARGO: 400,
}

const responderConversacionSchema = z.object({
  texto: z.string().trim().min(1),
})

const plantillaSchema = z.object({
  nombre: z.string().trim().min(1).max(512),
  idioma: z.string().trim().min(2).max(16),
  valores: z.record(z.string(), z.string().max(2000)).default({}),
})

const idSchema = z.object({ id: z.string().uuid() })

/** Rutas del puente apps/admin → apps/api para la bandeja de Conversaciones. Exigen JWT real — ver auth/verificarJwtOperador.ts. */
export function dashboardConversacionesRoutes(app: FastifyInstance) {
  // Venta digital y Administración (y el empleado transitorio de las cuentas anteriores, en su local).
  const atiendeConversaciones = [verificarJwtOperador, exigirPerfil('venta_digital', 'empleado_temporal')]

  app.post(
    '/api/dashboard/conversaciones/:id/responder',
    { preHandler: atiendeConversaciones },
    async (req, reply) => {
      const { id } = idSchema.parse(req.params)
      const { texto } = responderConversacionSchema.parse(req.body)
      const operador = req.operador!

      const resultado = await withTenantTx(contextoTx(req), (client) =>
        responderConversacion(client, req.tenantId, operador, id, texto)
      )

      if (!resultado.ok) {
        const codigo = ERROR_A_CODIGO_HTTP[resultado.error] ?? 502
        return reply.code(codigo).send(resultado)
      }
      return reply.code(200).send(resultado)
    }
  )

  // Archivo que mandó el cliente (foto, audio, documento, video, sticker): URL firmada de corta duración. El bucket es
  // privado; el panel nunca lo lee directo. `?descargar=1` hace que el navegador lo baje con su nombre.
  app.get('/api/dashboard/conversaciones/:id/media/:mediaId', { preHandler: atiendeConversaciones }, async (req, reply) => {
    const { id, mediaId } = z.object({ id: z.string().uuid(), mediaId: z.string().uuid() }).parse(req.params)
    const { descargar } = z.object({ descargar: z.enum(['0', '1']).optional() }).parse(req.query ?? {})
    const operador = req.operador!
    const resultado = await withTenantTx(contextoTx(req), (client) =>
      urlDeMediaDeConversacion(client, req.tenantId, operador, id, mediaId, descargar === '1')
    )
    if (!resultado.ok) return reply.code(ERROR_A_CODIGO_HTTP[resultado.error] ?? 502).send(resultado)
    return reply.code(200).header('Cache-Control', 'no-store').send(resultado)
  })

  // Enviar una foto (JPG/PNG) o un PDF al cliente. El cuerpo es el archivo tal cual (Content-Type = su tipo); el
  // nombre y el pie van en la query. Encapsulado aparte para que el límite de 25 MB solo aplique a esta ruta.
  app.register(async (instancia) => {
    instancia.addContentTypeParser(
      [...MIMES_ENVIO_PERMITIDOS],
      { parseAs: 'buffer', bodyLimit: MAX_BYTES_ARCHIVO + 1024 },
      (_req, cuerpo, done) => done(null, cuerpo)
    )
    instancia.post('/api/dashboard/conversaciones/:id/adjunto', { preHandler: atiendeConversaciones, bodyLimit: MAX_BYTES_ARCHIVO + 1024 }, async (req, reply) => {
      const { id } = idSchema.parse(req.params)
      const { nombre, pie } = z
        .object({ nombre: z.string().max(300).default(''), pie: z.string().max(MAX_CARACTERES_PIE * 2).optional() })
        .parse(req.query ?? {})
      if (!Buffer.isBuffer(req.body)) {
        return reply.code(415).send({ ok: false, error: 'TIPO_NO_PERMITIDO', detalle: 'Solo se pueden enviar fotos (JPG o PNG) y PDF.' })
      }
      const operador = req.operador!
      const resultado = await withTenantTx(contextoTx(req), (client) =>
        enviarAdjuntoConversacion(client, req.tenantId, operador, id, {
          bytes: req.body as Buffer,
          mimeType: String(req.headers['content-type'] ?? ''),
          nombreArchivo: nombre,
          ...(pie ? { pie } : {}),
        })
      )
      if (!resultado.ok) return reply.code(ERROR_A_CODIGO_HTTP[resultado.error] ?? 502).send(resultado)
      return reply.code(200).send(resultado)
    })
  })

  // Plantillas aprobadas de Meta: se leen de Meta (no se escriben a mano) y sirven para escribirle a un cliente cuya
  // ventana de 24 horas ya cerró. El envío valida contra la lista real de Meta.
  app.get('/api/dashboard/conversaciones/:id/plantillas', { preHandler: atiendeConversaciones }, async (req, reply) => {
    const { id } = idSchema.parse(req.params)
    const operador = req.operador!
    const resultado = await withTenantTx(contextoTx(req), (client) => plantillasDeConversacion(client, req.tenantId, operador, id))
    if (!resultado.ok) return reply.code(ERROR_A_CODIGO_HTTP[resultado.error] ?? 502).send(resultado)
    return reply.code(200).send(resultado)
  })

  app.post('/api/dashboard/conversaciones/:id/plantilla', { preHandler: atiendeConversaciones }, async (req, reply) => {
    const { id } = idSchema.parse(req.params)
    const entrada = plantillaSchema.parse(req.body)
    const operador = req.operador!
    const resultado = await withTenantTx(contextoTx(req), (client) => enviarPlantillaConversacion(client, req.tenantId, operador, id, entrada))
    if (!resultado.ok) return reply.code(ERROR_A_CODIGO_HTTP[resultado.error] ?? 502).send(resultado)
    return reply.code(200).send(resultado)
  })

  // Tomar / devolver al bot / cerrar. Solo cambian el estado de la conversación (y, al tomar una sin local, le
  // ponen el local de quien la toma); no mandan ningún mensaje.
  for (const accion of ['tomar', 'devolver', 'cerrar'] as AccionConversacion[]) {
    app.post(`/api/dashboard/conversaciones/:id/${accion}`, { preHandler: atiendeConversaciones }, async (req, reply) => {
      const { id } = idSchema.parse(req.params)
      const { sedeId } = z.object({ sedeId: z.string().uuid().nullish() }).parse(req.body ?? {})
      const operador = req.operador!

      const resultado = await withTenantTx(contextoTx(req), (client) =>
        gestionarConversacion(client, req.tenantId, operador, id, accion, { sedeId })
      )
      if (!resultado.ok) return reply.code(ERROR_A_CODIGO_HTTP[resultado.error] ?? 400).send(resultado)
      return reply.code(200).send(resultado)
    })
  }

  // Solo dirección: asignar el local de una conversación sin tomarla.
  app.post(
    '/api/dashboard/conversaciones/:id/sede',
    { preHandler: [verificarJwtOperador, exigirAdmin] },
    async (req, reply) => {
      const { id } = idSchema.parse(req.params)
      const { sedeId } = z.object({ sedeId: z.string().uuid().nullable() }).parse(req.body)
      const resultado = await withTenantTx(contextoTx(req), (client) => asignarSedeDeConversacion(client, req.tenantId, id, sedeId))
      if (!resultado.ok) return reply.code(ERROR_A_CODIGO_HTTP[resultado.error] ?? 400).send(resultado)
      return reply.code(200).send(resultado)
    }
  )
}
