import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fechaLimaISO, tienePerfil } from '@bakebrothers/domain'
import { contextoTx, pool, withTenantTx } from '../db.js'
import { exigirPerfil, verificarJwtOperador, type OperadorAutenticado } from '../auth/verificarJwtOperador.js'
import {
  MEDIOS_CAJA,
  abrirCaja,
  cerrarCaja,
  estadoCaja,
  historialCaja,
  personasParaEntregar,
  registrarMovimientoCaja,
  resumenTurno,
  type ResumenTurno,
} from '../services/caja.js'
import { generarCierreCajaPdf } from '../services/cierreCajaPdf.js'

/**
 * Caja por local y turno (Entrega C, punto 8). Los datos de caja no tienen permisos para el panel: todo pasa por aquí.
 *   · Caja trabaja con la caja de SU local (lo que mande como local se ignora) y ve solo su turno: el abierto y,
 *     para imprimirlo, el que cerró hoy. No ve otros turnos ni el historial.
 *   · Administración elige el local, ve todos los turnos y el historial de arqueos con sus diferencias.
 */

const esAdministracion = (o: OperadorAutenticado) => o.rol === 'admin' || o.perfiles.includes('administracion')

function sedeDeCaja(o: OperadorAutenticado, pedida: string | undefined): { ok: true; sedeId: string } | { ok: false; codigo: number; error: string } {
  if (esAdministracion(o)) return pedida ? { ok: true, sedeId: pedida } : { ok: false, codigo: 400, error: 'SEDE_REQUERIDA' }
  if (!o.sedeId) return { ok: false, codigo: 403, error: 'SIN_SEDE_ASIGNADA' }
  return { ok: true, sedeId: o.sedeId }
}

const CODIGOS: Record<string, number> = {
  CAJA_YA_ABIERTA: 409,
  CAJA_CERRADA: 409,
  NOTA_REQUERIDA: 422,
  FALTA_CONTAR: 422,
  EFECTIVO_REQUERIDO: 400,
}

const uuid = z.string().uuid()
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const monto = z.number().min(0).max(999999)

export function dashboardCajaRoutes(app: FastifyInstance) {
  const caja = [verificarJwtOperador, exigirPerfil('caja')]

  app.get('/api/dashboard/caja', { preHandler: caja }, async (req, reply) => {
    const q = z.object({ sedeId: uuid.optional() }).parse(req.query)
    const sede = sedeDeCaja(req.operador!, q.sedeId)
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    // Solo lectura: con el pool y las dos partes a la vez (la base está lejos de la API).
    const [estado, personas] = await Promise.all([estadoCaja(pool, sede.sedeId), personasParaEntregar(pool, sede.sedeId)])
    return { ...estado, personas }
  })

  app.post('/api/dashboard/caja/abrir', { preHandler: caja }, async (req, reply) => {
    const b = z.object({ sedeId: uuid.optional(), efectivoInicial: monto }).parse(req.body)
    const sede = sedeDeCaja(req.operador!, b.sedeId)
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    const r = await withTenantTx(contextoTx(req), (client) =>
      abrirCaja(client, req.tenantId, { sedeId: sede.sedeId, efectivoInicial: b.efectivoInicial, usuarioId: req.operador!.id })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/caja/movimientos', { preHandler: caja }, async (req, reply) => {
    const b = z
      .object({ sedeId: uuid.optional(), tipo: z.enum(['ingreso', 'egreso']), monto: z.number().positive().max(999999), motivo: z.string().trim().min(3).max(300) })
      .parse(req.body)
    const sede = sedeDeCaja(req.operador!, b.sedeId)
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    const r = await withTenantTx(contextoTx(req), (client) =>
      registrarMovimientoCaja(client, req.tenantId, { sedeId: sede.sedeId, tipo: b.tipo, monto: b.monto, motivo: b.motivo, usuarioId: req.operador!.id })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/caja/cerrar', { preHandler: caja }, async (req, reply) => {
    const b = z
      .object({
        sedeId: uuid.optional(),
        contado: z.object(Object.fromEntries(MEDIOS_CAJA.map((m) => [m, monto.optional()])) as Record<(typeof MEDIOS_CAJA)[number], z.ZodOptional<typeof monto>>),
        nota: z.string().trim().max(500).nullable().optional(),
        entregadoA: uuid.nullable().optional(),
      })
      .parse(req.body)
    const sede = sedeDeCaja(req.operador!, b.sedeId)
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    const r = await withTenantTx(contextoTx(req), (client) =>
      cerrarCaja(client, { sedeId: sede.sedeId, contado: b.contado, nota: b.nota ?? null, entregadoA: b.entregadoA ?? null, usuarioId: req.operador!.id })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  // Historial de arqueos: solo Administración.
  app.get('/api/dashboard/caja/turnos', { preHandler: caja }, async (req, reply) => {
    if (!esAdministracion(req.operador!)) return reply.code(403).send({ error: 'SOLO_ADMINISTRACION' })
    const q = z.object({ desde: fecha, hasta: fecha, sedeId: uuid.optional() }).parse(req.query)
    return historialCaja(pool, { desde: q.desde, hasta: q.hasta, sedeId: q.sedeId ?? null })
  })

  // Un turno (detalle o su cierre impreso). Caja: solo de su local y de hoy.
  type Permiso = { error: 403 | 404; turno?: undefined } | { error?: undefined; turno: ResumenTurno }
  async function turnoPermitido(o: OperadorAutenticado, tenantId: string, id: string): Promise<Permiso> {
    return withTenantTx(tenantId, async (client): Promise<Permiso> => {
      const t = await resumenTurno(client, id)
      if (!t) return { error: 404 }
      if (!esAdministracion(o) && (t.sedeId !== o.sedeId || t.fecha !== fechaLimaISO())) return { error: 403 }
      return { turno: t }
    })
  }

  app.get('/api/dashboard/caja/turnos/:id', { preHandler: caja }, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const r = await turnoPermitido(req.operador!, req.tenantId, id)
    if (r.error) return reply.code(r.error).send({ error: r.error === 404 ? 'TURNO_NO_ENCONTRADO' : 'SOLO_TU_TURNO' })
    return r.turno!
  })

  app.get('/api/dashboard/caja/turnos/:id/cierre.pdf', { preHandler: caja }, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const q = z.object({ formato: z.enum(['ticket', 'ticket58']).optional() }).parse(req.query)
    const r = await turnoPermitido(req.operador!, req.tenantId, id)
    if (r.error) return reply.code(r.error).send({ error: r.error === 404 ? 'TURNO_NO_ENCONTRADO' : 'SOLO_TU_TURNO' })
    const pdf = await generarCierreCajaPdf(r.turno!, q.formato === 'ticket58' ? 58 : 80)
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `inline; filename="cierre-${r.turno!.sedeNombre.replace(/\s+/g, '-')}-${r.turno!.fecha}-turno-${r.turno!.numeroTurno}.pdf"`)
      .send(pdf)
  })
}

/** ¿Esta cuenta solo puede cobrar con la caja abierta? (perfil Caja sin otro perfil que cobre fuera del local). */
export const cobraSoloConCajaAbierta = (o: OperadorAutenticado) =>
  tienePerfil(o.perfiles, 'caja') && !esAdministracion(o) && !o.perfiles.some((p) => ['venta_digital', 'ordenes', 'empleado_temporal'].includes(p))
