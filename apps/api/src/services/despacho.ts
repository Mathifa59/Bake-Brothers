import type pg from 'pg'
import {
  ESTADOS_DESPACHABLES,
  esMotivoMerma,
  estadoDespacho,
  fechaLimaISO,
  montoDeEntrega,
  textoMotivoMerma,
  todoEmpacado,
  validarEmpaque,
  validarEntrega,
  type LineaDespacho,
  type MotivoMerma,
} from '@bakebrothers/domain'
import type { Consultor } from '../db.js'
import { registrarMovimientoStock } from './movimientosStock.js'

/**
 * Fase 2 · D2 — empaque y despacho (0071). El pedido no cambia de estado por empacarse ni por una entrega parcial:
 * sigue en «Listo» (out_for_delivery). Cada entrega saca del stock solo lo entregado (venta o canje, ligada al turno de
 * caja abierto) y libera su parte de la reserva; al entregar el resto, el pedido pasa a «Entregado» y el trigger de la
 * 0065/0068 no saca nada más porque ya salió todo.
 */

type Resultado<T> = { ok: true } & T | { ok: false; error: string; detalle?: unknown }

export interface LineaPedidoDespacho extends LineaDespacho {
  id: string
  nombre: string
  tamano: string | null
  sabor: string | null
  precioUnitario: number
  /** null = no mueve stock (catering, o combo con cambios). */
  conStock: boolean
}

export interface PedidoDespacho {
  id: string
  numero: string
  estado: string
  canal: string
  tipoEntrega: string
  fechaEntrega: string
  hora: string | null
  cliente: string | null
  sedeId: string | null
  sede: string | null
  total: number
  /** Lo que falta cobrar (S/): 0 si está pagado, si es canje o si ya se cobró todo. */
  porCobrar: number
  /** Total «por cotizar» (mayoristas sin precio): no hay monto, pero tampoco está cobrado. */
  totalPorCotizar: boolean
  montoEntregado: number
  empacadoEn: string | null
  entregaParcialEn: string | null
  despacho: ReturnType<typeof estadoDespacho>
  lineas: LineaPedidoDespacho[]
  entregas: { id: string; numero: number; monto: number; entregadoEn: string; por: string | null; completa: boolean; nota: string | null }[]
}

/**
 * Lo que falta cobrar de un pedido, para avisar antes de entregarlo. Un pedido «pagado» (pago por adelantado) o un
 * canje no deben nada; si no, es el total menos los cobros vigentes. Una orden con total por cotizar tampoco está
 * cobrada aunque su total sea 0.
 */
export function saldoPorCobrar(p: { estado: string; tipo_pedido?: string | null; total_pendiente?: boolean | null; total: unknown; cobrado: unknown }): {
  porCobrar: number
  totalPorCotizar: boolean
} {
  if (p.estado === 'paid' || p.tipo_pedido === 'canje') return { porCobrar: 0, totalPorCotizar: false }
  const cobrado = Number(p.cobrado ?? 0)
  if (p.total_pendiente) return { porCobrar: 0, totalPorCotizar: cobrado <= 0 }
  const falta = Math.round((Number(p.total) - cobrado) * 100) / 100
  return { porCobrar: falta > 0 ? falta : 0, totalPorCotizar: false }
}

const ESTADOS_LISTA = [...ESTADOS_DESPACHABLES, 'payment_pending']

/**
 * Pedidos para empacar y despachar: los del día en ese local (o todos los locales para quien los ve todos) más los
 * abiertos de otro día que tienen algo pendiente (empacados o con entrega parcial). Las ventas de mostrador no.
 */
export async function listarDespacho(db: Consultor, tenantId: string, fechaISO: string, sedeId: string | null): Promise<PedidoDespacho[]> {
  const { rows: pedidos } = await db.query(
    `select o.id, o.numero, o.estado, o.canal, o.tipo_entrega, o.fecha_entrega::text as fecha_entrega, o.horario_entrega as hora,
            o.sede_id, s.nombre as sede, c.nombre as cliente, o.total, o.monto_entregado, o.empacado_en, o.entrega_parcial_en,
            o.tipo_pedido, o.total_pendiente,
            coalesce((select sum(cb.monto) from cobros cb where cb.order_id = o.id and not cb.anulado), 0) as cobrado
       from orders o
       left join sedes s on s.id = o.sede_id
       left join customers c on c.id = o.customer_id
      where o.tenant_id = $1 and o.estado = any($4) and not o.es_mostrador and o.sede_id is not null
        and ($3::uuid is null or o.sede_id = $3)
        and (o.fecha_entrega = $2 or pedido_abierto_pendiente(o.estado, o.empacado_en, o.entrega_parcial_en))
      order by o.fecha_entrega, o.horario_entrega nulls last, o.numero`,
    [tenantId, fechaISO, sedeId, ESTADOS_LISTA]
  )
  if (pedidos.length === 0) return []
  const ids = pedidos.map((p) => p.id)
  const [{ rows: items }, { rows: entregas }] = await Promise.all([
    db.query(
      `select oi.id, oi.order_id, oi.nombre_producto, oi.tamano, oi.sabor, oi.cantidad, oi.cantidad_empacada, oi.cantidad_entregada,
              oi.precio_unitario, (oi.product_id is not null or (co.id is not null and not co.permite_cambios)) as con_stock
         from order_items oi left join combos co on co.id = oi.combo_id
        where oi.order_id = any($1) order by oi.order_id, oi.id`,
      [ids]
    ),
    db.query(
      `select e.id, e.order_id, e.numero, e.monto, e.entregado_en, e.completa, e.nota, coalesce(u.nombre, u.usuario) as por
         from entregas_pedido e left join usuarios_dashboard u on u.id = e.entregado_por
        where e.order_id = any($1) and e.deshecha_en is null order by e.numero`,
      [ids]
    ),
  ])
  return pedidos.map((p) => ({
    id: p.id,
    numero: p.numero,
    estado: p.estado,
    canal: p.canal,
    tipoEntrega: p.tipo_entrega,
    fechaEntrega: p.fecha_entrega,
    hora: p.hora,
    cliente: p.cliente,
    sedeId: p.sede_id,
    sede: p.sede,
    total: Number(p.total),
    ...saldoPorCobrar(p),
    montoEntregado: Number(p.monto_entregado),
    empacadoEn: p.empacado_en ? new Date(p.empacado_en).toISOString() : null,
    entregaParcialEn: p.entrega_parcial_en ? new Date(p.entrega_parcial_en).toISOString() : null,
    despacho: estadoDespacho({ estado: p.estado, empacadoEn: p.empacado_en, entregaParcialEn: p.entrega_parcial_en }),
    lineas: items
      .filter((i) => i.order_id === p.id)
      .map((i) => ({
        id: i.id,
        nombre: i.nombre_producto,
        tamano: i.tamano,
        sabor: i.sabor ?? null,
        cantidad: i.cantidad,
        cantidadEmpacada: i.cantidad_empacada,
        cantidadEntregada: i.cantidad_entregada,
        precioUnitario: Number(i.precio_unitario),
        conStock: i.con_stock,
      })),
    entregas: entregas
      .filter((e) => e.order_id === p.id)
      .map((e) => ({
        id: e.id,
        numero: e.numero,
        monto: Number(e.monto),
        entregadoEn: new Date(e.entregado_en).toISOString(),
        por: e.por,
        completa: e.completa,
        nota: e.nota,
      })),
  }))
}

interface PedidoBloqueado {
  id: string
  numero: string
  estado: string
  canal: string
  tipo_pedido: string
  sede_id: string | null
  empacado_en: Date | null
  entrega_parcial_en: Date | null
}

async function bloquearPedido(client: pg.PoolClient, tenantId: string, numero: string): Promise<PedidoBloqueado | undefined> {
  const { rows } = await client.query<PedidoBloqueado>(
    `select id, numero, estado, canal, tipo_pedido, sede_id, empacado_en, entrega_parcial_en
       from orders where tenant_id = $1 and numero = $2 for update`,
    [tenantId, numero]
  )
  return rows[0]
}

/** Una cuenta de un solo local solo empaca y despacha pedidos de su local. */
function revisarAcceso(p: PedidoBloqueado, sedeForzada: string | null): string | null {
  if (!p.sede_id) return 'PEDIDO_SIN_LOCAL'
  if (sedeForzada && p.sede_id !== sedeForzada) return 'OTRO_LOCAL'
  if (p.estado === 'payment_pending' || p.estado === 'draft') return 'PEDIDO_POR_PAGAR'
  if (!ESTADOS_DESPACHABLES.includes(p.estado)) return 'PEDIDO_CERRADO'
  return null
}

/** Lleva el pedido a «Listo» pasando por las transiciones válidas (el trigger de la base valida cada paso). */
async function llevarAListo(client: pg.PoolClient, orderId: string, estado: string): Promise<void> {
  const pasos = estado === 'confirmed' || estado === 'paid' ? ['in_production', 'out_for_delivery'] : estado === 'in_production' ? ['out_for_delivery'] : []
  for (const paso of pasos) await client.query(`update orders set estado = $2, actualizado_en = now() where id = $1`, [orderId, paso])
}

async function lineasDelPedido(client: pg.PoolClient, orderId: string) {
  const { rows } = await client.query<{
    id: string
    cantidad: number
    cantidad_empacada: number
    cantidad_entregada: number
    precio_unitario: string
  }>(`select id, cantidad, cantidad_empacada, cantidad_entregada, precio_unitario from order_items where order_id = $1 order by id for update`, [orderId])
  return rows
}

export interface InputEmpaque {
  tenantId: string
  numero: string
  sedeForzada: string | null
  /** Cantidad verificada de cada línea (absoluta). Las líneas que no vienen quedan como estaban. */
  lineas: { itemId: string; cantidad: number }[]
  usuarioId: string
}

export async function registrarEmpaque(client: pg.PoolClient, input: InputEmpaque): Promise<Resultado<{ numero: string; empacado: boolean }>> {
  const p = await bloquearPedido(client, input.tenantId, input.numero)
  if (!p) return { ok: false, error: 'PEDIDO_NO_ENCONTRADO' }
  const problema = revisarAcceso(p, input.sedeForzada)
  if (problema) return { ok: false, error: problema }

  const lineas = await lineasDelPedido(client, p.id)
  const porId = new Map(input.lineas.map((l) => [l.itemId, l.cantidad]))
  if ([...porId.keys()].some((id) => !lineas.some((l) => l.id === id))) return { ok: false, error: 'LINEA_NO_ES_DEL_PEDIDO' }
  const nuevas = lineas.map((l) => porId.get(l.id) ?? l.cantidad_empacada)
  const base: LineaDespacho[] = lineas.map((l) => ({ cantidad: l.cantidad, cantidadEmpacada: l.cantidad_empacada, cantidadEntregada: l.cantidad_entregada }))
  const malo = validarEmpaque(base, nuevas)
  if (malo) return { ok: false, error: 'CANTIDAD_INVALIDA', detalle: malo }

  for (let i = 0; i < lineas.length; i++) {
    if (nuevas[i] !== lineas[i].cantidad_empacada) {
      await client.query(`update order_items set cantidad_empacada = $2 where id = $1`, [lineas[i].id, nuevas[i]])
    }
  }
  const completo = todoEmpacado(base.map((l, i) => ({ ...l, cantidadEmpacada: nuevas[i] })))
  if (completo) {
    await llevarAListo(client, p.id, p.estado)
    await client.query(
      `update orders set empacado_en = coalesce(empacado_en, now()), empacado_por = coalesce(empacado_por, (select id from usuarios_dashboard where id::text = $2::text)), actualizado_en = now() where id = $1`,
      [p.id, input.usuarioId]
    )
  } else if (p.empacado_en) {
    await client.query(`update orders set empacado_en = null, empacado_por = null, actualizado_en = now() where id = $1`, [p.id])
  }
  return { ok: true, numero: p.numero, empacado: completo }
}

/** Lo que mueve en stock cada línea del pedido: un producto (con su tamaño) o la composición fija de un combo. */
async function stockDeLineas(client: pg.PoolClient, itemIds: string[]) {
  const { rows } = await client.query<{ item_id: string; product_id: string; size_id: string | null; factor: number }>(
    `select oi.id as item_id, oi.product_id, ps.id as size_id, 1 as factor
       from order_items oi left join product_sizes ps on ps.product_id = oi.product_id and ps.tamano = oi.tamano
      where oi.id = any($1) and oi.product_id is not null
     union all
     select oi.id, ci.product_id, ci.product_size_id, ci.cantidad
       from order_items oi
       join combos co on co.id = oi.combo_id and not co.permite_cambios
       join combo_items ci on ci.combo_id = oi.combo_id
      where oi.id = any($1)`,
    [itemIds]
  )
  return rows
}

export interface InputEntrega {
  tenantId: string
  numero: string
  sedeForzada: string | null
  /** Lo que se entrega ahora de cada línea. Las líneas que no vienen no se entregan en esta vez. */
  lineas: { itemId: string; cantidad: number }[]
  nota: string | null
  usuarioId: string
}

export async function registrarEntrega(
  client: pg.PoolClient,
  input: InputEntrega
): Promise<Resultado<{ numero: string; entrega: number; completa: boolean; monto: number; faltantes: number }>> {
  const p = await bloquearPedido(client, input.tenantId, input.numero)
  if (!p) return { ok: false, error: 'PEDIDO_NO_ENCONTRADO' }
  const problema = revisarAcceso(p, input.sedeForzada)
  if (problema) return { ok: false, error: problema }

  const lineas = await lineasDelPedido(client, p.id)
  const porId = new Map(input.lineas.map((l) => [l.itemId, l.cantidad]))
  if ([...porId.keys()].some((id) => !lineas.some((l) => l.id === id))) return { ok: false, error: 'LINEA_NO_ES_DEL_PEDIDO' }
  const cant = lineas.map((l) => porId.get(l.id) ?? 0)
  const base: LineaDespacho[] = lineas.map((l) => ({ cantidad: l.cantidad, cantidadEmpacada: l.cantidad_empacada, cantidadEntregada: l.cantidad_entregada }))
  const malo = validarEntrega(base, cant)
  if (malo === 'VACIA') return { ok: false, error: 'ENTREGA_VACIA' }
  if (malo) return { ok: false, error: 'CANTIDAD_INVALIDA', detalle: malo }

  const completa = lineas.every((l, i) => l.cantidad_entregada + cant[i] >= l.cantidad)
  const monto = montoDeEntrega(lineas.map((l) => ({ precioUnitario: Number(l.precio_unitario) })), cant)
  const turno = (await client.query<{ id: string }>(`select id from caja_turnos where sede_id = $1 and cerrado_en is null limit 1`, [p.sede_id])).rows[0]?.id ?? null

  const { rows: ent } = await client.query<{ id: string; numero: number }>(
    `insert into entregas_pedido (tenant_id, order_id, sede_id, numero, monto, completa, nota, entregado_por, caja_turno_id)
     values ($1, $2, $3, coalesce((select max(numero) from entregas_pedido where order_id = $2), 0) + 1, $4, $5, $6,
             (select id from usuarios_dashboard where id::text = $7::text), $8)
     returning id, numero`,
    [input.tenantId, p.id, p.sede_id, monto, completa, input.nota, input.usuarioId, turno]
  )
  const entregaId = ent[0].id

  for (let i = 0; i < lineas.length; i++) {
    if (cant[i] <= 0) continue
    await client.query(`insert into entregas_pedido_items (entrega_id, order_item_id, cantidad) values ($1, $2, $3)`, [entregaId, lineas[i].id, cant[i]])
    await client.query(`update order_items set cantidad_entregada = cantidad_entregada + $2 where id = $1`, [lineas[i].id, cant[i]])
  }

  // Stock: por cada producto que sale, primero se libera su parte de la reserva y después sale como venta (o canje).
  // Un mayorista sin reserva no descuenta la vitrina (se produce contra su orden), igual que el trigger de la 0065.
  let faltantes = 0
  const conCantidad = lineas.map((l, i) => ({ id: l.id, n: cant[i] })).filter((x) => x.n > 0)
  const stock = await stockDeLineas(client, conCantidad.map((x) => x.id))
  const porSku = new Map<string, { productId: string; sizeId: string | null; n: number }>()
  for (const s of stock) {
    const n = (conCantidad.find((x) => x.id === s.item_id)?.n ?? 0) * s.factor
    const clave = `${s.product_id}|${s.size_id ?? ''}`
    const prev = porSku.get(clave)
    if (prev) prev.n += n
    else porSku.set(clave, { productId: s.product_id, sizeId: s.size_id, n })
  }
  for (const sku of porSku.values()) {
    const { rows: r } = await client.query<{ neto: number; hubo: boolean }>(
      `select coalesce(sum(cantidad), 0)::int as neto, coalesce(bool_or(tipo = 'reserva'), false) as hubo
         from stock_movimientos where order_id = $1 and tipo in ('reserva', 'liberacion')
          and product_id = $2 and product_size_id is not distinct from $3`,
      [p.id, sku.productId, sku.sizeId]
    )
    const reservado = r[0]?.neto ?? 0
    const liberar = Math.min(reservado, sku.n)
    if (liberar > 0) {
      await registrarMovimientoStock(client, {
        sedeId: p.sede_id!,
        productId: sku.productId,
        productSizeId: sku.sizeId,
        tipo: 'liberacion',
        cantidad: -liberar,
        motivo: 'entrega del encargo',
        orderId: p.id,
        referenciaTipo: 'entrega',
        referenciaId: entregaId,
        usuarioId: input.usuarioId,
      })
    }
    if (p.canal === 'mayorista' && !r[0]?.hubo) continue
    const mov = await registrarMovimientoStock(client, {
      sedeId: p.sede_id!,
      productId: sku.productId,
      productSizeId: sku.sizeId,
      tipo: p.tipo_pedido === 'canje' ? 'canje' : 'venta',
      cantidad: -sku.n,
      orderId: p.id,
      referenciaTipo: 'entrega',
      referenciaId: entregaId,
      cajaTurnoId: turno,
      usuarioId: input.usuarioId,
    })
    faltantes += mov?.faltante ?? 0
  }

  if (completa) {
    // Pasa a «Entregado»: el trigger de la 0065/0068 libera lo que quede reservado y no saca nada más (ya salió todo).
    await llevarAListo(client, p.id, p.estado)
    await client.query(`update orders set estado = 'delivered', actualizado_en = now() where id = $1`, [p.id])
  } else {
    await llevarAListo(client, p.id, p.estado)
    await client.query(
      `update orders set entrega_parcial_en = coalesce(entrega_parcial_en, now()), monto_entregado = monto_entregado + $2, actualizado_en = now() where id = $1`,
      [p.id, monto]
    )
  }
  if (completa) {
    await client.query(`update orders set monto_entregado = monto_entregado + $2 where id = $1`, [p.id, monto])
  }
  return { ok: true, numero: p.numero, entrega: ent[0].numero, completa, monto, faltantes }
}

/**
 * Deshacer una entrega parcial (solo Administración, con motivo), con el pedido todavía abierto: lo que salió vuelve al
 * stock como devolución, la parte de la reserva que liberó se vuelve a apartar, y la entrega queda marcada como
 * deshecha (no se borra). Para un pedido ya entregado está «Deshacer entrega» (0067), que devuelve todo.
 */
export async function deshacerEntregaParcial(
  client: pg.PoolClient,
  input: { tenantId: string; numero: string; entregaId: string; motivo: string; usuarioId: string }
): Promise<Resultado<{ numero: string }>> {
  const p = await bloquearPedido(client, input.tenantId, input.numero)
  if (!p) return { ok: false, error: 'PEDIDO_NO_ENCONTRADO' }
  if (p.estado === 'delivered') return { ok: false, error: 'PEDIDO_ENTREGADO' }
  const { rows: e } = await client.query<{ id: string; deshecha_en: Date | null; monto: string }>(
    `select id, deshecha_en, monto from entregas_pedido where id = $1 and order_id = $2 for update`,
    [input.entregaId, p.id]
  )
  if (!e[0]) return { ok: false, error: 'ENTREGA_NO_ENCONTRADA' }
  if (e[0].deshecha_en) return { ok: false, error: 'ENTREGA_YA_DESHECHA' }
  const turno = (await client.query<{ id: string }>(`select id from caja_turnos where sede_id = $1 and cerrado_en is null limit 1`, [p.sede_id])).rows[0]?.id ?? null

  // Lo que salió por esta entrega (neto por producto) vuelve; lo que liberó de la reserva se vuelve a apartar.
  const { rows: movs } = await client.query<{ product_id: string; product_size_id: string | null; salio: number; libero: number }>(
    `select product_id, product_size_id,
            coalesce(-sum(cantidad) filter (where tipo in ('venta', 'canje')), 0)::int as salio,
            coalesce(-sum(cantidad) filter (where tipo = 'liberacion'), 0)::int as libero
       from stock_movimientos where referencia_tipo = 'entrega' and referencia_id = $1
      group by product_id, product_size_id`,
    [input.entregaId]
  )
  for (const m of movs) {
    if (m.salio > 0) {
      await registrarMovimientoStock(client, {
        sedeId: p.sede_id!,
        productId: m.product_id,
        productSizeId: m.product_size_id,
        tipo: 'devolucion',
        cantidad: m.salio,
        motivo: 'se deshizo una entrega parcial',
        orderId: p.id,
        cajaTurnoId: turno,
        usuarioId: input.usuarioId,
      })
    }
    if (m.libero > 0) {
      await registrarMovimientoStock(client, {
        sedeId: p.sede_id!,
        productId: m.product_id,
        productSizeId: m.product_size_id,
        tipo: 'reserva',
        cantidad: m.libero,
        motivo: 'se deshizo una entrega parcial',
        orderId: p.id,
        referenciaTipo: 'entrega',
        referenciaId: input.entregaId,
        usuarioId: input.usuarioId,
      })
    }
  }
  await client.query(
    `update order_items oi set cantidad_entregada = oi.cantidad_entregada - ei.cantidad
       from entregas_pedido_items ei where ei.entrega_id = $1 and ei.order_item_id = oi.id`,
    [input.entregaId]
  )
  await client.query(
    `update entregas_pedido set deshecha_en = now(), deshecha_por = (select id from usuarios_dashboard where id::text = $2::text), motivo_deshacer = $3 where id = $1`,
    [input.entregaId, input.usuarioId, input.motivo]
  )
  await client.query(
    `update orders set monto_entregado = greatest(0, monto_entregado - $2),
            entrega_parcial_en = case when exists (select 1 from entregas_pedido where order_id = $1 and deshecha_en is null) then entrega_parcial_en end,
            actualizado_en = now()
      where id = $1`,
    [p.id, Number(e[0].monto)]
  )
  return { ok: true, numero: p.numero }
}

/**
 * Al deshacer la entrega de un pedido entregado (0067): el trigger devuelve el stock; aquí se marcan sus entregas como
 * deshechas y el pedido vuelve a no tener nada entregado.
 */
export async function olvidarEntregasAlDeshacer(client: pg.PoolClient, orderId: string, motivo: string, usuarioId: string): Promise<void> {
  await client.query(
    `update entregas_pedido set deshecha_en = now(), deshecha_por = (select id from usuarios_dashboard where id::text = $2::text), motivo_deshacer = $3
      where order_id = $1 and deshecha_en is null`,
    [orderId, usuarioId, motivo]
  )
  await client.query(`update order_items set cantidad_entregada = 0 where order_id = $1 and cantidad_entregada <> 0`, [orderId])
  await client.query(`update orders set entrega_parcial_en = null, monto_entregado = 0 where id = $1`, [orderId])
}

// ———————————————————————————————————————————————————————————————— merma ————

export interface InputMerma {
  tenantId: string
  sedeId: string
  productId: string
  tamano: string | null
  cantidad: number
  motivo: MotivoMerma
  nota: string | null
  usuarioId: string
}

export async function registrarMerma(client: pg.PoolClient, input: InputMerma): Promise<Resultado<{ id: string; valor: number | null; faltante: number }>> {
  if (!Number.isInteger(input.cantidad) || input.cantidad <= 0) return { ok: false, error: 'CANTIDAD_INVALIDA' }
  if (!esMotivoMerma(input.motivo)) return { ok: false, error: 'MOTIVO_INVALIDO' }
  const texto = textoMotivoMerma(input.motivo, input.nota)
  if (!texto.ok) return { ok: false, error: texto.error }

  const { rows: prod } = await client.query<{ precio: string | null; size_id: string | null }>(
    input.tamano
      ? `select ps.precio::text as precio, ps.id as size_id from product_sizes ps join products p on p.id = ps.product_id
          where ps.product_id = $1 and ps.tamano = $2 and p.tenant_id = $3`
      : `select p.precio_base::text as precio, null::uuid as size_id from products p where p.id = $1 and p.tenant_id = $3 and $2::text is null`,
    [input.productId, input.tamano, input.tenantId]
  )
  if (!prod[0]) return { ok: false, error: input.tamano ? 'TAMANO_NO_ENCONTRADO' : 'PRODUCTO_NO_ENCONTRADO' }

  const [caja, equipo] = await Promise.all([
    client.query<{ id: string }>(`select id from caja_turnos where sede_id = $1 and cerrado_en is null limit 1`, [input.sedeId]),
    client.query<{ id: string }>(`select id from turnos_equipo where sede_id = $1 and cerrado_en is null limit 1`, [input.sedeId]),
  ])
  const valor = prod[0].precio !== null ? Number(prod[0].precio) : null
  const mov = await registrarMovimientoStock(client, {
    sedeId: input.sedeId,
    productId: input.productId,
    productSizeId: prod[0].size_id,
    tipo: 'merma',
    cantidad: -input.cantidad,
    motivo: texto.texto,
    mermaMotivo: input.motivo,
    valorUnitario: valor,
    costoUnitario: null,
    cajaTurnoId: caja.rows[0]?.id ?? null,
    turnoEquipoId: equipo.rows[0]?.id ?? null,
    usuarioId: input.usuarioId,
  })
  if (!mov) return { ok: false, error: 'CANTIDAD_INVALIDA' }
  return { ok: true, id: mov.id, valor: valor === null ? null : Math.round(valor * input.cantidad * 100) / 100, faltante: mov.faltante }
}

/** Merma del día en un local (o en todos), por producto: lo que muestra cada tarjeta del plan. */
export async function mermasDelDia(db: Consultor, fechaISO: string, sedeId: string | null) {
  const { rows } = await db.query<{ product_id: string; tamano: string | null; cantidad: number; valor: string }>(
    `select m.product_id, ps.tamano, (-sum(m.cantidad))::int as cantidad, coalesce(sum(-m.cantidad * m.valor_unitario), 0)::text as valor
       from stock_movimientos m left join product_sizes ps on ps.id = m.product_size_id
      where m.tipo = 'merma' and ($2::uuid is null or m.sede_id = $2)
        and m.creado_en >= ($1::date::timestamp at time zone 'America/Lima')
        and m.creado_en < (($1::date + 1)::timestamp at time zone 'America/Lima')
      group by m.product_id, ps.tamano`,
    [fechaISO, sedeId]
  )
  return rows.map((r) => ({ productId: r.product_id, tamano: r.tamano, cantidad: r.cantidad, valor: Number(r.valor) }))
}

export const hoyLima = () => fechaLimaISO(new Date())
