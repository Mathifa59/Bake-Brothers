import type pg from 'pg'
import { faltanteEnTraslado, validarRecepcion } from '@bakebrothers/domain'
import type { Consultor } from '../db.js'
import { registrarMovimientoStock } from './movimientosStock.js'
import { turnoAbiertoDe } from './caja.js'

/**
 * Fase 2 · D3 — traslados entre locales (0072). Un traslado NO es venta: no tiene cobro y no aparece en ventas.
 *   · Enviar: sale del local de origen como `traslado_salida` (ligado al turno de caja abierto de ese local, si hay).
 *   · Recibir: el local de destino confirma lo que llegó y entra como `traslado_entrada`. Si llegó menos, la diferencia
 *     queda en la línea como «faltante en traslado» y la recepción lleva nota (también lo exige la base).
 *   · Anular (solo mientras no se recibe, con motivo): lo enviado vuelve al origen como `devolucion`.
 * Como todo movimiento de stock, solo cambia el conteo donde la fila lleva conteo (0062).
 * Todo se valida ANTES de escribir: un error devuelve `ok: false` y la transacción no deja nada a medias.
 */

type Resultado<T> = ({ ok: true } & T) | { ok: false; error: string; detalle?: unknown }

export interface LineaTrasladoVista {
  id: string
  productId: string
  productSizeId: string | null
  producto: string
  tamano: string | null
  cantidadEnviada: number
  cantidadRecibida: number | null
  faltante: number
}

export interface TrasladoVista {
  id: string
  numero: number
  estado: 'enviado' | 'recibido' | 'anulado'
  sedeOrigenId: string
  sedeOrigen: string | null
  sedeDestinoId: string
  sedeDestino: string | null
  nota: string | null
  enviadoPor: string | null
  enviadoEn: string
  recibidoPor: string | null
  recibidoEn: string | null
  notaRecepcion: string | null
  anuladoPor: string | null
  anuladoEn: string | null
  motivoAnulacion: string | null
  faltante: number
  lineas: LineaTrasladoVista[]
}

const iso = (d: unknown): string | null => (d ? new Date(d as string).toISOString() : null)

/**
 * Traslados que tocan un local (como origen o destino) o todos (`sedeId` null, Administración). `pendientes`: solo los
 * enviados sin recibir. Si no, los de los últimos `dias` días más los que siguen sin recibir.
 */
export async function listarTraslados(
  db: Consultor,
  f: { sedeId: string | null; pendientes?: boolean; dias?: number; limite?: number }
): Promise<TrasladoVista[]> {
  const { rows } = await db.query(
    `select t.*, so.nombre as sede_origen, sd.nombre as sede_destino,
            coalesce(ue.nombre, ue.usuario) as enviado_por_nombre,
            coalesce(ur.nombre, ur.usuario) as recibido_por_nombre,
            coalesce(ua.nombre, ua.usuario) as anulado_por_nombre
       from traslados t
       left join sedes so on so.id = t.sede_origen_id
       left join sedes sd on sd.id = t.sede_destino_id
       left join usuarios_dashboard ue on ue.id = t.enviado_por
       left join usuarios_dashboard ur on ur.id = t.recibido_por
       left join usuarios_dashboard ua on ua.id = t.anulado_por
      where ($1::uuid is null or t.sede_origen_id = $1 or t.sede_destino_id = $1)
        and (case when $2::boolean then t.estado = 'enviado'
                  else (t.estado = 'enviado' or t.enviado_en >= now() - make_interval(days => $3::int)) end)
      order by (t.estado = 'enviado') desc, t.enviado_en desc
      limit $4`,
    [f.sedeId, f.pendientes ?? false, f.dias ?? 14, f.limite ?? 100]
  )
  if (rows.length === 0) return []
  const { rows: items } = await db.query(
    `select * from traslados_items where traslado_id = any($1::uuid[]) order by nombre_producto, tamano nulls first`,
    [rows.map((r) => r.id)]
  )
  return rows.map((t) => {
    const lineas = items
      .filter((i) => i.traslado_id === t.id)
      .map((i) => {
        const linea = { cantidadEnviada: Number(i.cantidad_enviada), cantidadRecibida: i.cantidad_recibida === null ? null : Number(i.cantidad_recibida) }
        return {
          id: i.id,
          productId: i.product_id,
          productSizeId: i.product_size_id,
          producto: i.nombre_producto,
          tamano: i.tamano,
          ...linea,
          faltante: faltanteEnTraslado(linea),
        }
      })
    return {
      id: t.id,
      numero: Number(t.numero),
      estado: t.estado,
      sedeOrigenId: t.sede_origen_id,
      sedeOrigen: t.sede_origen ?? null,
      sedeDestinoId: t.sede_destino_id,
      sedeDestino: t.sede_destino ?? null,
      nota: t.nota,
      enviadoPor: t.enviado_por_nombre ?? null,
      enviadoEn: iso(t.enviado_en)!,
      recibidoPor: t.recibido_por_nombre ?? null,
      recibidoEn: iso(t.recibido_en),
      notaRecepcion: t.nota_recepcion,
      anuladoPor: t.anulado_por_nombre ?? null,
      anuladoEn: iso(t.anulado_en),
      motivoAnulacion: t.motivo_anulacion,
      faltante: lineas.reduce((a, l) => a + l.faltante, 0),
      lineas,
    }
  })
}

export interface ItemTrasladoEntrada {
  productId: string
  productSizeId: string | null
  cantidad: number
}

export async function crearTraslado(
  db: pg.PoolClient,
  d: { tenantId: string; sedeOrigenId: string; sedeDestinoId: string; nota: string | null; items: ItemTrasladoEntrada[]; usuarioId: string }
): Promise<Resultado<{ id: string; numero: number }>> {
  if (d.sedeOrigenId === d.sedeDestinoId) return { ok: false, error: 'MISMO_LOCAL', detalle: 'El traslado va a otro local.' }
  if (d.items.length === 0) return { ok: false, error: 'SIN_PRODUCTOS', detalle: 'Agrega al menos un producto.' }
  const { rows: sedes } = await db.query(`select id from sedes where id = any($1::uuid[]) and activo`, [[d.sedeOrigenId, d.sedeDestinoId]])
  if (sedes.length !== 2) return { ok: false, error: 'SEDE_NO_VALIDA', detalle: 'Uno de los locales no existe o está inactivo.' }

  const vistos = new Set<string>()
  const resueltos: { productId: string; sizeId: string | null; nombre: string; tamano: string | null; cantidad: number }[] = []
  for (const it of d.items) {
    if (!Number.isInteger(it.cantidad) || it.cantidad < 1 || it.cantidad > 5000)
      return { ok: false, error: 'CANTIDAD_INVALIDA', detalle: 'Las cantidades van de 1 a 5000.' }
    const clave = `${it.productId}:${it.productSizeId ?? ''}`
    if (vistos.has(clave)) return { ok: false, error: 'PRODUCTO_REPETIDO', detalle: 'Un producto con el mismo tamaño aparece dos veces.' }
    vistos.add(clave)
    const { rows } = await db.query(
      `select p.nombre, ps.tamano from products p left join product_sizes ps on ps.id = $2 and ps.product_id = p.id where p.id = $1`,
      [it.productId, it.productSizeId]
    )
    if (!rows[0]) return { ok: false, error: 'PRODUCTO_NO_ENCONTRADO', detalle: 'Hay un producto que no existe.' }
    if (it.productSizeId && !rows[0].tamano) return { ok: false, error: 'TAMANO_NO_ES_DEL_PRODUCTO', detalle: `Un tamaño no es de «${rows[0].nombre}».` }
    resueltos.push({ productId: it.productId, sizeId: it.productSizeId, nombre: rows[0].nombre, tamano: rows[0].tamano ?? null, cantidad: it.cantidad })
  }

  const { rows } = await db.query(
    `insert into traslados (tenant_id, sede_origen_id, sede_destino_id, nota, enviado_por)
     values ($1, $2, $3, $4, (select id from usuarios_dashboard where id::text = $5::text))
     returning id, numero`,
    [d.tenantId, d.sedeOrigenId, d.sedeDestinoId, d.nota?.trim() || null, d.usuarioId]
  )
  const id = rows[0].id as string
  const turno = await turnoAbiertoDe(db, d.sedeOrigenId)
  for (const r of resueltos) {
    await db.query(
      `insert into traslados_items (traslado_id, product_id, product_size_id, nombre_producto, tamano, cantidad_enviada) values ($1, $2, $3, $4, $5, $6)`,
      [id, r.productId, r.sizeId, r.nombre, r.tamano, r.cantidad]
    )
    await registrarMovimientoStock(db, {
      sedeId: d.sedeOrigenId,
      productId: r.productId,
      productSizeId: r.sizeId,
      tipo: 'traslado_salida',
      cantidad: -r.cantidad,
      referenciaTipo: 'traslado',
      referenciaId: id,
      cajaTurnoId: turno,
      usuarioId: d.usuarioId,
    })
  }
  return { ok: true, id, numero: Number(rows[0].numero) }
}

async function leerParaCambiar(db: pg.PoolClient, id: string) {
  const { rows } = await db.query(`select * from traslados where id = $1 for update`, [id])
  return rows[0] ?? null
}

export async function recibirTraslado(
  db: pg.PoolClient,
  d: { id: string; sedeForzada: string | null; lineas: { itemId: string; cantidadRecibida: number }[]; nota: string | null; usuarioId: string }
): Promise<Resultado<{ faltante: number }>> {
  const t = await leerParaCambiar(db, d.id)
  if (!t) return { ok: false, error: 'TRASLADO_NO_ENCONTRADO' }
  if (d.sedeForzada && t.sede_destino_id !== d.sedeForzada)
    return { ok: false, error: 'OTRO_LOCAL', detalle: 'Solo el local que recibe confirma lo que llegó.' }
  if (t.estado !== 'enviado') return { ok: false, error: 'TRASLADO_CERRADO', detalle: t.estado === 'recibido' ? 'Este traslado ya se recibió.' : 'Este traslado está anulado.' }

  const { rows: items } = await db.query(`select * from traslados_items where traslado_id = $1 order by nombre_producto`, [d.id])
  const dadas = new Map(d.lineas.map((l) => [l.itemId, l.cantidadRecibida]))
  for (const l of d.lineas) if (!items.some((i) => i.id === l.itemId)) return { ok: false, error: 'LINEA_NO_ES_DEL_TRASLADO' }
  const lineas = items.map((i) => ({ cantidadEnviada: Number(i.cantidad_enviada), cantidadRecibida: dadas.get(i.id) }))
  const problema = validarRecepcion(lineas, d.nota)
  if (problema) {
    const detalle: Record<string, string> = {
      falta_linea: 'Confirma cuánto llegó de cada producto.',
      cantidad_no_valida: 'Las cantidades tienen que ser números enteros desde 0.',
      recibe_mas_de_lo_enviado: 'No puede llegar más de lo que se envió.',
      falta_nota: 'Llegó menos de lo enviado: escribe qué pasó.',
    }
    return { ok: false, error: problema.tipo === 'falta_nota' ? 'NOTA_REQUERIDA' : 'CANTIDAD_INVALIDA', detalle: detalle[problema.tipo] }
  }

  const turno = await turnoAbiertoDe(db, t.sede_destino_id)
  let faltante = 0
  for (const i of items) {
    const recibida = dadas.get(i.id)!
    faltante += Number(i.cantidad_enviada) - recibida
    await db.query(`update traslados_items set cantidad_recibida = $2 where id = $1`, [i.id, recibida])
    await registrarMovimientoStock(db, {
      sedeId: t.sede_destino_id,
      productId: i.product_id,
      productSizeId: i.product_size_id,
      tipo: 'traslado_entrada',
      cantidad: recibida,
      referenciaTipo: 'traslado',
      referenciaId: d.id,
      cajaTurnoId: turno,
      usuarioId: d.usuarioId,
    })
  }
  await db.query(
    `update traslados set estado = 'recibido', recibido_en = now(), nota_recepcion = $2,
            recibido_por = (select id from usuarios_dashboard where id::text = $3::text)
      where id = $1`,
    [d.id, d.nota?.trim() || null, d.usuarioId]
  )
  return { ok: true, faltante }
}

export async function anularTraslado(
  db: pg.PoolClient,
  d: { id: string; sedeForzada: string | null; motivo: string; usuarioId: string }
): Promise<Resultado<object>> {
  const t = await leerParaCambiar(db, d.id)
  if (!t) return { ok: false, error: 'TRASLADO_NO_ENCONTRADO' }
  if (d.sedeForzada && t.sede_origen_id !== d.sedeForzada)
    return { ok: false, error: 'OTRO_LOCAL', detalle: 'Solo el local que envió (o Administración) anula un traslado.' }
  if (t.estado !== 'enviado')
    return { ok: false, error: 'TRASLADO_CERRADO', detalle: t.estado === 'recibido' ? 'Un traslado recibido no se anula: registra otro de vuelta.' : 'Ya está anulado.' }
  if (d.motivo.trim().length < 3) return { ok: false, error: 'MOTIVO_REQUERIDO', detalle: 'Escribe por qué se anula.' }

  const { rows: items } = await db.query(`select * from traslados_items where traslado_id = $1`, [d.id])
  const turno = await turnoAbiertoDe(db, t.sede_origen_id)
  for (const i of items)
    await registrarMovimientoStock(db, {
      sedeId: t.sede_origen_id,
      productId: i.product_id,
      productSizeId: i.product_size_id,
      tipo: 'devolucion',
      cantidad: Number(i.cantidad_enviada),
      motivo: 'se anuló el traslado',
      referenciaTipo: 'traslado',
      referenciaId: d.id,
      cajaTurnoId: turno,
      usuarioId: d.usuarioId,
    })
  await db.query(
    `update traslados set estado = 'anulado', anulado_en = now(), motivo_anulacion = $2,
            anulado_por = (select id from usuarios_dashboard where id::text = $3::text)
      where id = $1`,
    [d.id, d.motivo.trim(), d.usuarioId]
  )
  return { ok: true }
}
