import type pg from 'pg'
import { evaluarCorteOrden, partesLima, type EstadoPedido, type TipoEntrega } from '@bakebrothers/domain'
import {
  findOrCreateClienteSinTelefono,
  findOrCreateCustomer,
  siguienteNumeroDePedido,
  insertarPedido,
  type ClienteInput,
  type OrderItemInsert,
} from '../repositories/ordersRepo.js'
import { validarYValorizarItemsTienda, type ItemTiendaInput } from './pedidosTienda.js'
import { validarItemsCatering, type ItemCateringInput } from './pedidosCatering.js'
import { validarItemsCombo, type ItemComboInput } from './pedidosCombos.js'
import { turnoAbiertoDe } from './caja.js'
import { registrarMovimientoStock } from './movimientosStock.js'

/** Nombre del cliente de mostrador cuando no se identifica a nadie («cliente varios»). */
export const CLIENTE_VARIOS = 'Cliente varios'

export type MedioDeCobro = 'yape' | 'plin' | 'transferencia' | 'tarjeta' | 'efectivo'
export type TipoDocumento = 'interna' | 'boleta' | 'factura'

/** Cliente de la venta: con teléfono se reconoce por él; solo con nombre, por nombre; sin nada, «Cliente varios». */
export interface ClienteDashboardInput {
  nombre?: string | null
  telefono?: string | null
  correo?: string | null
  dni?: string | null
}

export interface CanjeInput {
  destinoId: string
  detalle?: string | null
  motivo: string
}

/**
 * Versión del puente apps/admin → apps/api: un operador arma un pedido a
 * mano (POST /api/dashboard/orders, ver auth/verificarJwtOperador.ts).
 * Reusa exactamente la misma validación/precio que crearPedido.ts (el tool
 * del bot) — mismo criterio de "no dupliques esa lógica" — más una tercera
 * vía nueva, combos, que el bot todavía no expone.
 *
 * Reusar `validarItemsCatering` tal cual significa que el gate "solo verde"
 * también aplica acá, sin excepción para el operador: la regla del
 * semáforo (verde=agendar, amarillo/rojo=consultar/escalar antes de
 * prometer) es una regla de negocio real sobre capacidad y logística, no
 * algo específico de "cuidar al bot" — no se construyó ningún mecanismo de
 * override para esta pantalla. Si en algún momento se necesita que un
 * operador registre una excepción ya aprobada fuera del semáforo estándar,
 * es una decisión aparte, no algo que se decidió acá.
 */

export interface ItemPedidoProducto extends ItemTiendaInput {
  tipo: 'producto'
}
export interface ItemPedidoCatering {
  tipo: 'catering'
  busquedaItem: string
  cantidad: number
}
export interface ItemPedidoCombo extends ItemComboInput {
  tipo: 'combo'
}
export type ItemPedidoDashboardInput = ItemPedidoProducto | ItemPedidoCatering | ItemPedidoCombo

export interface CrearPedidoDashboardInput {
  /** null = «Cliente varios» (mostrador). */
  cliente: ClienteDashboardInput | ClienteInput | null
  tipoEntrega: TipoEntrega
  direccion?: string | null
  distrito?: string | null
  referencia?: string | null
  fechaEntregaISO: string
  /** Instante «actual» para la marca de fuera de corte. Solo lo fijan los tests; en producción es el momento real. */
  ahora?: Date
  horario: string
  items: ItemPedidoDashboardInput[]
  /** Con qué pagó. Solo se usa si `yaPago`: un pedido sin pagar siempre se guarda como «contraentrega» (paga al recoger). */
  metodoPago?: 'yape' | 'plin' | 'transferencia' | 'tarjeta' | 'efectivo' | 'contraentrega'
  // Toggle real de la pantalla: "Sí" → nace en 'paid' (INSERT, no
  // transición — el trigger de la máquina de estados solo corre en
  // UPDATE). "No" → nace en 'confirmed', igual que todo pedido de tienda
  // hoy (ver orderStatus.ts: "confirmed → in_production existe para el
  // pago contra entrega"). payment_pending queda afuera de este toggle a
  // propósito — ese estado es específico del "adelanto prometido" del bot.
  yaPago: boolean
  nota?: string | null
  // Resuelto y autorizado por el caller (la ruta), nunca por el cliente:
  // forzado a la sede del operador si es 'operador', validado si es admin.
  sedeId: string | null
  /** «Se lleva ahora» (venta de mostrador): fecha y hora de ahora, nace entregado y descuenta el stock del local. */
  seLlevaAhora?: boolean
  /** Venta (por defecto) o canje: total 0, sin cobro ni documento, con destino y motivo. */
  canje?: CanjeInput | null
  /** Documento elegido al registrar (venta interna por defecto). La emisión de boleta/factura la hace la ruta, después. */
  tipoDocumento?: TipoDocumento
  /** Quién registra (queda en el cobro y en los movimientos de stock). */
  usuarioId?: string | null
  /** true = la cuenta solo cobra con la caja de su local abierta (perfil Caja). Lo decide la ruta. */
  exigeCajaAbierta?: boolean
}

export type ResultadoCrearPedidoDashboard =
  | {
      ok: true
      numero: string
      orderId: string
      customerId: string
      estado: EstadoPedido
      subtotal: number
      total: number
      tipoPedido: 'venta' | 'canje'
      tipoDocumento: TipoDocumento
      /** Cobro registrado (si se marcó pagado). */
      cobrado: number
      /** El cobro quedó sin turno de caja (no había caja abierta en el local): se avisa. */
      sinTurno: boolean
      /** Salidas de stock que no alcanzaron (el conteo quedó en 0). */
      faltantes: { producto: string; tamano: string | null; faltante: number }[]
    }
  | { ok: false; error: string; detalle?: unknown }

function esProducto(i: ItemPedidoDashboardInput): i is ItemPedidoProducto {
  return i.tipo === 'producto'
}
function esCatering(i: ItemPedidoDashboardInput): i is ItemPedidoCatering {
  return i.tipo === 'catering'
}
function esCombo(i: ItemPedidoDashboardInput): i is ItemPedidoCombo {
  return i.tipo === 'combo'
}

export async function crearPedidoDashboard(
  client: pg.PoolClient,
  tenantId: string,
  input: CrearPedidoDashboardInput
): Promise<ResultadoCrearPedidoDashboard> {
  // Caja cobra con su caja abierta: el cobro queda ligado al turno. Sin caja abierta, Caja no puede cobrar
  // (Administración y los demás sí: el cobro queda sin turno y la respuesta lo avisa).
  const cobraAhora = Boolean(input.yaPago) && !input.canje
  const turnoId = cobraAhora || input.seLlevaAhora ? await turnoAbiertoDe(client, input.sedeId) : null
  if (cobraAhora && input.exigeCajaAbierta && !turnoId) return { ok: false, error: 'CAJA_CERRADA' }

  if (input.items.length === 0) {
    return { ok: false, error: 'SIN_ITEMS' }
  }

  const itemsProducto = input.items.filter(esProducto)
  const itemsCatering: ItemCateringInput[] = input.items.filter(esCatering)
  const itemsCombo = input.items.filter(esCombo)

  const itemsParaInsertar: OrderItemInsert[] = []
  let subtotal = 0

  if (itemsProducto.length > 0) {
    const resultado = await validarYValorizarItemsTienda(client, tenantId, itemsProducto, input.fechaEntregaISO, input.sedeId, Boolean(input.seLlevaAhora))
    if (!resultado.ok) return resultado
    itemsParaInsertar.push(...resultado.items)
    subtotal += resultado.subtotal
  }

  if (itemsCatering.length > 0) {
    const resultado = await validarItemsCatering(client, itemsCatering, input.fechaEntregaISO)
    if (!resultado.ok) return resultado
    itemsParaInsertar.push(...resultado.items)
    // Catering suma 0 al subtotal — sin precio de catálogo, lo cotiza el
    // operador (mismo criterio que crearPedido.ts del bot).
  }

  if (itemsCombo.length > 0) {
    const resultado = await validarItemsCombo(client, tenantId, itemsCombo, 'presencial', input.sedeId, Boolean(input.seLlevaAhora))
    if (!resultado.ok) return resultado
    itemsParaInsertar.push(...resultado.items)
    subtotal += resultado.subtotal
  }

  if (input.tipoEntrega === 'delivery' && (!input.direccion || !input.distrito)) {
    return { ok: false, error: 'DIRECCION_REQUERIDA' }
  }

  const esCanje = Boolean(input.canje)
  const tipoDocumento: TipoDocumento = input.tipoDocumento ?? 'interna'
  const mostrador = Boolean(input.seLlevaAhora)
  if (esCanje) {
    if (tipoDocumento !== 'interna') return { ok: false, error: 'CANJE_SIN_DOCUMENTO' }
    const { rows: destinos } = await client.query<{ requiere_detalle: boolean }>(
      `select requiere_detalle from canje_destinos where id = $1 and tenant_id = $2 and activo`,
      [input.canje!.destinoId, tenantId]
    )
    if (!destinos[0]) return { ok: false, error: 'DESTINO_CANJE_INVALIDO' }
    if (!input.canje!.motivo?.trim()) return { ok: false, error: 'MOTIVO_CANJE_REQUERIDO' }
    if (destinos[0].requiere_detalle && !input.canje!.detalle?.trim()) return { ok: false, error: 'DETALLE_CANJE_REQUERIDO' }
  }
  if (mostrador && input.tipoEntrega !== 'tienda') return { ok: false, error: 'MOSTRADOR_SOLO_TIENDA' }
  // Lo que se lleva ahora sale del local: tiene que estar pagado (o ser un canje).
  if (mostrador && !esCanje && !input.yaPago) return { ok: false, error: 'MOSTRADOR_REQUIERE_PAGO' }
  if (mostrador && !input.sedeId) return { ok: false, error: 'SEDE_REQUERIDA' }

  const { rows: tenantRows } = await client.query<{ codigo_prefijo: string }>(
    `select codigo_prefijo from tenants where id = $1`,
    [tenantId]
  )
  const codigoPrefijo = tenantRows[0]?.codigo_prefijo
  if (!codigoPrefijo) return { ok: false, error: 'TENANT_NO_ENCONTRADO' }

  const yaPago = !esCanje && input.yaPago
  // Mostrador: nace entregado (ya se lo llevó). Si no: pagado o confirmado, como siempre.
  const estado: EstadoPedido = mostrador ? 'delivered' : yaPago ? 'paid' : 'confirmed'
  // Con qué pagó: solo si ya pagó. Sin pagar, paga al recoger («contraentrega»), sin importar lo que llegue en `metodoPago`.
  if (yaPago && (!input.metodoPago || input.metodoPago === 'contraentrega')) return { ok: false, error: 'METODO_PAGO_REQUERIDO' }
  const metodoPago = yaPago ? input.metodoPago! : 'contraentrega'
  // Un canje no se cobra: total 0 (el valor a precio de lista queda en el subtotal y en las líneas).
  const total = esCanje ? 0 : subtotal
  const ahora = input.ahora ?? new Date()
  const lima = partesLima(ahora)
  const fechaEntrega = mostrador ? lima.fecha : input.fechaEntregaISO
  const horario = mostrador
    ? `${((lima.hora + 11) % 12) + 1}:${String(lima.minuto).padStart(2, '0')} ${lima.hora < 12 ? 'am' : 'pm'}`
    : input.horario

  const customerId = await resolverCliente(client, tenantId, input.cliente)
  const numero = await siguienteNumeroDePedido(client, tenantId, codigoPrefijo)

  const orderId = await insertarPedido(
    client,
    tenantId,
    {
      numero,
      customerId,
      canal: 'presencial',
      estado,
      tipoEntrega: input.tipoEntrega,
      sedeId: input.sedeId,
      direccion: input.direccion ?? null,
      distrito: input.tipoEntrega === 'delivery' ? (input.distrito ?? null) : null,
      referencia: input.referencia ?? null,
      fechaEntrega,
      horario,
      nota: input.nota ?? null,
      metodoPago,
      cuponCodigo: null,
      subtotal,
      descuentoCupon: 0,
      delivery: 0,
      total,
      // Un operador ya confirma todo a mano al vender — este flag es
      // exclusivo del bot (ver 0028/pedidosCombos.ts).
      requiereConfirmarCombo: false,
      // «Nuevo pedido» de un operador NO se bloquea por el corte: solo se MARCA si es para mañana y se registró desde las
      // 11:00 p. m. (un pedido para hoy no es «fuera de corte»: lo valida quien lo toma).
      fueraDeCorte: !mostrador && evaluarCorteOrden(ahora, fechaEntrega).motivo === 'pasado_el_corte',
    },
    itemsParaInsertar
  )

  // Venta de mostrador (0068): no es un encargo — no va a Órdenes → Encargos, ni al plan de producción, ni a agendados.
  if (mostrador) await client.query(`update orders set es_mostrador = true where id = $1`, [orderId])

  // Documento y canje (0063): solo se escriben cuando no son los valores por defecto.
  if (esCanje) {
    await client.query(
      `update orders set tipo_pedido = 'canje', metodo_pago = null, canje_destino_id = $2, canje_destino_detalle = $3, canje_motivo = $4
        where id = $1`,
      [orderId, input.canje!.destinoId, input.canje!.detalle?.trim() || null, input.canje!.motivo.trim()]
    )
  } else if (tipoDocumento !== 'interna') {
    await client.query(`update orders set tipo_documento = $2 where id = $1`, [orderId, tipoDocumento])
  }

  // Cobro: una venta pagada deja su cobro (uno, por el total). Un canje no se cobra.
  let cobrado = 0
  if (yaPago && total > 0) {
    await client.query(
      `insert into cobros (tenant_id, order_id, medio, monto, creado_por, caja_turno_id)
       values ($1, $2, $3, $4, (select id from usuarios_dashboard where id::text = $5::text), $6)`,
      [tenantId, orderId, metodoPago, total, input.usuarioId ?? null, turnoId]
    )
    cobrado = total
  }

  // Stock: lo que se lleva ahora (venta o canje) sale del local en este momento, solo donde hay conteo.
  // Los encargos para otro día se descuentan con las reservas (Entrega C), no aquí.
  const faltantes: { producto: string; tamano: string | null; faltante: number }[] = []
  if (mostrador && input.sedeId) {
    for (const linea of await lineasDeStock(client, itemsParaInsertar)) {
      const m = await registrarMovimientoStock(client, {
        sedeId: input.sedeId,
        productId: linea.productId,
        productSizeId: linea.sizeId,
        tipo: esCanje ? 'canje' : 'venta',
        cantidad: -linea.cantidad,
        orderId,
        cajaTurnoId: turnoId,
        usuarioId: input.usuarioId ?? null,
      })
      if (m?.faltante) faltantes.push({ producto: linea.nombre, tamano: linea.tamano, faltante: m.faltante })
    }
  }

  return {
    ok: true,
    numero,
    orderId,
    customerId,
    estado,
    subtotal,
    total,
    tipoPedido: esCanje ? 'canje' : 'venta',
    tipoDocumento: esCanje ? 'interna' : tipoDocumento,
    cobrado,
    sinTurno: cobrado > 0 && !turnoId,
    faltantes,
  }
}

async function resolverCliente(client: pg.PoolClient, tenantId: string, c: CrearPedidoDashboardInput['cliente']): Promise<string> {
  const nombre = c?.nombre?.trim() || ''
  const telefono = c?.telefono?.trim() || ''
  if (telefono) return findOrCreateCustomer(client, tenantId, { nombre: nombre || CLIENTE_VARIOS, telefono, correo: c?.correo ?? null, dni: c?.dni ?? null })
  return findOrCreateClienteSinTelefono(client, tenantId, nombre || CLIENTE_VARIOS)
}

/** Qué sale del stock por las líneas de un pedido: productos (con su tamaño) y la composición fija de los combos. */
async function lineasDeStock(
  client: pg.PoolClient,
  items: OrderItemInsert[]
): Promise<{ productId: string; sizeId: string | null; cantidad: number; nombre: string; tamano: string | null }[]> {
  const fuera: { productId: string; sizeId: string | null; cantidad: number; nombre: string; tamano: string | null }[] = []
  for (const it of items) {
    if (it.productId) {
      let sizeId: string | null = null
      if (it.tamano) {
        const { rows } = await client.query<{ id: string }>(`select id from product_sizes where product_id = $1 and tamano = $2 limit 1`, [it.productId, it.tamano])
        sizeId = rows[0]?.id ?? null
      }
      fuera.push({ productId: it.productId, sizeId, cantidad: it.cantidad, nombre: it.nombreProducto, tamano: it.tamano ?? null })
    } else if (it.comboId) {
      const { rows } = await client.query<{ product_id: string; product_size_id: string | null; cantidad: number; nombre: string; tamano: string | null }>(
        // Un combo que admite cambios no aporta su composición: lo elegido viene como línea de producto.
        `select ci.product_id, ci.product_size_id, ci.cantidad, p.nombre, ps.tamano
           from combo_items ci join combos co on co.id = ci.combo_id and not co.permite_cambios
           join products p on p.id = ci.product_id left join product_sizes ps on ps.id = ci.product_size_id
          where ci.combo_id = $1`,
        [it.comboId]
      )
      for (const c of rows)
        fuera.push({ productId: c.product_id, sizeId: c.product_size_id, cantidad: Number(c.cantidad) * it.cantidad, nombre: c.nombre, tamano: c.tamano })
    }
  }
  return fuera
}
