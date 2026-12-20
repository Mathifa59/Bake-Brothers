import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { contextoTx, pool, withTenantTx } from '../db.js'
import { esAdministracion, exigirPerfil, verificarJwtOperador, type OperadorAutenticado } from '../auth/verificarJwtOperador.js'
import { anularTraslado, crearTraslado, listarTraslados, recibirTraslado } from '../services/traslados.js'

/**
 * Fase 2 · D3 (0072): traslados entre locales. Caja, Producción (y el transitorio) desde y hacia SU local;
 * Administración entre cualquiera. Enviar sale del local de origen; recibir lo confirma el local de destino.
 * Un traslado no es venta: no tiene cobro ni aparece en ventas.
 */

const uuid = z.string().uuid()
const CODIGOS: Record<string, number> = {
  TRASLADO_NO_ENCONTRADO: 404,
  OTRO_LOCAL: 403,
  TRASLADO_CERRADO: 409,
  MISMO_LOCAL: 400,
  SIN_PRODUCTOS: 400,
  SEDE_NO_VALIDA: 400,
  CANTIDAD_INVALIDA: 400,
  PRODUCTO_REPETIDO: 400,
  PRODUCTO_NO_ENCONTRADO: 400,
  TAMANO_NO_ES_DEL_PRODUCTO: 400,
  LINEA_NO_ES_DEL_TRASLADO: 400,
  NOTA_REQUERIDA: 400,
  MOTIVO_REQUERIDO: 400,
}

/** Administración trabaja con cualquier local; el resto, siempre con el suyo. */
const localForzado = (o: OperadorAutenticado): { ok: true; sede: string | null } | { ok: false } =>
  esAdministracion(o.perfiles) ? { ok: true, sede: null } : o.sedeId ? { ok: true, sede: o.sedeId } : { ok: false }

export function dashboardTrasladosRoutes(app: FastifyInstance) {
  const equipo = { preHandler: [verificarJwtOperador, exigirPerfil('caja', 'produccion', 'empleado_temporal')] }
  const limite = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }

  app.get('/api/dashboard/traslados', equipo, async (req, reply) => {
    const q = z.object({ sedeId: uuid.optional(), pendientes: z.coerce.boolean().optional(), dias: z.coerce.number().int().min(1).max(90).optional() }).parse(req.query)
    const l = localForzado(req.operador!)
    if (!l.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    return { traslados: await listarTraslados(pool, { sedeId: l.sede ?? q.sedeId ?? null, pendientes: q.pendientes, dias: q.dias }) }
  })

  app.post('/api/dashboard/traslados', { ...equipo, ...limite }, async (req, reply) => {
    const b = z
      .object({
        sedeOrigenId: uuid.optional(),
        sedeDestinoId: uuid,
        nota: z.string().trim().max(300).nullish(),
        items: z.array(z.object({ productId: uuid, productSizeId: uuid.nullish(), cantidad: z.number().int().min(1).max(5000) })).min(1).max(80),
      })
      .parse(req.body)
    const l = localForzado(req.operador!)
    if (!l.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    const origen = l.sede ?? b.sedeOrigenId
    if (!origen) return reply.code(400).send({ error: 'FALTA_ORIGEN', detalle: 'Elige de qué local sale.' })
    const r = await withTenantTx(contextoTx(req), (c) =>
      crearTraslado(c, {
        tenantId: req.tenantId,
        sedeOrigenId: origen,
        sedeDestinoId: b.sedeDestinoId,
        nota: b.nota ?? null,
        items: b.items.map((i) => ({ productId: i.productId, productSizeId: i.productSizeId ?? null, cantidad: i.cantidad })),
        usuarioId: req.operador!.id,
      })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return reply.code(201).send(r)
  })

  app.post('/api/dashboard/traslados/:id/recibir', { ...equipo, ...limite }, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const b = z
      .object({
        lineas: z.array(z.object({ itemId: uuid, cantidadRecibida: z.number().int().min(0).max(5000) })).min(1).max(80),
        nota: z.string().trim().max(300).nullish(),
      })
      .parse(req.body)
    const l = localForzado(req.operador!)
    if (!l.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    const r = await withTenantTx(contextoTx(req), (c) => recibirTraslado(c, { id, sedeForzada: l.sede, lineas: b.lineas, nota: b.nota ?? null, usuarioId: req.operador!.id }))
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/traslados/:id/anular', { ...equipo, ...limite }, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const b = z.object({ motivo: z.string().trim().min(3).max(300) }).parse(req.body)
    const l = localForzado(req.operador!)
    if (!l.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    const r = await withTenantTx(contextoTx(req), (c) => anularTraslado(c, { id, sedeForzada: l.sede, motivo: b.motivo, usuarioId: req.operador!.id }))
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })
}
