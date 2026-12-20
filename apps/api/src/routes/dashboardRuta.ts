import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fechaLimaISO, MEDIOS_RUTA, VEHICULOS_RUTA } from '@bakebrothers/domain'
import { contextoTx, pool, withTenantTx } from '../db.js'
import { esAdministracion, exigirPerfil, verificarJwtOperador, type OperadorAutenticado } from '../auth/verificarJwtOperador.js'
import { soloAdmin } from '../auth/soloAdmin.js'
import { anularVentaRuta, asignarResponsable, historialLiquidaciones, leerRuta, liquidarRuta, listarRutas, registrarVentaRuta } from '../services/ruta.js'
import { generarLiquidacionRutaPdf } from '../services/liquidacionRutaPdf.js'

/**
 * Fase 2 · D3 (0072): la ruta. Ventas en ruta y liquidación: Órdenes (arma las salidas, ve todos los locales), Caja y el
 * transitorio (su local, porque el efectivo entra a SU caja) y Administración. El historial de liquidaciones es solo de
 * Administración (filtros: fechas, local y persona).
 */

const uuid = z.string().uuid()
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const CODIGOS: Record<string, number> = {
  RUTA_NO_ENCONTRADA: 404,
  VENTA_NO_ENCONTRADA: 404,
  OTRO_LOCAL: 403,
  RUTA_NO_SALIO: 409,
  RUTA_LIQUIDADA: 409,
  RUTA_ANULADA: 409,
  VENTA_YA_ANULADA: 409,
  CAJA_CERRADA: 409,
  NO_ALCANZA: 409,
  SIN_PRECIO_CALLE: 409,
}

/** Administración y Órdenes trabajan con cualquier local; Caja y el transitorio, con el suyo. */
const localForzado = (o: OperadorAutenticado): { ok: true; sede: string | null } | { ok: false } => {
  if (esAdministracion(o.perfiles) || o.perfiles.includes('ordenes')) return { ok: true, sede: null }
  return o.sedeId ? { ok: true, sede: o.sedeId } : { ok: false }
}

export function dashboardRutaRoutes(app: FastifyInstance) {
  const equipo = { preHandler: [verificarJwtOperador, exigirPerfil('ordenes', 'caja', 'empleado_temporal')] }
  const admin = { preHandler: [verificarJwtOperador, soloAdmin] }
  const limite = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }

  app.get('/api/dashboard/ruta', equipo, async (req, reply) => {
    const q = z.object({ sedeId: uuid.optional() }).parse(req.query)
    const l = localForzado(req.operador!)
    if (!l.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    return listarRutas(pool, { sedeId: l.sede ?? q.sedeId ?? null, hoy: fechaLimaISO() })
  })

  app.post('/api/dashboard/ruta/:id/responsable', { ...equipo, ...limite }, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const b = z
      .object({ responsableId: uuid.nullish(), responsableNombre: z.string().trim().max(80).nullish(), vehiculo: z.enum(VEHICULOS_RUTA).nullish() })
      .refine((v) => v.responsableId || v.responsableNombre, { message: 'Indica quién lleva la ruta.' })
      .parse(req.body)
    const l = localForzado(req.operador!)
    if (!l.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    const r = await withTenantTx(contextoTx(req), async (c) => {
      const ruta = await leerRuta(c, id)
      if (ruta && l.sede && ruta.sedeId !== l.sede) return { ok: false as const, error: 'OTRO_LOCAL' }
      return asignarResponsable(c, { salidaId: id, responsableId: b.responsableId ?? null, responsableNombre: b.responsableNombre ?? null, vehiculo: b.vehiculo ?? null })
    })
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/ruta/:id/ventas', { ...equipo, ...limite }, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const b = z
      .object({ lineas: z.array(z.object({ itemId: uuid, cantidad: z.number().int().min(1).max(5000) })).min(1).max(80), medio: z.enum(MEDIOS_RUTA) })
      .parse(req.body)
    const l = localForzado(req.operador!)
    if (!l.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    const r = await withTenantTx(contextoTx(req), (c) => registrarVentaRuta(c, { salidaId: id, sedeForzada: l.sede, lineas: b.lineas, medio: b.medio, usuarioId: req.operador!.id }))
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return reply.code(201).send(r)
  })

  app.post('/api/dashboard/ruta/ventas/:ventaId/anular', { ...equipo, ...limite }, async (req, reply) => {
    const { ventaId } = z.object({ ventaId: uuid }).parse(req.params)
    const b = z.object({ motivo: z.string().trim().min(3).max(300) }).parse(req.body)
    const l = localForzado(req.operador!)
    if (!l.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    const r = await withTenantTx(contextoTx(req), (c) => anularVentaRuta(c, { ventaId, sedeForzada: l.sede, motivo: b.motivo, usuarioId: req.operador!.id }))
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/ruta/:id/liquidar', { ...equipo, ...limite }, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const b = z
      .object({
        lineas: z
          .array(
            z.object({
              itemId: uuid,
              devuelto: z.number().int().min(0).max(5000),
              perdido: z.number().int().min(0).max(5000),
              motivoPerdida: z.string().trim().max(200).nullish(),
            })
          )
          .max(80),
        efectivoEntregado: z.number().min(0).max(1_000_000),
        notaDiferencia: z.string().trim().max(300).nullish(),
        notaEfectivo: z.string().trim().max(300).nullish(),
      })
      .parse(req.body)
    const l = localForzado(req.operador!)
    if (!l.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    const r = await withTenantTx(contextoTx(req), (c) =>
      liquidarRuta(c, {
        salidaId: id,
        sedeForzada: l.sede,
        tenantId: req.tenantId,
        lineas: b.lineas,
        efectivoEntregado: b.efectivoEntregado,
        notaDiferencia: b.notaDiferencia ?? null,
        notaEfectivo: b.notaEfectivo ?? null,
        usuarioId: req.operador!.id,
      })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.get('/api/dashboard/ruta/:id/liquidacion.pdf', equipo, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const q = z.object({ formato: z.enum(['ticket', 'ticket58']).optional() }).parse(req.query)
    const l = localForzado(req.operador!)
    if (!l.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    const ruta = await leerRuta(pool, id)
    if (!ruta || ruta.salioEn === null) return reply.code(404).send({ error: 'RUTA_NO_ENCONTRADA' })
    if (l.sede && ruta.sedeId !== l.sede) return reply.code(403).send({ error: 'OTRO_LOCAL' })
    const pdf = await generarLiquidacionRutaPdf(ruta, q.formato === 'ticket58' ? 58 : 80)
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `inline; filename="liquidacion-ruta-${ruta.fecha}.pdf"`)
      .send(pdf)
  })

  app.get('/api/dashboard/ruta/historial', admin, async (req, reply) => {
    const q = z.object({ desde: fecha, hasta: fecha, sedeId: uuid.optional(), persona: z.string().trim().max(80).optional() }).parse(req.query)
    if (q.desde > q.hasta) return reply.code(400).send({ error: 'RANGO_NO_VALIDO', detalle: 'La fecha de inicio no puede ser después de la final.' })
    return { liquidaciones: await historialLiquidaciones(pool, { desde: q.desde, hasta: q.hasta, sedeId: q.sedeId ?? null, persona: q.persona ?? null }) }
  })
}
