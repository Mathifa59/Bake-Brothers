import type pg from 'pg'
import type { Consultor } from '../db.js'
import { minutosDelDia } from '@bakebrothers/domain'
import { registrarMovimientoStock } from './movimientosStock.js'

/**
 * Reservas de encargos (0065, Entrega C punto 6).
 *
 * Al cargar la producción del día se aparta, de lo producido, lo de cada encargo de esa fecha y local con un
 * movimiento `reserva` ligado a su pedido. Para vender (y para el bot) queda `stock.cantidad − stock.reservado`.
 * Entregar el encargo convierte la reserva en venta y anularlo la libera: eso lo hace la base (trigger de 0065), venga
 * de donde venga el cambio de estado.
 *
 * Solo se reservan los encargos que todavía no salieron (confirmado, pagado, en preparación, listo). Se reservan en el
 * orden de su hora de entrega; si lo producido no alcanza para todos, los últimos quedan sin reservar (y la pantalla lo
 * dice). Reservar dos veces no duplica: cada pedido solo recibe lo que le falta.
 */

const ESTADOS_RESERVABLES = ['confirmed', 'paid', 'in_production', 'out_for_delivery']

export interface Sku {
  sedeId: string
  productId: string
  sizeId: string | null
}

interface EncargoPendiente {
  /** El pedido (encargo u orden de mayorista); null = una salida a calle. */
  orderId: string | null
  /** La salida a calle (Fase 2): se reserva igual que un encargo, con destino «ruta». */
  salidaId: string | null
  numero: string
  hora: string | null
  falta: number
  destino: 'mayorista' | 'ruta' | null
}

/**
 * Lo comprometido del día y local para este producto, con lo que todavía le falta reservar: los pedidos (encargos y
 * órdenes de mayoristas) y, desde la Fase 2, las salidas a calle planificadas.
 */
async function encargosPendientes(client: pg.PoolClient, fechaISO: string, sku: Sku): Promise<EncargoPendiente[]> {
  const { rows } = await client.query<{ order_id: string; numero: string; hora: string | null; canal: string; pide: number; reservado: number }>(
    // Lo que pide = lo pedido menos lo que ya salió por el pedido (entregas parciales, Fase 2 · D2).
    `select o.id as order_id, o.numero, o.horario_entrega as hora, o.canal,
            (l.cantidad - coalesce((select -sum(m.cantidad) from stock_movimientos m
                       where m.order_id = o.id
                         and (m.tipo in ('venta','canje') or (m.tipo = 'devolucion' and m.referencia_tipo is null))
                         and m.product_id = l.product_id and m.product_size_id is not distinct from l.product_size_id), 0))::int as pide,
            coalesce((select sum(m.cantidad) from stock_movimientos m
                       where m.order_id = o.id and m.tipo in ('reserva','liberacion')
                         and m.product_id = l.product_id and m.product_size_id is not distinct from l.product_size_id), 0)::int as reservado
       from orders o
       cross join lateral pedido_lineas_stock(o.id) l
      where o.fecha_entrega = $1 and o.sede_id = $2 and o.estado = any($3)
        and l.product_id = $4 and l.product_size_id is not distinct from $5`,
    [fechaISO, sku.sedeId, ESTADOS_RESERVABLES, sku.productId, sku.sizeId]
  )
  const { rows: calle } = await client.query<{ salida_id: string; hora: string | null; pide: number; reservado: number }>(
    `select s.id as salida_id, s.hora_salida as hora, si.cantidad::int as pide,
            coalesce((select sum(m.cantidad) from stock_movimientos m
                       where m.referencia_tipo = 'salida_unidad' and m.referencia_id = s.id and m.tipo in ('reserva','liberacion')
                         and m.product_id = si.product_id and m.product_size_id is not distinct from si.product_size_id), 0)::int as reservado
       from salidas_unidad s
       join salidas_unidad_items si on si.salida_id = s.id
      where s.fecha = $1 and s.sede_id = $2 and s.estado = 'planificada'
        and si.product_id = $3 and si.product_size_id is not distinct from $4`,
    [fechaISO, sku.sedeId, sku.productId, sku.sizeId]
  )
  const todos: EncargoPendiente[] = [
    ...rows.map((r) => ({
      orderId: r.order_id,
      salidaId: null,
      numero: r.numero,
      hora: r.hora,
      falta: r.pide - r.reservado,
      destino: r.canal === 'mayorista' ? ('mayorista' as const) : null,
    })),
    ...calle.map((r) => ({
      orderId: null,
      salidaId: r.salida_id,
      numero: `Calle · ${r.salida_id.slice(0, 8)}`,
      hora: r.hora,
      falta: r.pide - r.reservado,
      destino: 'ruta' as const,
    })),
  ]
  return todos
    .filter((r) => r.falta > 0)
    .sort((a, b) => (minutosDelDia(a.hora ?? '') ?? 9999) - (minutosDelDia(b.hora ?? '') ?? 9999) || a.numero.localeCompare(b.numero))
}

/**
 * Libera todo lo apartado para una salida a calle (Fase 2): al confirmar que salió (lo que sale lo descuenta el traslado),
 * al anularla o al editarla (se vuelve a reservar al marcar lo producido).
 */
export async function liberarReservaSalida(client: pg.PoolClient, salidaId: string, motivo: string, usuarioId: string | null): Promise<void> {
  const { rows } = await client.query<{ sede_id: string; product_id: string; product_size_id: string | null; reservado: number }>(
    `select sede_id, product_id, product_size_id, sum(cantidad)::int as reservado
       from stock_movimientos
      where referencia_tipo = 'salida_unidad' and referencia_id = $1 and tipo in ('reserva', 'liberacion')
      group by sede_id, product_id, product_size_id
     having sum(cantidad) > 0`,
    [salidaId]
  )
  for (const r of rows) {
    await registrarMovimientoStock(client, {
      sedeId: r.sede_id,
      productId: r.product_id,
      productSizeId: r.product_size_id,
      tipo: 'liberacion',
      cantidad: -r.reservado,
      destino: 'ruta',
      referenciaTipo: 'salida_unidad',
      referenciaId: salidaId,
      motivo,
      usuarioId,
    })
  }
}

/** Lo que se puede apartar o vender ahora: saldo − reservado (null = la fila no lleva conteo). */
async function libre(client: pg.PoolClient, sku: Sku): Promise<number | null> {
  const { rows } = await client.query<{ cantidad: number | null; reservado: number }>(
    `select cantidad, reservado from stock where sede_id = $1 and product_id = $2 and product_size_id is not distinct from $3`,
    [sku.sedeId, sku.productId, sku.sizeId]
  )
  const f = rows[0]
  if (!f || f.cantidad === null) return null
  return Math.max(0, Number(f.cantidad) - Number(f.reservado))
}

export interface ResultadoReservar {
  reservados: { numero: string; cantidad: number }[]
  /** Encargos que quedaron sin reservar (o a medias) porque lo producido no alcanzó. */
  sinReservar: { numero: string; falta: number }[]
}

/** Aparta lo de cada encargo del día con lo que hay libre en stock. */
export async function reservarEncargos(client: pg.PoolClient, fechaISO: string, sku: Sku, usuarioId: string | null): Promise<ResultadoReservar> {
  const res: ResultadoReservar = { reservados: [], sinReservar: [] }
  let disponible = await libre(client, sku)
  if (disponible === null) return res
  for (const e of await encargosPendientes(client, fechaISO, sku)) {
    const n = Math.min(e.falta, disponible)
    if (n > 0) {
      await registrarMovimientoStock(client, {
        ...sku,
        productSizeId: sku.sizeId,
        tipo: 'reserva',
        cantidad: n,
        orderId: e.orderId,
        referenciaTipo: e.salidaId ? 'salida_unidad' : null,
        referenciaId: e.salidaId,
        destino: e.destino,
        motivo: e.salidaId ? 'salida a calle del día' : 'encargo del día',
        usuarioId,
      })
      disponible -= n
      res.reservados.push({ numero: e.numero, cantidad: n })
    }
    if (n < e.falta) res.sinReservar.push({ numero: e.numero, falta: e.falta - n })
  }
  return res
}

/**
 * Una salida a calle planificada que se crea o se edita DESPUÉS de marcar lo producido del día: se reserva en ese
 * momento (sin esperar a que se vuelva a marcar), así lo suyo no queda libre para la vitrina. Solo para los productos
 * que ya tienen algo marcado como producido ese día en ese local; si no, se reservará al marcarlo.
 */
export async function reservarSalidaSiYaSeProdujo(client: pg.PoolClient, salidaId: string, usuarioId: string | null): Promise<void> {
  const { rows } = await client.query<{ fecha: string; sede_id: string; product_id: string; product_size_id: string | null }>(
    `select distinct to_char(s.fecha, 'YYYY-MM-DD') as fecha, s.sede_id, si.product_id, si.product_size_id
       from salidas_unidad s
       join salidas_unidad_items si on si.salida_id = s.id
       join produccion_dia pd on pd.fecha = s.fecha and pd.sede_id = s.sede_id and pd.product_id = si.product_id
                             and pd.product_size_id is not distinct from si.product_size_id and pd.cantidad_producida > 0
      where s.id = $1 and s.estado = 'planificada'`,
    [salidaId]
  )
  for (const r of rows) await reservarEncargos(client, r.fecha, { sedeId: r.sede_id, productId: r.product_id, sizeId: r.product_size_id }, usuarioId)
}

export interface EstadoReservaSku {
  productId: string
  sizeId: string | null
  /** Conteo del local (null = sin conteo). */
  saldo: number | null
  /** Apartado para los encargos de ESTE día (pedidos de la fecha + ajustes hechos sobre su producción). */
  reservadosDelDia: number
  /** Para vender ahora: saldo − todo lo reservado (de cualquier día). null = sin conteo. */
  paraVender: number | null
  /** Lo apartado del día por destino (Fase 2). Los ajustes de «Ajustar» cuentan como encargo. */
  porDestino: { mayorista: number; encargo: number; ruta: number }
}

/** Producidos · reservados · para vender, por producto del día en un local. */
export async function estadoReservasDelDia(client: Consultor, fechaISO: string, sedeId: string): Promise<EstadoReservaSku[]> {
  const { rows } = await client.query(
    `with movs as (
       select m.product_id, m.product_size_id, m.cantidad,
              case when su.id is not null then 'ruta' when o.canal = 'mayorista' then 'mayorista' else 'encargo' end as destino
         from stock_movimientos m
         left join orders o on o.id = m.order_id
         left join produccion_dia pd on m.referencia_tipo = 'produccion' and pd.id = m.referencia_id
         left join salidas_unidad su on m.referencia_tipo = 'salida_unidad' and su.id = m.referencia_id
        where m.sede_id = $2 and m.tipo in ('reserva', 'liberacion') and (o.fecha_entrega = $1 or pd.fecha = $1 or su.fecha = $1)),
     skus as (
       select product_id, product_size_id from produccion_dia where fecha = $1 and sede_id = $2
       union
       select product_id, product_size_id from movs)
     select k.product_id, k.product_size_id, s.cantidad, coalesce(s.reservado, 0) as reservado,
            coalesce((select sum(v.cantidad) from movs v
                       where v.product_id = k.product_id and v.product_size_id is not distinct from k.product_size_id), 0)::int as del_dia,
            coalesce((select jsonb_object_agg(x.destino, x.n) from (
                        select v.destino, sum(v.cantidad)::int as n from movs v
                         where v.product_id = k.product_id and v.product_size_id is not distinct from k.product_size_id
                         group by v.destino) x), '{}'::jsonb) as por_destino
       from skus k
       left join stock s on s.sede_id = $2 and s.product_id = k.product_id and s.product_size_id is not distinct from k.product_size_id`,
    [fechaISO, sedeId]
  )
  return rows.map((r) => ({
    productId: r.product_id,
    sizeId: r.product_size_id,
    saldo: r.cantidad === null ? null : Number(r.cantidad),
    reservadosDelDia: Math.max(0, Number(r.del_dia)),
    paraVender: r.cantidad === null ? null : Math.max(0, Number(r.cantidad) - Number(r.reservado)),
    porDestino: {
      mayorista: Math.max(0, Number(r.por_destino?.mayorista ?? 0)),
      encargo: Math.max(0, Number(r.por_destino?.encargo ?? 0)),
      ruta: Math.max(0, Number(r.por_destino?.ruta ?? 0)),
    },
  }))
}

export type ResultadoAjuste =
  | { ok: true; reservadosDelDia: number; paraVender: number | null }
  | { ok: false; error: 'NO_PRODUCIDO' | 'SIN_CONTEO' | 'NO_ALCANZA'; detalle?: Record<string, unknown> }

/**
 * «Ajustar»: deja lo reservado del día en `nueva` («hoy separo 18, no 20»), con motivo. Queda como movimiento
 * `reserva` o `liberacion` ligado a la producción de ese día. Solo después de marcar lo producido.
 */
export async function ajustarReserva(
  client: pg.PoolClient,
  input: { fechaISO: string; sku: Sku; nueva: number; motivo: string; usuarioId: string | null }
): Promise<ResultadoAjuste> {
  const { sku } = input
  const { rows: prod } = await client.query<{ id: string }>(
    `select id from produccion_dia where fecha = $1 and sede_id = $2 and product_id = $3 and product_size_id is not distinct from $4`,
    [input.fechaISO, sku.sedeId, sku.productId, sku.sizeId]
  )
  if (!prod[0]) return { ok: false, error: 'NO_PRODUCIDO' }
  const estado = (await estadoReservasDelDia(client, input.fechaISO, sku.sedeId)).find(
    (e) => e.productId === sku.productId && e.sizeId === sku.sizeId
  )
  if (!estado || estado.saldo === null) return { ok: false, error: 'SIN_CONTEO' }
  const delta = input.nueva - estado.reservadosDelDia
  if (delta > 0 && delta > (estado.paraVender ?? 0)) {
    return { ok: false, error: 'NO_ALCANZA', detalle: { paraVender: estado.paraVender } }
  }
  if (delta !== 0) {
    await registrarMovimientoStock(client, {
      sedeId: sku.sedeId,
      productId: sku.productId,
      productSizeId: sku.sizeId,
      tipo: delta > 0 ? 'reserva' : 'liberacion',
      cantidad: delta,
      motivo: input.motivo,
      referenciaTipo: 'produccion',
      referenciaId: prod[0].id,
      usuarioId: input.usuarioId,
    })
  }
  const despues = (await estadoReservasDelDia(client, input.fechaISO, sku.sedeId)).find(
    (e) => e.productId === sku.productId && e.sizeId === sku.sizeId
  )
  return { ok: true, reservadosDelDia: despues?.reservadosDelDia ?? input.nueva, paraVender: despues?.paraVender ?? null }
}
