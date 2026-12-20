import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AREAS_PRODUCCION, MOTIVOS_MERMA, type AreaProduccion, type MotivoMerma } from '@bakebrothers/domain'
import { contextoTx, pool, withTenantTx } from '../db.js'
import { exigirPerfil, verificarJwtOperador, veTodosLosLocalesEn, type OperadorAutenticado } from '../auth/verificarJwtOperador.js'
import { deshacerEntregaParcial, listarDespacho, registrarEmpaque, registrarEntrega, registrarMerma } from '../services/despacho.js'
import { cargarPlanDelDia } from '../services/planProduccionDia.js'
import { generarEtiquetasBandejaPdf, type EtiquetaBandeja } from '../services/etiquetasBandejaPdf.js'

/**
 * Fase 2 · D2 (0071): empaque, despacho con entregas parciales, merma y etiquetas de bandeja.
 *   - Empaque, despacho y merma: Producción, Caja (y el transitorio), en su local; Administración en cualquiera.
 *   - Deshacer una entrega parcial: solo Administración, con motivo.
 */

const fechaISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'fecha debe ser YYYY-MM-DD')
const uuid = z.string().uuid()
const numeroPedido = z.object({ numero: z.string().min(1).max(40) })
const lineasSchema = z.array(z.object({ itemId: uuid, cantidad: z.number().int().min(0).max(99999) })).min(1).max(200)

const CODIGOS: Record<string, number> = {
  PEDIDO_NO_ENCONTRADO: 404,
  ENTREGA_NO_ENCONTRADA: 404,
  OTRO_LOCAL: 403,
  PEDIDO_SIN_LOCAL: 409,
  PEDIDO_POR_PAGAR: 409,
  PEDIDO_CERRADO: 409,
  PEDIDO_ENTREGADO: 409,
  ENTREGA_YA_DESHECHA: 409,
  ENTREGA_VACIA: 400,
  CANTIDAD_INVALIDA: 400,
  LINEA_NO_ES_DEL_PEDIDO: 400,
  MOTIVO_INVALIDO: 400,
  NOTA_REQUERIDA: 400,
  TAMANO_NO_ENCONTRADO: 400,
  PRODUCTO_NO_ENCONTRADO: 400,
}

/** El local con el que trabaja la cuenta: Administración elige (o todos); el resto, el suyo, siempre. */
function sedeDe(o: OperadorAutenticado, pedida: string | null | undefined): { ok: true; sedeId: string | null; forzada: string | null } | { ok: false } {
  if (veTodosLosLocalesEn(o, 'produccion')) return { ok: true, sedeId: pedida ?? null, forzada: null }
  if (!o.sedeId) return { ok: false }
  return { ok: true, sedeId: o.sedeId, forzada: o.sedeId }
}

export function dashboardDespachoRoutes(app: FastifyInstance) {
  const equipo = { preHandler: [verificarJwtOperador, exigirPerfil('produccion', 'caja', 'empleado_temporal')] }
  const admin = { preHandler: [verificarJwtOperador, exigirPerfil('administracion')] }

  app.get('/api/dashboard/despacho', equipo, async (req, reply) => {
    const q = z.object({ fecha: fechaISO, sedeId: uuid.optional() }).parse(req.query)
    const s = sedeDe(req.operador!, q.sedeId)
    if (!s.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    return { pedidos: await listarDespacho(pool, req.tenantId, q.fecha, s.sedeId) }
  })

  app.post('/api/dashboard/orders/:numero/empaque', equipo, async (req, reply) => {
    const { numero } = numeroPedido.parse(req.params)
    const b = z.object({ lineas: lineasSchema }).parse(req.body)
    const s = sedeDe(req.operador!, null)
    if (!s.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    const r = await withTenantTx(contextoTx(req), (c) =>
      registrarEmpaque(c, { tenantId: req.tenantId, numero, sedeForzada: s.forzada, lineas: b.lineas, usuarioId: req.operador!.id })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/orders/:numero/entregas', equipo, async (req, reply) => {
    const { numero } = numeroPedido.parse(req.params)
    const b = z.object({ lineas: lineasSchema, nota: z.string().trim().min(1).max(300).nullish() }).parse(req.body)
    const s = sedeDe(req.operador!, null)
    if (!s.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    const r = await withTenantTx(contextoTx(req), (c) =>
      registrarEntrega(c, { tenantId: req.tenantId, numero, sedeForzada: s.forzada, lineas: b.lineas, nota: b.nota ?? null, usuarioId: req.operador!.id })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/orders/:numero/entregas/:entregaId/deshacer', admin, async (req, reply) => {
    const p = numeroPedido.extend({ entregaId: uuid }).parse(req.params)
    const { motivo } = z.object({ motivo: z.string().trim().min(3, 'Escribe el motivo').max(300) }).parse(req.body)
    const r = await withTenantTx(contextoTx(req), (c) =>
      deshacerEntregaParcial(c, { tenantId: req.tenantId, numero: p.numero, entregaId: p.entregaId, motivo, usuarioId: req.operador!.id })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/produccion/merma', equipo, async (req, reply) => {
    const b = z
      .object({
        sedeId: uuid.optional(),
        productId: uuid,
        tamano: z.string().trim().min(1).nullable(),
        cantidad: z.number().int().positive().max(9999),
        motivo: z.enum(MOTIVOS_MERMA.map((m) => m.id) as [MotivoMerma, ...MotivoMerma[]]),
        nota: z.string().trim().max(300).nullish(),
      })
      .parse(req.body)
    const s = sedeDe(req.operador!, b.sedeId)
    if (!s.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    if (!s.sedeId) return reply.code(400).send({ error: 'SEDE_REQUERIDA' })
    const r = await withTenantTx(contextoTx(req), (c) =>
      registrarMerma(c, {
        tenantId: req.tenantId,
        sedeId: s.sedeId!,
        productId: b.productId,
        tamano: b.tamano,
        cantidad: b.cantidad,
        motivo: b.motivo,
        nota: b.nota ?? null,
        usuarioId: req.operador!.id,
      })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return reply.code(201).send(r)
  })

  // Etiquetas de bandeja (80 mm): las de un producto del plan, o todas las de un área. Lo que ya salió no se imprime.
  app.get('/api/dashboard/produccion/etiquetas.pdf', { preHandler: [verificarJwtOperador, exigirPerfil('produccion', 'empleado_temporal')] }, async (req, reply) => {
    const q = z
      .object({
        fecha: fechaISO,
        sedeId: uuid.optional(),
        productId: uuid.optional(),
        tamano: z.string().trim().min(1).optional(),
        area: z.enum(AREAS_PRODUCCION.map((a) => a.id) as [AreaProduccion, ...AreaProduccion[]]).optional(),
        formato: z.enum(['ticket', 'ticket58']).default('ticket'),
      })
      .parse(req.query)
    const s = sedeDe(req.operador!, q.sedeId)
    if (!s.ok) return reply.code(403).send({ error: 'SIN_SEDE_ASIGNADA' })
    if (!s.sedeId) return reply.code(400).send({ error: 'SEDE_REQUERIDA' })
    const [plan, sede] = await Promise.all([
      cargarPlanDelDia(pool, req.tenantId, q.fecha, s.sedeId),
      pool.query<{ nombre: string }>(`select nombre from sedes where id = $1`, [s.sedeId]),
    ])
    const clave = (x: { nombre: string; tamano: string | null; sabor?: string | null }) => `${x.nombre}|${x.tamano ?? ''}|${(x.sabor ?? '').toLowerCase()}`
    const lineas = plan.lineas.filter(
      (l) => (!q.productId || (l.productId === q.productId && (l.tamano ?? null) === (q.tamano ?? null))) && (!q.area || l.area === q.area)
    )
    const areaDe = new Map(lineas.map((l) => [clave(l), l.area]))
    const etiquetas: EtiquetaBandeja[] = plan.queSale.filas
      .filter((f) => !f.salio && areaDe.has(clave(f)))
      .map((f) => ({
        pedido: f.pedido,
        destino: f.destino,
        nombre: f.nombre,
        tamano: f.tamano,
        sabor: f.sabor,
        cantidad: f.cantidad,
        cliente: f.cliente,
        hora: f.minutos === null ? null : f.hora,
        area: areaDe.get(clave(f)) ?? null,
      }))
    const pdf = await generarEtiquetasBandejaPdf(etiquetas, q.fecha, sede.rows[0]?.nombre ?? 'Local', q.formato === 'ticket58' ? 58 : 80)
    return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="etiquetas-${q.fecha}.pdf"`).send(pdf)
  })
}
