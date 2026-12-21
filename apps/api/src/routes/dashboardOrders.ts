import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { olvidarEntregasAlDeshacer } from '../services/despacho.js'
import { NOMBRE_ENTIDAD_COBRO, entidadDeCobro, normalizarTelefono, validarRuc } from '@bakebrothers/domain'
import { pool, contextoTx, withTenantTx, tenantPorSlug } from '../db.js'
import { leerConfigEmisor } from '../mifact/config.js'
import { cobraSoloConCajaAbierta } from './dashboardCaja.js'
import { cobrarPedido } from '../services/cobrosPedido.js'
import { ComprobanteError, emitirComprobante, guardarDatosFacturacion, reintentarEnvio, type Comprobante } from '../services/comprobantes.js'
import { exigirPerfil, verificarJwtOperador, veTodosLosLocalesEn } from '../auth/verificarJwtOperador.js'
import { horariosDeSede } from '../repositories/horariosRepo.js'
import { avisarAlEquipo } from '../services/avisos.js'
import { crearPedidoDashboard, type ItemPedidoDashboardInput } from '../services/crearPedidoDashboard.js'
import { generarComprobantePdf, generarTicketPdf } from '../services/comprobantePdf.js'

const ERROR_A_CODIGO_HTTP: Record<string, number> = {
  CAJA_CERRADA: 409,
  SIN_ITEMS: 400,
  PRODUCTO_NO_ENCONTRADO: 400,
  PRODUCTO_NO_DISPONIBLE: 400,
  TAMANO_NO_APLICA: 400,
  TAMANO_INVALIDO: 400,
  TAMANO_NO_DISPONIBLE: 400,
  EXTRA_INVALIDO: 400,
  ANTICIPACION_INSUFICIENTE: 422,
  SIN_CUPO_DISPONIBLE: 409,
  PRODUCTO_AGOTADO: 409,
  ITEM_CATERING_NO_ENCONTRADO: 400,
  CATERING_NO_VERDE: 409,
  COMBO_NO_ENCONTRADO: 400,
  COMBO_NO_DISPONIBLE_EN_ESTE_CANAL: 409,
  DIRECCION_REQUERIDA: 400,
  TENANT_NO_ENCONTRADO: 404,
  CANJE_SIN_DOCUMENTO: 400,
  DESTINO_CANJE_INVALIDO: 400,
  MOTIVO_CANJE_REQUERIDO: 400,
  DETALLE_CANJE_REQUERIDO: 400,
  MOSTRADOR_SOLO_TIENDA: 400,
  MOSTRADOR_REQUIERE_PAGO: 400,
  SEDE_REQUERIDA: 400,
  METODO_PAGO_REQUERIDO: 400,
}

const itemSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('producto'),
    productoId: z.string().min(1),
    tamano: z.string().trim().min(1).nullish(),
    extras: z.array(z.string()).default([]),
    cantidad: z.number().int().positive().max(999),
  }),
  z.object({
    tipo: z.literal('catering'),
    busquedaItem: z.string().min(1),
    cantidad: z.number().int().positive().max(9999),
  }),
  z.object({
    tipo: z.literal('combo'),
    comboId: z.string().min(1),
    cantidad: z.number().int().positive().max(99),
  }),
])

const crearPedidoDashboardSchema = z.object({
  // null = «Cliente varios» (mostrador). El teléfono es opcional salvo en delivery (ver abajo).
  cliente: z
    .object({
      nombre: z.string().trim().max(120).nullish(),
      telefono: z
        .string()
        .trim()
        .nullish()
        .refine((t) => !t || normalizarTelefono(t) !== null, 'Teléfono no válido: usa un celular peruano (9 dígitos) o un número con código de país (+…).'),
      correo: z.string().trim().email().nullish(),
      dni: z.string().trim().nullish(),
    })
    .nullable(),
  tipoEntrega: z.enum(['tienda', 'delivery']),
  direccion: z.string().trim().nullish(),
  distrito: z.string().trim().nullish(),
  referencia: z.string().trim().nullish(),
  fechaEntrega: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'fechaEntrega debe ser YYYY-MM-DD'),
  horario: z.string().trim().default(''),
  // «Se lleva ahora»: venta de mostrador (fecha y hora de ahora, nace entregada, descuenta el stock del local).
  seLlevaAhora: z.boolean().default(false),
  // Documento elegido al registrar. Boleta/factura se emiten en Mifact en el mismo «Registrar», después de guardar.
  tipoDocumento: z.enum(['interna', 'boleta', 'factura']).default('interna'),
  // Datos del cliente para su comprobante (los guarda en el cliente; factura exige RUC).
  facturacion: z
    .object({
      dni: z.string().trim().regex(/^\d{8}$/, 'El DNI debe tener 8 dígitos').nullish(),
      ruc: z.string().trim().refine((v) => validarRuc(v), 'El RUC no es válido (11 dígitos y dígito verificador)').nullish(),
      razonSocial: z.string().trim().max(100).nullish(),
      direccionFiscal: z.string().trim().max(100).nullish(),
      correo: z.string().trim().email().nullish(),
    })
    .nullish(),
  // Canje: total 0, sin cobro ni documento, con destino (lista editable) y motivo obligatorio.
  canje: z
    .object({
      destinoId: z.string().uuid(),
      detalle: z.string().trim().max(200).nullish(),
      motivo: z.string().trim().min(1, 'El motivo del canje es obligatorio').max(300),
    })
    .nullish(),
  items: z.array(itemSchema).min(1),
  // Solo importa cuando el pedido ya está pagado: ahí es CON QUÉ pagó. Un pedido sin pagar se guarda siempre como
  // «contraentrega» (paga al recoger), diga lo que diga el navegador.
  metodoPago: z.enum(['yape', 'plin', 'transferencia', 'tarjeta', 'efectivo', 'contraentrega']).optional(),
  yaPago: z.boolean().default(false),
  nota: z.string().nullish(),
  // Solo se usa si el operador logueado es admin — un operador normal
  // siempre queda forzado a su propia sede, sin importar lo que mande acá.
  sedeId: z.string().nullish(),
}).superRefine((b, ctx) => {
  // Pagado = hay que decir con qué: «contraentrega» (paga al recoger) es justo lo contrario de haber pagado.
  if (!b.canje && b.yaPago && (!b.metodoPago || b.metodoPago === 'contraentrega'))
    ctx.addIssue({ code: 'custom', path: ['metodoPago'], message: 'Si el pedido ya está pagado, indica con qué pagó (Yape, Plin, transferencia, tarjeta o efectivo).' })
  if (!b.seLlevaAhora && !b.horario) ctx.addIssue({ code: 'custom', path: ['horario'], message: 'Indica la hora de entrega.' })
  if (b.tipoEntrega === 'delivery' && !b.cliente?.telefono)
    ctx.addIssue({ code: 'custom', path: ['cliente', 'telefono'], message: 'Un delivery necesita el teléfono del cliente.' })
  if (b.tipoDocumento === 'factura' && !b.cliente?.nombre && !b.cliente?.telefono)
    ctx.addIssue({ code: 'custom', path: ['cliente'], message: 'Una factura necesita un cliente con RUC (no «Cliente varios»).' })
  if (b.canje && b.tipoDocumento !== 'interna')
    ctx.addIssue({ code: 'custom', path: ['tipoDocumento'], message: 'Un canje no lleva boleta ni factura.' })
})

/** Qué devuelve el «Registrar» sobre el comprobante: emitido, pendiente (la venta igual quedó) o nada (venta interna). */
type ResultadoComprobante =
  | { estado: 'emitido'; comprobante: Comprobante }
  | { estado: 'pendiente'; codigo: string; mensaje: string; comprobanteId?: string | null }

async function emitirAlRegistrar(tenantId: string, numero: string, tipo: 'boleta' | 'factura', usuarioId: string): Promise<ResultadoComprobante> {
  try {
    const c = await emitirComprobante(pool, tenantId, { pedido: numero, tipo, usuarioId })
    return { estado: 'emitido', comprobante: c }
  } catch (err) {
    if (err instanceof ComprobanteError) return { estado: 'pendiente', codigo: err.codigo, mensaje: err.message, comprobanteId: err.comprobanteId ?? null }
    return { estado: 'pendiente', codigo: 'ERROR_INTERNO', mensaje: 'No se pudo emitir el comprobante: la venta quedó registrada. Reintenta en un momento.' }
  }
}

/** ¿Hay Mifact configurado para la razón social que cobraría en este local (o en delivery)? */
async function mifactConfigurado(sedeId: string | null, tipoEntrega: string): Promise<{ ok: boolean; razonSocial: string }> {
  let sedeNombre: string | null = null
  if (sedeId) sedeNombre = (await pool.query<{ nombre: string }>(`select nombre from sedes where id = $1`, [sedeId])).rows[0]?.nombre ?? null
  const emisor = entidadDeCobro({ tipoEntrega, sedeNombre })
  return { ok: leerConfigEmisor(emisor, process.env, sedeNombre).ok, razonSocial: NOMBRE_ENTIDAD_COBRO[emisor] }
}

/**
 * Rutas del puente apps/admin → apps/api (un operador arma un pedido a
 * mano). Todas exigen JWT real verificado — ver auth/verificarJwtOperador.ts.
 */
export function dashboardOrdersRoutes(app: FastifyInstance) {
  // Nuevo pedido / venta tipo caja: Venta digital, Caja (en su local) y Administración (y el empleado transitorio).
  const puedeArmarPedidos = [verificarJwtOperador, exigirPerfil('venta_digital', 'caja', 'empleado_temporal')]

  app.post('/api/dashboard/orders', { preHandler: puedeArmarPedidos }, async (req, reply) => {
    const body = crearPedidoDashboardSchema.parse(req.body)
    const operador = req.operador!

    // sede_id: nunca se confía en lo que mande el cliente si la cuenta trabaja en un solo local — se fuerza al suyo.
    // Administración y Venta digital (que atiende los dos locales) pueden elegir local o dejarlo sin local.
    const sedeId = veTodosLosLocalesEn(operador, 'nuevo_pedido') ? (body.sedeId ?? null) : operador.sedeId

    const tenant = await tenantPorSlug(req.tenantSlug)
    if (!tenant) return reply.code(404).send({ error: 'TENANT_NO_ENCONTRADO' })

    // Boleta/factura sin Mifact configurado: se avisa ANTES de registrar (la pantalla ya lo muestra desactivado).
    if (body.tipoDocumento !== 'interna') {
      const cfg = await mifactConfigurado(sedeId, body.tipoEntrega)
      if (!cfg.ok) return reply.code(409).send({ error: 'MIFACT_NO_CONFIGURADO', detalle: { razonSocial: cfg.razonSocial } })
    }

    const resultado = await withTenantTx(contextoTx(req), (client) =>
      crearPedidoDashboard(client, req.tenantId, {
        cliente: body.cliente,
        seLlevaAhora: body.seLlevaAhora,
        tipoDocumento: body.tipoDocumento,
        canje: body.canje ?? null,
        usuarioId: operador.id,
        exigeCajaAbierta: cobraSoloConCajaAbierta(operador),
        tipoEntrega: body.tipoEntrega,
        direccion: body.direccion,
        distrito: body.distrito,
        referencia: body.referencia,
        fechaEntregaISO: body.fechaEntrega,
        horario: body.horario,
        items: body.items as ItemPedidoDashboardInput[],
        metodoPago: body.metodoPago,
        yaPago: body.yaPago,
        nota: body.nota,
        sedeId,
      })
    )

    if (!resultado.ok) {
      const codigo = ERROR_A_CODIGO_HTTP[resultado.error] ?? 400
      return reply.code(codigo).send({ error: resultado.error, detalle: resultado.detalle })
    }

    // Datos para el comprobante (RUC, razón social…): se guardan en el cliente, y recién entonces se emite.
    let comprobante: ResultadoComprobante | null = null
    if (body.facturacion && Object.values(body.facturacion).some((v) => v)) {
      try {
        await guardarDatosFacturacion(pool, req.tenantId, resultado.customerId, body.facturacion)
      } catch (err) {
        if (!(err instanceof ComprobanteError)) throw err
        comprobante = { estado: 'pendiente', codigo: err.codigo, mensaje: err.message }
      }
    }
    if (!comprobante && resultado.tipoDocumento !== 'interna')
      comprobante = await emitirAlRegistrar(req.tenantId, resultado.numero, resultado.tipoDocumento, operador.id)

    // La venta de mostrador no avisa a nadie: ya se entregó. Un pedido para otro momento es una orden nueva para quien
    // tiene ese aviso (no se le avisa a quien lo registró).
    if (!body.seLlevaAhora) await avisarAlEquipo(req.log, {
      tipo: 'orden_nueva',
      titulo: `Pedido nuevo · ${resultado.numero}`,
      cuerpo: `${body.fechaEntrega}${body.horario ? ` · ${body.horario}` : ''} · ${body.cliente?.nombre || 'Cliente varios'}`,
      conversacionId: null,
      sedeId,
      excluirUsuarioId: operador.id,
    })

    return reply.code(201).send({ ...resultado, comprobante })
  })

  // Cobrar un pedido ya registrado (orden de mayorista, encargo por cobrar). Caja y Venta digital cobran en su ámbito;
  // Órdenes, las órdenes que registra.
  app.post('/api/dashboard/orders/:numero/cobros', { preHandler: [verificarJwtOperador, exigirPerfil('venta_digital', 'caja', 'ordenes', 'empleado_temporal')] }, async (req, reply) => {
    const { numero } = z.object({ numero: z.string().min(1).max(30) }).parse(req.params)
    const body = z
      .object({
        medio: z.enum(['yape', 'plin', 'transferencia', 'tarjeta', 'efectivo']),
        monto: z.number().positive().max(100000).nullish(),
        total: z.number().positive().max(100000).nullish(),
      })
      .parse(req.body)
    const op = req.operador!
    const todos = veTodosLosLocalesEn(op, 'nuevo_pedido') || veTodosLosLocalesEn(op, 'ordenes')
    const r = await withTenantTx(contextoTx(req), (client) =>
      cobrarPedido(client, req.tenantId, { numero, ...body, usuarioId: op.id, soloSede: todos ? null : op.sedeId, exigeCajaAbierta: cobraSoloConCajaAbierta(op) })
    )
    if (!r.ok) return reply.code(r.status).send({ error: r.error, detalle: r.detalle })
    return r
  })

  // Cuánto se cobró de cada pedido de un día (Órdenes muestra «Pagado / Por cobrar»). Los cobros no se leen desde el
  // panel (sin permisos para `authenticated`): pasan por aquí, filtrados por local como los pedidos.
  app.get('/api/dashboard/orders/cobrado', { preHandler: [verificarJwtOperador, exigirPerfil('venta_digital', 'caja', 'ordenes', 'empleado_temporal')] }, async (req) => {
    const q = z.object({ fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), sedeId: z.string().uuid().optional() }).parse(req.query)
    const op = req.operador!
    const todos = veTodosLosLocalesEn(op, 'nuevo_pedido') || veTodosLosLocalesEn(op, 'ordenes')
    const sede = todos ? (q.sedeId ?? null) : op.sedeId
    const { rows } = await pool.query<{ numero: string; cobrado: number }>(
      `select o.numero, coalesce(sum(c.monto) filter (where not c.anulado), 0)::float8 as cobrado
         from orders o left join cobros c on c.order_id = o.id
        where o.tenant_id = $1 and o.fecha_entrega = $2 and ($3::uuid is null or o.sede_id = $3)
        group by o.numero`,
      [req.tenantId, q.fecha, sede]
    )
    return Object.fromEntries(rows.map((r) => [r.numero, r.cobrado]))
  })

  // Lo que la pantalla de venta necesita para habilitar Boleta/Factura en este local.
  // Deshacer una entrega marcada por error (0067): solo Administración, con motivo. El pedido vuelve a «listo», el stock
  // regresa como devolución (trigger de la 0065) y los cobros y el comprobante no se tocan: si hay uno vigente se avisa.
  app.post(
    '/api/dashboard/orders/:numero/deshacer-entrega',
    { preHandler: [verificarJwtOperador, exigirPerfil('administracion')] },
    async (req, reply) => {
      const { numero } = z.object({ numero: z.string().min(1).max(40) }).parse(req.params)
      const { motivo } = z.object({ motivo: z.string().trim().min(3, 'Escribe el motivo').max(300) }).parse(req.body)
      const r = await withTenantTx(contextoTx(req), async (c) => {
        const o = (await c.query(`select id, estado from orders where tenant_id = $1 and numero = $2 for update`, [req.tenantId, numero])).rows[0]
        if (!o) return { codigo: 404, cuerpo: { error: 'PEDIDO_NO_ENCONTRADO' } }
        if (o.estado !== 'delivered') return { codigo: 409, cuerpo: { error: 'PEDIDO_NO_ENTREGADO', detalle: 'Solo se puede deshacer la entrega de un pedido entregado.' } }
        await c.query(
          `insert into orders_entregas_deshechas (tenant_id, order_id, motivo, deshecho_por) values ($1, $2, $3, $4)`,
          [req.tenantId, o.id, motivo, req.operador!.id]
        )
        await c.query(`update orders set estado = 'out_for_delivery', actualizado_en = now() where id = $1`, [o.id])
        // Las entregas (parciales o completa) de la D2 quedan deshechas: el stock ya lo devolvió el trigger.
        await olvidarEntregasAlDeshacer(c, o.id, motivo, req.operador!.id)
        const comp = (
          await c.query(
            `select serie, correlativo, estado from comprobantes
              where order_id = $1 and estado in ('pendiente_envio','en_proceso','aceptado','aceptado_con_observaciones')
              order by creado_en desc limit 1`,
            [o.id]
          )
        ).rows[0]
        return {
          codigo: 200,
          cuerpo: {
            numero,
            estado: 'out_for_delivery',
            comprobanteVigente: comp ? { numero: `${comp.serie}-${String(comp.correlativo).padStart(8, '0')}`, estado: comp.estado } : null,
            aviso: comp ? 'El comprobante sigue vigente. Si la venta no se hizo, emite una nota de crédito.' : null,
          },
        }
      }).catch((err: { code?: string; message?: string }) => {
        if (err.code === '42501') return { codigo: 403, cuerpo: { error: 'SOLO_ADMINISTRACION', detalle: err.message } }
        throw err
      })
      return reply.code(r.codigo).send(r.cuerpo)
    }
  )

  app.get('/api/dashboard/caja/documentos', { preHandler: puedeArmarPedidos }, async (req) => {
    const q = z.object({ sedeId: z.string().uuid().optional() }).parse(req.query)
    const sedeId = veTodosLosLocalesEn(req.operador!, 'nuevo_pedido') ? (q.sedeId ?? null) : req.operador!.sedeId
    const [tienda, delivery, horarios] = await Promise.all([
      mifactConfigurado(sedeId, 'tienda'),
      mifactConfigurado(sedeId, 'delivery'),
      // El horario del local, para que el recojo solo ofrezca horas en que está abierto.
      sedeId ? horariosDeSede(pool, sedeId) : [],
    ])
    return { tienda, delivery, horarios }
  })

  // «Comprobante pendiente · Reintentar»: vuelve a emitir (o reintenta el envío que quedó pendiente) desde la venta.
  app.post('/api/dashboard/orders/:numero/comprobante', { preHandler: puedeArmarPedidos }, async (req, reply) => {
    const { numero } = z.object({ numero: z.string().min(1).max(30) }).parse(req.params)
    const body = z.object({ tipo: z.enum(['boleta', 'factura']), comprobanteId: z.string().uuid().nullish() }).parse(req.body)
    // Una cuenta de un solo local solo reintenta ventas de su local.
    const { rows } = await pool.query<{ sede_id: string | null }>(`select sede_id from orders where numero = $1 and tenant_id = $2`, [numero, req.tenantId])
    if (!rows[0]) return reply.code(404).send({ error: 'PEDIDO_NO_ENCONTRADO' })
    if (!veTodosLosLocalesEn(req.operador!, 'nuevo_pedido') && rows[0].sede_id !== req.operador!.sedeId)
      return reply.code(403).send({ error: 'OTRO_LOCAL' })
    if (body.comprobanteId) {
      try {
        return { estado: 'emitido', comprobante: await reintentarEnvio(pool, req.tenantId, body.comprobanteId) }
      } catch (err) {
        if (err instanceof ComprobanteError) return { estado: 'pendiente', codigo: err.codigo, mensaje: err.message, comprobanteId: body.comprobanteId }
        throw err
      }
    }
    return emitirAlRegistrar(req.tenantId, numero, body.tipo, req.operador!.id)
  })

  app.get(
    '/api/dashboard/orders/:numero/comprobante.pdf',
    { preHandler: puedeArmarPedidos },
    async (req, reply) => {
      const { numero } = z.object({ numero: z.string().min(1) }).parse(req.params)
      // `formato=ticket` (80 mm) o `ticket58`: el ticket de venta interna para la impresora de caja.
      const { formato } = z.object({ formato: z.enum(['a4', 'ticket', 'ticket58']).default('a4') }).parse(req.query)
      const pdf = await withTenantTx(contextoTx(req), (client) =>
        formato === 'a4' ? generarComprobantePdf(client, req.tenantId, numero) : generarTicketPdf(client, req.tenantId, numero, formato === 'ticket58' ? 58 : 80)
      )
      if (!pdf) return reply.code(404).send({ error: 'PEDIDO_NO_ENCONTRADO' })
      reply.header('Content-Type', 'application/pdf')
      reply.header('Content-Disposition', `inline; filename="comprobante-${numero}.pdf"`)
      return reply.send(pdf)
    }
  )
}
