import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { ajustarReserva } from '../services/reservas.js'
import { mermasDelDia } from '../services/despacho.js'
import { z } from 'zod'
import { contextoTx, pool, withTenantTx } from '../db.js'
import { exigirPerfil, verificarJwtOperador, veTodosLosLocalesEn, type OperadorAutenticado } from '../auth/verificarJwtOperador.js'
import type { AreaDeLocal } from '@bakebrothers/domain'
import { avisarAlEquipo } from '../services/avisos.js'
import {
  crearOrdenMayorista,
  crearOrdenRappi,
  ultimaOrdenMayorista,
  type ResultadoOrdenEquipo,
} from '../services/ordenesEquipo.js'
import { AREAS_PRODUCCION, armarFilasMayoristas, armarHojaProduccion, nombreDeArea, type AreaProduccion } from '@bakebrothers/domain'
import { cargarAgendados, cargarEmpaqueMayorista, cargarPlanDelDia, marcarProducido } from '../services/planProduccionDia.js'
import { hojaAgendadosPdf, hojaDelDiaPdf, hojaEmpaqueMayoristaPdf, hojaProduccionPdf } from '../services/hojasPdf.js'

/**
 * Ciclo Órdenes → Producción → Stock (apps/admin): órdenes de mayoristas y de Rappi, el plan del día, «producido»
 * que deja el stock disponible, y las hojas para imprimir. Todas exigen el JWT real del panel (ver
 * auth/verificarJwtOperador.ts) y un perfil que corresponda (0054):
 *   - Órdenes (mayoristas, Rappi) y la hoja del día: perfil Órdenes (sin filtro de local) y Administración.
 *   - Plan del día, «producido» y la hoja de producción: perfil Producción (en su local) y Administración.
 *   - Las hojas de empaque y de agendados las imprimen Órdenes y Producción.
 * Una cuenta que trabaja en un solo local queda SIEMPRE forzada a su propia sede; Administración y los perfiles sin
 * filtro de local eligen sede o ven todas.
 */

const fechaISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'fecha debe ser YYYY-MM-DD')
const uuid = z.string().uuid()

const ERROR_A_CODIGO_HTTP: Record<string, number> = {
  SIN_ITEMS: 400,
  FECHA_INVALIDA: 400,
  HORA_INVALIDA: 400,
  PRODUCTO_NO_ENCONTRADO: 400,
  NO_ES_EMPANADA: 400,
  TAMANO_NO_DISPONIBLE: 400,
  TAMANO_INVALIDO: 400,
  CLIENTE_REQUERIDO: 400,
  CLIENTE_NO_ENCONTRADO: 404,
  REFERENCIA_REQUERIDA: 400,
  TOTAL_INVALIDO: 400,
  ORDEN_RAPPI_DUPLICADA: 409,
  CANTIDAD_INVALIDA: 400,
  TAMANO_NO_ENCONTRADO: 400,
  NO_ESTA_EN_EL_PLAN: 409,
  TENANT_NO_ENCONTRADO: 404,
}

type Resolucion = { ok: true; sedeId: string | null } | { ok: false; codigo: number; error: string }

/**
 * Sede con la que se trabaja: la que pida quien ve todos los locales en esa área (null = todas), o, para quien
 * trabaja en un solo local, la suya (forzada: nunca se confía en lo que mande el navegador).
 */
function resolverSede(operador: OperadorAutenticado, solicitada: string | null | undefined, area: AreaDeLocal): Resolucion {
  if (veTodosLosLocalesEn(operador, area)) return { ok: true, sedeId: solicitada ?? null }
  if (!operador.sedeId) return { ok: false, codigo: 403, error: 'SIN_SEDE_ASIGNADA' }
  return { ok: true, sedeId: operador.sedeId }
}

const responderOrden = (reply: FastifyReply, r: ResultadoOrdenEquipo) => {
  if (!r.ok) return reply.code(ERROR_A_CODIGO_HTTP[r.error] ?? 400).send({ error: r.error, detalle: r.detalle })
  return reply.code(201).send(r)
}

/** «Orden nueva» al equipo (campana y push a quien tiene el aviso de órdenes); nunca debe romper el registro de la orden. */
async function avisarOrdenNueva(req: FastifyRequest, r: ResultadoOrdenEquipo, titulo: string, cuerpo: string) {
  if (!r.ok) return
  await avisarAlEquipo(req.log, {
    tipo: 'orden_nueva',
    titulo: `${titulo} · ${r.numero}`,
    cuerpo,
    conversacionId: null,
    sedeId: r.sedeId,
    excluirUsuarioId: req.operador?.id,
  })
}

const empanadaSchema = z.object({
  productoId: uuid,
  tamano: z.enum(['Mediana', 'Grande']),
  cantidad: z.number().int().positive().max(9999),
})
const postreSchema = z.object({
  productoId: uuid,
  tamano: z.string().trim().min(1).nullish(),
  cantidad: z.number().int().positive().max(9999),
})
const mayoristaSchema = z.object({
  cliente: z.object({ id: uuid.nullish(), nombre: z.string().trim().min(1).nullish(), telefono: z.string().trim().nullish() }),
  sedeId: uuid.nullish(),
  fechaEntrega: fechaISO,
  hora: z.string().trim().min(1),
  empanadas: z.array(empanadaSchema).default([]),
  postres: z.array(postreSchema).default([]),
  nota: z.string().trim().nullish(),
  // Total a mano mientras no haya precios de mayoristas, y el cobro si ya pagó (necesita el total).
  total: z.number().positive().max(100000).nullish(),
  cobro: z.object({ medio: z.enum(['yape', 'plin', 'transferencia', 'tarjeta', 'efectivo']) }).nullish(),
})
const rappiSchema = z.object({
  referenciaExterna: z.string().trim().min(1).max(60),
  sedeId: uuid.nullish(),
  fechaEntrega: fechaISO,
  hora: z.string().trim().nullish(),
  items: z.array(z.object({ productoId: uuid, tamano: z.string().trim().min(1).nullish(), cantidad: z.number().int().positive().max(999) })).min(1),
  total: z.number().positive().max(100000),
  nota: z.string().trim().nullish(),
})

const consultaDia = z.object({ fecha: fechaISO, sedeId: uuid.optional() })
// Hojas para imprimir: los responsables se escriben al imprimir (texto corto; se limpia al dibujarlo).
const consultaHoja = consultaDia.extend({ carga: z.string().max(80).optional(), empaque: z.string().max(80).optional() })

async function nombreDeSede(client: import('pg').PoolClient, sedeId: string | null): Promise<string> {
  if (!sedeId) return 'Todas las sedes'
  const { rows } = await client.query(`select nombre from sedes where id = $1`, [sedeId])
  return rows[0]?.nombre ?? 'Sede'
}

export function dashboardProduccionRoutes(app: FastifyInstance) {
  const base = verificarJwtOperador
  // El transitorio (cuentas anteriores) conserva el acceso que tenía a todo esto.
  const produccion = { preHandler: [base, exigirPerfil('produccion', 'empleado_temporal')] }
  const ordenes = { preHandler: [base, exigirPerfil('ordenes', 'empleado_temporal')] }
  const hojas = { preHandler: [base, exigirPerfil('ordenes', 'produccion', 'empleado_temporal')] }

  // ————————————————————————————————————————————————————————— plan del día ————
  app.get('/api/dashboard/produccion/plan', produccion, async (req, reply) => {
    const q = consultaDia.parse(req.query)
    const sede = resolverSede(req.operador!, q.sedeId, 'produccion')
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    // Solo lectura: con el pool, para que las consultas del plan vayan a la vez.
    const [plan, mermas] = await Promise.all([cargarPlanDelDia(pool, req.tenantId, q.fecha, sede.sedeId), mermasDelDia(pool, q.fecha, sede.sedeId)])
    return { ...plan, mermas }
  })

  app.post('/api/dashboard/produccion/producido', produccion, async (req, reply) => {
    const body = z
      .object({
        fecha: fechaISO,
        sedeId: uuid.optional(),
        productId: uuid,
        tamano: z.string().trim().min(1).nullable(),
        cantidadProducida: z.number().int().min(0).max(99999),
      })
      .parse(req.body)
    const sede = resolverSede(req.operador!, body.sedeId, 'produccion')
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    // Marcar producido toca el stock de UNA sede: el admin tiene que decir cuál.
    if (!sede.sedeId) return reply.code(400).send({ error: 'SEDE_REQUERIDA' })
    const r = await withTenantTx(contextoTx(req), (client) =>
      marcarProducido(client, req.tenantId, {
        fechaISO: body.fecha,
        sedeId: sede.sedeId!,
        productId: body.productId,
        tamano: body.tamano,
        cantidadProducida: body.cantidadProducida,
        usuarioId: req.operador!.id,
      })
    )
    if (!r.ok) return reply.code(ERROR_A_CODIGO_HTTP[r.error] ?? 400).send({ error: r.error })
    return r
  })

  // «Ajustar» lo reservado del día para un producto ya producido («hoy separo 18, no 20»), con motivo.
  app.post('/api/dashboard/produccion/reserva', produccion, async (req, reply) => {
    const body = z
      .object({
        fecha: fechaISO,
        sedeId: uuid.optional(),
        productId: uuid,
        tamano: z.string().trim().min(1).nullable(),
        reservados: z.number().int().min(0).max(99999),
        motivo: z.string().trim().min(3).max(300),
      })
      .parse(req.body)
    const sede = resolverSede(req.operador!, body.sedeId, 'produccion')
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    if (!sede.sedeId) return reply.code(400).send({ error: 'SEDE_REQUERIDA' })
    const r = await withTenantTx(contextoTx(req), async (client) => {
      let sizeId: string | null = null
      if (body.tamano) {
        const { rows } = await client.query(`select id from product_sizes where product_id = $1 and tamano = $2`, [body.productId, body.tamano])
        if (!rows[0]) return { ok: false as const, error: 'TAMANO_NO_ENCONTRADO' }
        sizeId = rows[0].id
      }
      return ajustarReserva(client, {
        fechaISO: body.fecha,
        sku: { sedeId: sede.sedeId!, productId: body.productId, sizeId },
        nueva: body.reservados,
        motivo: body.motivo,
        usuarioId: req.operador!.id,
      })
    })
    if (!r.ok) return reply.code(r.error === 'NO_ALCANZA' || r.error === 'NO_PRODUCIDO' ? 409 : 400).send(r)
    return r
  })

  // ——————————————————————————————————————————————————————————— hojas PDF ————
  // `area` (opcional): la hoja de UNA área (la que pega cada equipo en su mesa). Sin área, el resumen completo.
  const consultaHojaProduccion = consultaDia.extend({
    area: z.enum(AREAS_PRODUCCION.map((a) => a.id) as [AreaProduccion, ...AreaProduccion[]]).optional(),
  })
  app.get('/api/dashboard/produccion/hoja.pdf', produccion, async (req, reply) => {
    const q = consultaHojaProduccion.parse(req.query)
    const sede = resolverSede(req.operador!, q.sedeId, 'produccion')
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    const pdf = await withTenantTx(contextoTx(req), async (client) => {
      const plan = await cargarPlanDelDia(client, req.tenantId, q.fecha, sede.sedeId)
      const nombreArea = q.area ? nombreDeArea(q.area) : null
      const hoja = q.area ? armarHojaProduccion(plan.lineas.filter((l) => l.area === q.area)) : plan.hoja
      const criticos = nombreArea ? plan.criticos.filter((c) => c.area === nombreArea.toLowerCase()) : plan.criticos
      return hojaProduccionPdf(hoja, criticos, {
        fecha: q.fecha,
        sede: await nombreDeSede(client, sede.sedeId),
        pagoPendiente: plan.pagoPendiente,
        sinAsignar: plan.sinAsignar,
        area: nombreArea,
      })
    })
    reply.header('Content-Type', 'application/pdf')
    reply.header('Content-Disposition', `inline; filename="hoja-produccion-${q.area ? `${q.area}-` : ''}${q.fecha}.pdf"`)
    return reply.send(pdf)
  })

  // LA hoja del día: mayoristas + agendados + resumen de producción en un solo PDF (lo que se imprime).
  app.get('/api/dashboard/ordenes/hoja-del-dia.pdf', hojas, async (req, reply) => {
    const q = consultaHoja.parse(req.query)
    const sede = resolverSede(req.operador!, q.sedeId, 'hoja_del_dia')
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    const pdf = await withTenantTx(contextoTx(req), async (client) => {
      const bloques = await cargarEmpaqueMayorista(client, req.tenantId, q.fecha, sede.sedeId)
      const agendados = await cargarAgendados(client, req.tenantId, q.fecha, sede.sedeId)
      const plan = await cargarPlanDelDia(client, req.tenantId, q.fecha, sede.sedeId)
      return hojaDelDiaPdf(
        { mayoristas: armarFilasMayoristas(bloques), agendados, hoja: plan.hoja, criticos: plan.criticos },
        {
          fecha: q.fecha,
          sede: await nombreDeSede(client, sede.sedeId),
          cargaPor: q.carga,
          empaquePor: q.empaque,
          pagoPendiente: plan.pagoPendiente,
          sinAsignar: plan.sinAsignar,
        }
      )
    })
    reply.header('Content-Type', 'application/pdf')
    reply.header('Content-Disposition', `inline; filename="hoja-del-dia-${q.fecha}.pdf"`)
    return reply.send(pdf)
  })

  app.get('/api/dashboard/ordenes/empaque-mayorista.pdf', hojas, async (req, reply) => {
    const q = consultaHoja.parse(req.query)
    const sede = resolverSede(req.operador!, q.sedeId, 'hoja_del_dia')
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    const pdf = await withTenantTx(contextoTx(req), async (client) => {
      const bloques = await cargarEmpaqueMayorista(client, req.tenantId, q.fecha, sede.sedeId)
      return hojaEmpaqueMayoristaPdf(armarFilasMayoristas(bloques), {
        fecha: q.fecha,
        sede: await nombreDeSede(client, sede.sedeId),
        cargaPor: q.carga,
        empaquePor: q.empaque,
      })
    })
    reply.header('Content-Type', 'application/pdf')
    reply.header('Content-Disposition', `inline; filename="empaque-mayorista-${q.fecha}.pdf"`)
    return reply.send(pdf)
  })

  // Pedidos agendados (venta digital): la hoja que hoy se llena a mano en el Excel.
  app.get('/api/dashboard/ordenes/agendados.pdf', hojas, async (req, reply) => {
    const q = consultaHoja.parse(req.query)
    const sede = resolverSede(req.operador!, q.sedeId, 'hoja_del_dia')
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    const pdf = await withTenantTx(contextoTx(req), async (client) => {
      const grupos = await cargarAgendados(client, req.tenantId, q.fecha, sede.sedeId)
      return hojaAgendadosPdf(grupos, { fecha: q.fecha, sede: await nombreDeSede(client, sede.sedeId), cargaPor: q.carga })
    })
    reply.header('Content-Type', 'application/pdf')
    reply.header('Content-Disposition', `inline; filename="pedidos-agendados-${q.fecha}.pdf"`)
    return reply.send(pdf)
  })

  // ———————————————————————————————————————————— órdenes de mayoristas y Rappi ————
  app.post('/api/dashboard/ordenes/mayorista', ordenes, async (req, reply) => {
    const body = mayoristaSchema.parse(req.body)
    const sede = resolverSede(req.operador!, body.sedeId, 'ordenes')
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    const r = await withTenantTx(contextoTx(req), (client) =>
      crearOrdenMayorista(client, req.tenantId, {
        cliente: body.cliente,
        sedeId: sede.sedeId,
        fechaEntregaISO: body.fechaEntrega,
        hora: body.hora,
        empanadas: body.empanadas,
        postres: body.postres,
        nota: body.nota,
        total: body.total ?? null,
        cobro: body.cobro ?? null,
        usuarioId: req.operador!.id,
      })
    )
    await avisarOrdenNueva(req, r, 'Orden mayorista', `${body.fechaEntrega} · ${body.hora}${body.cliente.nombre ? ` · ${body.cliente.nombre}` : ''}`)
    return responderOrden(reply, r)
  })

  // «Repetir el anterior»: las líneas de la última orden de ese mayorista, para precargar el formulario.
  app.get('/api/dashboard/ordenes/mayorista/ultima', ordenes, async (req, reply) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.query)
    const r = await withTenantTx(contextoTx(req), (client) => ultimaOrdenMayorista(client, req.tenantId, clienteId))
    if (!r) return reply.code(404).send({ error: 'SIN_ORDEN_ANTERIOR' })
    return r
  })

  app.post('/api/dashboard/ordenes/rappi', ordenes, async (req, reply) => {
    const body = rappiSchema.parse(req.body)
    const sede = resolverSede(req.operador!, body.sedeId, 'ordenes')
    if (!sede.ok) return reply.code(sede.codigo).send({ error: sede.error })
    const r = await withTenantTx(contextoTx(req), (client) =>
      crearOrdenRappi(client, req.tenantId, {
        referenciaExterna: body.referenciaExterna,
        sedeId: sede.sedeId,
        fechaEntregaISO: body.fechaEntrega,
        hora: body.hora,
        items: body.items,
        total: body.total,
        nota: body.nota,
      })
    )
    await avisarOrdenNueva(req, r, 'Orden Rappi', `${body.fechaEntrega}${body.hora ? ` · ${body.hora}` : ''} · ref. ${body.referenciaExterna}`)
    return responderOrden(reply, r)
  })
}
