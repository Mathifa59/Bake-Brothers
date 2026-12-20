import type pg from 'pg'
import {
  calcularLiquidacion,
  cobradoPorMedio,
  enRuta,
  totalVentaRuta,
  validarLiquidacion,
  type MedioRuta,
  type VehiculoRuta,
} from '@bakebrothers/domain'
import type { Consultor } from '../db.js'
import { registrarMovimientoStock } from './movimientosStock.js'
import { turnoAbiertoDe } from './caja.js'

/**
 * Fase 2 · D3 — la ruta (0072), construida sobre la «Salida a calle» de la 0058.
 *   · Lo que va en la ruta ya salió del local (`traslado_salida`, al confirmar la salida). Vender en la ruta NO mueve el
 *     stock del local: solo baja lo que todavía va en la ruta.
 *   · Cada venta toma el precio de la lista Calle (precios internos de la unidad) y lo congela. Sin precio cargado no se
 *     vende: se avisa para que Administración lo cargue (nunca se vende a 0 en silencio).
 *   · Liquidar (al volver): devuelto (vuelve al stock del local donde hay conteo) y perdido con motivo, por línea;
 *     cargado − vendido − devuelto − perdido = diferencia (≠ 0 → nota); efectivo esperado (ventas en efectivo) frente al
 *     entregado (≠ → nota). El efectivo entregado entra a la caja ABIERTA del local como ingreso «liquidación de ruta»;
 *     sin caja abierta no se liquida. Yape, Plin, transferencia y tarjeta quedan aparte.
 * Todo se valida ANTES de escribir: un error devuelve `ok: false` y no deja nada a medias.
 */

type Resultado<T> = ({ ok: true } & T) | { ok: false; error: string; detalle?: unknown }

const iso = (d: unknown): string | null => (d ? new Date(d as string).toISOString() : null)
const fechaISO = (d: unknown): string => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10))
const centimos = (n: unknown): number => Math.round(Number(n ?? 0) * 100)
const soles = (c: number): number => c / 100

export interface LineaRutaVista {
  id: string
  productId: string
  productSizeId: string | null
  producto: string
  tamano: string | null
  cargado: number
  vendido: number
  devuelto: number
  perdido: number
  motivoPerdida: string | null
  enRuta: number
  /** Precio de la lista Calle hoy (para vender); null = sin precio cargado. */
  precioCalle: number | null
}

export interface VentaRutaVista {
  id: string
  itemId: string
  producto: string
  cantidad: number
  precioUnitario: number
  total: number
  medio: MedioRuta
  creadoEn: string
  por: string | null
  anulada: boolean
  motivoAnulacion: string | null
}

export interface RutaVista {
  id: string
  unidadId: string
  unidad: string
  sedeId: string
  sede: string | null
  fecha: string
  horaSalida: string | null
  responsableId: string | null
  responsable: string | null
  vehiculo: VehiculoRuta | null
  salioEn: string | null
  liquidadaEn: string | null
  liquidadaPor: string | null
  diferenciaUnidades: number | null
  notaDiferencia: string | null
  efectivoEsperado: number | null
  efectivoEntregado: number | null
  notaEfectivo: string | null
  lineas: LineaRutaVista[]
  ventas: VentaRutaVista[]
  cobrado: Record<MedioRuta, number>
  totalVendido: number
}

/** Arma las rutas (salidas que ya salieron) con sus líneas, ventas y lo cobrado. */
async function armar(db: Consultor, salidas: Record<string, unknown>[]): Promise<RutaVista[]> {
  if (salidas.length === 0) return []
  const ids = salidas.map((s) => s.id as string)
  const [{ rows: items }, { rows: ventas }] = await Promise.all([
    db.query(
      `select i.*, pi.precio as precio_calle
         from salidas_unidad_items i
         join salidas_unidad s on s.id = i.salida_id
         left join precios_internos pi on pi.unidad_id = s.unidad_id and pi.product_id = i.product_id
                                      and pi.product_size_id is not distinct from i.product_size_id
        where i.salida_id = any($1::uuid[])
        order by i.nombre_producto, i.tamano nulls first`,
      [ids]
    ),
    db.query(
      `select v.*, i.nombre_producto, i.tamano, coalesce(u.nombre, u.usuario) as por
         from ventas_ruta v
         join salidas_unidad_items i on i.id = v.item_id
         left join usuarios_dashboard u on u.id = v.creado_por
        where v.salida_id = any($1::uuid[])
        order by v.creado_en desc`,
      [ids]
    ),
  ])
  return salidas.map((s) => {
    const misVentas = ventas.filter((v) => v.salida_id === s.id)
    const vendidoPor = new Map<string, number>()
    for (const v of misVentas) if (!v.anulada_en) vendidoPor.set(v.item_id, (vendidoPor.get(v.item_id) ?? 0) + Number(v.cantidad))
    const lineas = items
      .filter((i) => i.salida_id === s.id)
      .map((i) => {
        const l = {
          cargado: Number(i.cantidad_salio ?? 0),
          vendido: vendidoPor.get(i.id) ?? 0,
          devuelto: Number(i.cantidad_devuelta ?? 0),
          perdido: Number(i.cantidad_perdida ?? 0),
        }
        return {
          id: i.id,
          productId: i.product_id,
          productSizeId: i.product_size_id,
          producto: i.nombre_producto,
          tamano: i.tamano,
          ...l,
          motivoPerdida: i.motivo_perdida ?? null,
          enRuta: enRuta(l),
          precioCalle: i.precio_calle === null || i.precio_calle === undefined ? null : Number(i.precio_calle),
        }
      })
    const ventasVista: VentaRutaVista[] = misVentas.map((v) => ({
      id: v.id,
      itemId: v.item_id,
      producto: v.tamano ? `${v.nombre_producto} · ${v.tamano}` : v.nombre_producto,
      cantidad: Number(v.cantidad),
      precioUnitario: Number(v.precio_unitario),
      total: Number(v.total),
      medio: v.medio,
      creadoEn: iso(v.creado_en)!,
      por: v.por ?? null,
      anulada: !!v.anulada_en,
      motivoAnulacion: v.motivo_anulacion ?? null,
    }))
    const cobrado = cobradoPorMedio(ventasVista)
    return {
      id: s.id as string,
      unidadId: s.unidad_id as string,
      unidad: s.unidad as string,
      sedeId: s.sede_id as string,
      sede: (s.sede as string) ?? null,
      fecha: fechaISO(s.fecha),
      horaSalida: (s.hora_salida as string) ?? null,
      responsableId: (s.responsable_id as string) ?? null,
      responsable: (s.responsable_nombre as string) ?? (s.responsable_cuenta as string) ?? null,
      vehiculo: (s.vehiculo as VehiculoRuta) ?? null,
      salioEn: iso(s.salio_en),
      liquidadaEn: iso(s.liquidada_en),
      liquidadaPor: (s.liquidada_por_nombre as string) ?? null,
      diferenciaUnidades: s.diferencia_unidades === null || s.diferencia_unidades === undefined ? null : Number(s.diferencia_unidades),
      notaDiferencia: (s.nota_diferencia as string) ?? null,
      efectivoEsperado: s.efectivo_esperado === null || s.efectivo_esperado === undefined ? null : Number(s.efectivo_esperado),
      efectivoEntregado: s.efectivo_entregado === null || s.efectivo_entregado === undefined ? null : Number(s.efectivo_entregado),
      notaEfectivo: (s.nota_efectivo as string) ?? null,
      lineas,
      ventas: ventasVista,
      cobrado,
      totalVendido: soles(ventasVista.filter((v) => !v.anulada).reduce((a, v) => a + centimos(v.total), 0)),
    }
  })
}

const SELECT_SALIDA = `
  select s.*, u.nombre as unidad, se.nombre as sede,
         coalesce(r.nombre, r.usuario) as responsable_cuenta,
         coalesce(l.nombre, l.usuario) as liquidada_por_nombre
    from salidas_unidad s
    join unidades_negocio u on u.id = s.unidad_id
    left join sedes se on se.id = s.sede_id
    left join usuarios_dashboard r on r.id = s.responsable_id
    left join usuarios_dashboard l on l.id = s.liquidada_por`

/** Rutas en curso (salieron y no se liquidaron, de cualquier día) y las liquidadas hoy, de un local o de todos. */
export async function listarRutas(db: Consultor, f: { sedeId: string | null; hoy: string }): Promise<{ enCurso: RutaVista[]; liquidadasHoy: RutaVista[] }> {
  const { rows } = await db.query(
    `${SELECT_SALIDA}
      where s.estado = 'salio'
        and ($1::uuid is null or s.sede_id = $1)
        and (s.liquidada_en is null or (s.liquidada_en at time zone 'America/Lima')::date = $2::date)
      order by s.liquidada_en nulls first, s.fecha, s.salio_en`,
    [f.sedeId, f.hoy]
  )
  const rutas = await armar(db, rows)
  return { enCurso: rutas.filter((r) => !r.liquidadaEn), liquidadasHoy: rutas.filter((r) => r.liquidadaEn) }
}

export async function leerRuta(db: Consultor, id: string): Promise<RutaVista | null> {
  const { rows } = await db.query(`${SELECT_SALIDA} where s.id = $1`, [id])
  if (!rows[0]) return null
  return (await armar(db, rows))[0]
}

/** Historial de liquidaciones (Administración): por fecha de liquidación (Lima), local y persona que llevó la ruta. */
export async function historialLiquidaciones(db: Consultor, f: { desde: string; hasta: string; sedeId: string | null; persona: string | null }): Promise<RutaVista[]> {
  const persona = f.persona?.trim() ? `%${f.persona.trim()}%` : null
  const { rows } = await db.query(
    `${SELECT_SALIDA}
      where s.liquidada_en is not null
        and (s.liquidada_en at time zone 'America/Lima')::date between $1::date and $2::date
        and ($3::uuid is null or s.sede_id = $3)
        and ($4::text is null or coalesce(s.responsable_nombre, r.nombre, r.usuario, '') ilike $4)
      order by s.liquidada_en desc
      limit 300`,
    [f.desde, f.hasta, f.sedeId, persona]
  )
  return armar(db, rows)
}

async function salidaParaCambiar(db: pg.PoolClient, id: string, sedeForzada: string | null) {
  const { rows } = await db.query(`select * from salidas_unidad where id = $1 for update`, [id])
  const s = rows[0]
  if (!s) return { error: 'RUTA_NO_ENCONTRADA' as const }
  if (sedeForzada && s.sede_id !== sedeForzada) return { error: 'OTRO_LOCAL' as const }
  if (s.estado !== 'salio') return { error: 'RUTA_NO_SALIO' as const }
  if (s.liquidada_en) return { error: 'RUTA_LIQUIDADA' as const }
  return { s }
}

const MENSAJES: Record<string, string> = {
  RUTA_NO_ENCONTRADA: 'Esa ruta no existe.',
  OTRO_LOCAL: 'Esa ruta sale de otro local.',
  RUTA_NO_SALIO: 'La ruta todavía no salió: confirma primero lo que se cargó.',
  RUTA_LIQUIDADA: 'La ruta ya está liquidada: no se cambia.',
}

export async function registrarVentaRuta(
  db: pg.PoolClient,
  d: { salidaId: string; sedeForzada: string | null; lineas: { itemId: string; cantidad: number }[]; medio: MedioRuta; usuarioId: string }
): Promise<Resultado<{ total: number; ventas: number }>> {
  const r = await salidaParaCambiar(db, d.salidaId, d.sedeForzada)
  if ('error' in r) return { ok: false, error: r.error!, detalle: MENSAJES[r.error!] }
  const ruta = await leerRuta(db, d.salidaId)
  const porId = new Map(ruta!.lineas.map((l) => [l.id, l]))
  const vistos = new Set<string>()
  for (const l of d.lineas) {
    const linea = porId.get(l.itemId)
    if (!linea) return { ok: false, error: 'LINEA_NO_ES_DE_LA_RUTA', detalle: 'Un producto no es de esta ruta.' }
    if (vistos.has(l.itemId)) return { ok: false, error: 'PRODUCTO_REPETIDO', detalle: 'Un producto aparece dos veces.' }
    vistos.add(l.itemId)
    if (!Number.isInteger(l.cantidad) || l.cantidad < 1) return { ok: false, error: 'CANTIDAD_INVALIDA', detalle: 'Las cantidades van desde 1.' }
    if (linea.precioCalle === null)
      return { ok: false, error: 'SIN_PRECIO_CALLE', detalle: `«${linea.producto}» no tiene precio en la lista Calle. Administración lo carga en Unidades → Precios.` }
    if (l.cantidad > linea.enRuta)
      return { ok: false, error: 'NO_ALCANZA', detalle: `De «${linea.producto}» quedan ${linea.enRuta} en la ruta.` }
  }
  let totalC = 0
  for (const l of d.lineas) {
    const linea = porId.get(l.itemId)!
    const total = totalVentaRuta(l.cantidad, linea.precioCalle!)
    totalC += centimos(total)
    await db.query(
      `insert into ventas_ruta (salida_id, item_id, cantidad, precio_unitario, total, medio, creado_por)
       values ($1, $2, $3, $4, $5, $6, (select id from usuarios_dashboard where id::text = $7::text))`,
      [d.salidaId, l.itemId, l.cantidad, linea.precioCalle, total, d.medio, d.usuarioId]
    )
  }
  return { ok: true, total: soles(totalC), ventas: d.lineas.length }
}

export async function anularVentaRuta(
  db: pg.PoolClient,
  d: { ventaId: string; sedeForzada: string | null; motivo: string; usuarioId: string }
): Promise<Resultado<object>> {
  const { rows } = await db.query(`select * from ventas_ruta where id = $1`, [d.ventaId])
  const v = rows[0]
  if (!v) return { ok: false, error: 'VENTA_NO_ENCONTRADA', detalle: 'Esa venta no existe.' }
  const r = await salidaParaCambiar(db, v.salida_id, d.sedeForzada)
  if ('error' in r) return { ok: false, error: r.error!, detalle: MENSAJES[r.error!] }
  if (v.anulada_en) return { ok: false, error: 'VENTA_YA_ANULADA', detalle: 'Esa venta ya está anulada.' }
  if (d.motivo.trim().length < 3) return { ok: false, error: 'MOTIVO_REQUERIDO', detalle: 'Escribe por qué se anula.' }
  await db.query(
    `update ventas_ruta set anulada_en = now(), motivo_anulacion = $2, anulada_por = (select id from usuarios_dashboard where id::text = $3::text) where id = $1`,
    [d.ventaId, d.motivo.trim(), d.usuarioId]
  )
  return { ok: true }
}

export interface DatosLiquidacion {
  salidaId: string
  sedeForzada: string | null
  tenantId: string
  lineas: { itemId: string; devuelto: number; perdido: number; motivoPerdida?: string | null }[]
  efectivoEntregado: number
  notaDiferencia?: string | null
  notaEfectivo?: string | null
  usuarioId: string
}

export async function liquidarRuta(db: pg.PoolClient, d: DatosLiquidacion): Promise<Resultado<{ ruta: RutaVista }>> {
  const r = await salidaParaCambiar(db, d.salidaId, d.sedeForzada)
  if ('error' in r) return { ok: false, error: r.error!, detalle: MENSAJES[r.error!] }
  const s = r.s
  const ruta = (await leerRuta(db, d.salidaId))!
  const dadas = new Map(d.lineas.map((l) => [l.itemId, l]))
  for (const l of d.lineas) if (!ruta.lineas.some((x) => x.id === l.itemId)) return { ok: false, error: 'LINEA_NO_ES_DE_LA_RUTA', detalle: 'Un producto no es de esta ruta.' }
  // Una línea que no se menciona: no volvió nada y no se perdió nada.
  const lineas = ruta.lineas.map((x) => {
    const dada = dadas.get(x.id)
    return {
      id: x.id,
      productId: x.productId,
      productSizeId: x.productSizeId,
      producto: x.producto,
      cargado: x.cargado,
      vendido: x.vendido,
      devueltoAntes: x.devuelto,
      devuelto: dada?.devuelto ?? 0,
      perdido: dada?.perdido ?? 0,
      motivoPerdida: dada?.motivoPerdida?.trim() || null,
    }
  })
  const problema = validarLiquidacion(lineas, ruta.ventas, {
    efectivoEntregado: d.efectivoEntregado,
    notaDiferencia: d.notaDiferencia,
    notaEfectivo: d.notaEfectivo,
  })
  if (problema) {
    const linea = 'indice' in problema ? `«${lineas[problema.indice].producto}»: ` : ''
    const textos: Record<string, string> = {
      cantidad_no_valida: `${linea}las cantidades tienen que ser números enteros desde 0.`,
      devuelve_o_pierde_de_mas: `${linea}lo devuelto y lo perdido no pueden pasar ${'disponible' in problema ? problema.disponible : 0} (lo cargado menos lo vendido).`,
      perdido_sin_motivo: `${linea}escribe el motivo de lo perdido.`,
      efectivo_no_valido: 'El efectivo entregado tiene que ser un monto desde 0.',
      falta_nota_unidades: 'Las unidades no cuadran: escribe qué pasó.',
      falta_nota_efectivo: 'El efectivo no cuadra con lo vendido en efectivo: escribe qué pasó.',
    }
    return { ok: false, error: problema.tipo.toUpperCase(), detalle: textos[problema.tipo] }
  }
  const turno = await turnoAbiertoDe(db, s.sede_id)
  if (!turno) return { ok: false, error: 'CAJA_CERRADA', detalle: 'No hay una caja abierta en el local: ábrela para recibir el efectivo de la ruta.' }

  const liq = calcularLiquidacion(lineas, ruta.ventas, d.efectivoEntregado)
  const { rows: unidad } = await db.query(`select regresa_a_stock from unidades_negocio where id = $1`, [s.unidad_id])
  const regresa = !!unidad[0]?.regresa_a_stock
  for (const l of lineas) {
    await db.query(`update salidas_unidad_items set cantidad_devuelta = $2, cantidad_perdida = $3, motivo_perdida = $4 where id = $1`, [
      l.id,
      l.devuelto,
      l.perdido,
      l.perdido > 0 ? l.motivoPerdida : null,
    ])
    // Lo que vuelve regresa al stock del local (solo la diferencia con lo ya anotado, y solo si la unidad regresa a la tienda).
    const delta = l.devuelto - l.devueltoAntes
    if (regresa && delta !== 0)
      await registrarMovimientoStock(db, {
        sedeId: s.sede_id,
        productId: l.productId,
        productSizeId: l.productSizeId,
        tipo: delta > 0 ? 'devolucion' : 'traslado_salida',
        cantidad: delta,
        destino: 'ruta',
        motivo: delta > 0 ? null : 'corrección de lo que volvió de la ruta',
        referenciaTipo: 'salida_unidad',
        referenciaId: s.id,
        cajaTurnoId: turno,
        usuarioId: d.usuarioId,
      })
  }
  let cajaMovimientoId: string | null = null
  if (centimos(d.efectivoEntregado) > 0) {
    const responsable = ruta.responsable ? ` · ${ruta.responsable}` : ''
    const { rows } = await db.query(
      `insert into caja_movimientos (tenant_id, caja_turno_id, tipo, monto, motivo, creado_por)
       values ($1, $2, 'ingreso', $3, $4, (select id from usuarios_dashboard where id::text = $5::text))
       returning id`,
      [d.tenantId, turno, liq.efectivoEntregado, `Liquidación de ruta${responsable}`.slice(0, 300), d.usuarioId]
    )
    cajaMovimientoId = rows[0].id
  }
  await db.query(
    `update salidas_unidad
        set liquidada_en = now(), liquidada_por = (select id from usuarios_dashboard where id::text = $2::text),
            diferencia_unidades = $3, nota_diferencia = $4, efectivo_esperado = $5, efectivo_entregado = $6,
            nota_efectivo = $7, caja_turno_id = $8, caja_movimiento_id = $9
      where id = $1`,
    [
      s.id,
      d.usuarioId,
      liq.diferenciaUnidades,
      liq.pideNotaUnidades ? d.notaDiferencia!.trim() : null,
      liq.efectivoEsperado,
      liq.efectivoEntregado,
      liq.pideNotaEfectivo ? d.notaEfectivo!.trim() : null,
      turno,
      cajaMovimientoId,
    ]
  )
  return { ok: true, ruta: (await leerRuta(db, s.id))! }
}

/** Quién lleva la ruta y en qué. Se puede cambiar mientras no esté liquidada. */
export async function asignarResponsable(
  db: pg.PoolClient,
  d: { salidaId: string; responsableId: string | null; responsableNombre: string | null; vehiculo: VehiculoRuta | null }
): Promise<Resultado<object>> {
  const { rows } = await db.query(`select estado, liquidada_en from salidas_unidad where id = $1 for update`, [d.salidaId])
  if (!rows[0]) return { ok: false, error: 'RUTA_NO_ENCONTRADA', detalle: MENSAJES.RUTA_NO_ENCONTRADA }
  if (rows[0].liquidada_en) return { ok: false, error: 'RUTA_LIQUIDADA', detalle: MENSAJES.RUTA_LIQUIDADA }
  if (rows[0].estado === 'anulada') return { ok: false, error: 'RUTA_ANULADA', detalle: 'Esa salida está anulada.' }
  let nombre = d.responsableNombre?.trim() || null
  if (d.responsableId) {
    const { rows: u } = await db.query(`select coalesce(nombre, usuario) as nombre from usuarios_dashboard where id = $1 and coalesce(activo, true)`, [d.responsableId])
    if (!u[0]) return { ok: false, error: 'RESPONSABLE_NO_VALIDO', detalle: 'Esa persona no está en el equipo.' }
    nombre = nombre ?? u[0].nombre
  }
  await db.query(`update salidas_unidad set responsable_id = $2, responsable_nombre = $3, vehiculo = $4 where id = $1`, [
    d.salidaId,
    d.responsableId,
    nombre,
    d.vehiculo,
  ])
  return { ok: true }
}
