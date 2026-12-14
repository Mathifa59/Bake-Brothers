import { minutosDelDia, horaCanonica } from './horaPedido.js'
import { esDomingoISO, type LineaDemanda, type LineaVitrina, type ProducidoDia } from './planProduccion.js'

/**
 * «Qué sale hoy» (Fase 2, D1 punto 3) y el stock del día por destino (punto 2). Lógica pura: la API junta los datos del
 * plan de producción (pedidos, salidas a calle, plan de vitrina y lo producido) y aquí se arma lo que ve el equipo.
 *
 * El destino NO se escribe a mano: sale de dónde viene cada línea.
 *  - mayorista: una orden con canal mayorista;
 *  - ruta:      una salida a calle (Unidades, 0058);
 *  - encargo:   cualquier otro pedido con fecha de entrega;
 *  - vitrina:   el plan fijo de vitrina del local.
 */
export type DestinoSalida = 'vitrina' | 'mayorista' | 'encargo' | 'ruta'

export const NOMBRE_DESTINO: Record<DestinoSalida, string> = {
  vitrina: 'Vitrina',
  mayorista: 'Mayorista',
  encargo: 'Encargo',
  ruta: 'Ruta',
}

export function destinoDeCanal(canal: string | null | undefined): Exclude<DestinoSalida, 'vitrina'> {
  if (canal === 'mayorista') return 'mayorista'
  if (canal === 'calle' || canal === 'ruta') return 'ruta'
  return 'encargo'
}

/** Una fila del plan de vitrina con su hora de salida (0070). */
export interface VitrinaConHora extends LineaVitrina {
  hora?: string | null
}

export interface FilaQueSale {
  /** Texto tal como se registró; null = sin hora. */
  hora: string | null
  /** Minutos desde la medianoche; null = sin hora o no se entiende (va al final, con «Sin hora»). */
  minutos: number | null
  destino: DestinoSalida
  nombre: string
  tamano: string | null
  sabor: string | null
  cantidad: number
  /** Número de pedido (o «Calle · …»); null en la vitrina. */
  pedido: string | null
  cliente: string | null
  /** Ya salió (entregado o salida confirmada). */
  salio: boolean
}

export interface StockDestino {
  clave: string
  productId: string
  nombre: string
  tamano: string | null
  /** Lo marcado como producido hoy; null = todavía no. */
  producido: number | null
  /** Lo que el plan manda producir (por pedido + vitrina). */
  planificado: number
  mayorista: number
  encargo: number
  ruta: number
  /** Lo que el plan fijo de vitrina pide hoy. */
  vitrinaPlan: number
  /** Lo que queda para la tienda: producido (o planificado, si aún no se produjo) − lo comprometido. Nunca negativo. */
  paraTienda: number
}

export interface Faltante {
  clave: string
  nombre: string
  tamano: string | null
  faltan: number
  /** Hora («07:30») del primer compromiso que ya no alcanza; null = ese compromiso no tiene hora. */
  hora: string | null
  texto: string
}

const clave = (productId: string, tamano: string | null) => `p:${productId}|${tamano ?? ''}`
const nombreCompleto = (nombre: string, tamano: string | null) => (tamano ? `${nombre} ${tamano}` : nombre)

const ORDEN_DESTINO: Record<DestinoSalida, number> = { mayorista: 0, ruta: 1, encargo: 2, vitrina: 3 }

export function cantidadVitrinaDelDia(fechaISO: string, v: LineaVitrina): number {
  return esDomingoISO(fechaISO) && v.cantidadDomingo !== null ? v.cantidadDomingo : v.cantidad
}

/** «7:30 am», «4:30 pm»: una sola forma de escribir la hora, venga como venga («07:30», «7:30 am», «19:00»). */
export function horaDeSalida(hora: string | null | undefined): string | null {
  const texto = hora?.trim() || null
  const m = minutosDelDia(texto)
  if (m === null) return texto
  const h24 = Math.floor(m / 60) % 24
  const h = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h}:${String(m % 60).padStart(2, '0')} ${h24 < 12 ? 'am' : 'pm'}`
}

/** Ordena por hora de salida; lo que no tiene hora (o no se entiende) va al final. */
export function compararPorHora(a: { minutos: number | null; destino: DestinoSalida; nombre: string }, b: { minutos: number | null; destino: DestinoSalida; nombre: string }): number {
  if (a.minutos === null && b.minutos !== null) return 1
  if (b.minutos === null && a.minutos !== null) return -1
  return (a.minutos ?? 0) - (b.minutos ?? 0) || ORDEN_DESTINO[a.destino] - ORDEN_DESTINO[b.destino] || a.nombre.localeCompare(b.nombre, 'es')
}

export function armarQueSaleHoy(
  fechaISO: string,
  demanda: readonly LineaDemanda[],
  vitrina: readonly VitrinaConHora[],
  producidos: readonly ProducidoDia[]
): { filas: FilaQueSale[]; stock: StockDestino[] } {
  const filas: FilaQueSale[] = []
  const stock = new Map<string, StockDestino>()
  const fila = (productId: string, nombre: string, tamano: string | null): StockDestino => {
    const k = clave(productId, tamano)
    let s = stock.get(k)
    if (!s) {
      s = { clave: k, productId, nombre, tamano, producido: null, planificado: 0, mayorista: 0, encargo: 0, ruta: 0, vitrinaPlan: 0, paraTienda: 0 }
      stock.set(k, s)
    }
    return s
  }

  for (const d of demanda) {
    if (d.cantidad <= 0) continue
    const destino = destinoDeCanal(d.canal)
    filas.push({
      hora: horaDeSalida(d.hora),
      minutos: minutosDelDia(d.hora),
      destino,
      nombre: d.nombre,
      tamano: d.tamano,
      sabor: d.sabor ?? null,
      cantidad: d.cantidad,
      // Una salida a calle no tiene número de pedido: se muestra con el nombre de la unidad («Venta en la calle»).
      pedido: destino === 'ruta' ? null : d.pedido,
      cliente: d.cliente ?? null,
      salio: d.salio === true,
    })
    if (d.origen === 'producto' && d.productId) {
      const s = fila(d.productId, d.nombre, d.tamano)
      s[destino] += d.cantidad
      s.planificado += d.cantidad
    }
  }

  for (const v of vitrina) {
    const cantidad = cantidadVitrinaDelDia(fechaISO, v)
    if (cantidad <= 0) continue
    filas.push({
      hora: horaDeSalida(v.hora),
      minutos: minutosDelDia(v.hora),
      destino: 'vitrina',
      nombre: v.nombre,
      tamano: v.tamano,
      sabor: null,
      cantidad,
      pedido: null,
      cliente: null,
      salio: false,
    })
    const s = fila(v.productId, v.nombre, v.tamano)
    s.vitrinaPlan += cantidad
    s.planificado += cantidad
  }

  for (const p of producidos) {
    const s = stock.get(clave(p.productId, p.tamano))
    if (s) s.producido = (s.producido ?? 0) + p.cantidadProducida
  }
  for (const s of stock.values()) {
    const base = s.producido ?? s.planificado
    s.paraTienda = Math.max(0, base - s.mayorista - s.encargo - s.ruta)
  }

  filas.sort(compararPorHora)
  const lista = [...stock.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || (a.tamano ?? '').localeCompare(b.tamano ?? '', 'es'))
  return { filas, stock: lista }
}

/**
 * «Faltan N de X para las HH:MM»: cuando lo comprometido (mayoristas, encargos y ruta) supera lo producido. Mientras un
 * producto no se marca como producido no hay aviso (el plan ya manda producir todo lo comprometido). Los compromisos se
 * cubren en orden de hora; la hora del aviso es la del primero que ya no alcanza.
 */
export function calcularFaltantes(demanda: readonly LineaDemanda[], producidos: readonly ProducidoDia[]): Faltante[] {
  const producido = new Map<string, number>()
  for (const p of producidos) producido.set(clave(p.productId, p.tamano), (producido.get(clave(p.productId, p.tamano)) ?? 0) + p.cantidadProducida)

  const compromisos = new Map<string, { nombre: string; tamano: string | null; items: { minutos: number | null; cantidad: number }[] }>()
  for (const d of demanda) {
    if (d.origen !== 'producto' || !d.productId || d.cantidad <= 0) continue
    const k = clave(d.productId, d.tamano)
    if (!producido.has(k)) continue
    const c = compromisos.get(k) ?? { nombre: d.nombre, tamano: d.tamano, items: [] }
    c.items.push({ minutos: minutosDelDia(d.hora), cantidad: d.cantidad })
    compromisos.set(k, c)
  }

  const out: Faltante[] = []
  for (const [k, c] of compromisos) {
    const hecho = producido.get(k) ?? 0
    const total = c.items.reduce((s, i) => s + i.cantidad, 0)
    if (total <= hecho) continue
    c.items.sort((a, b) => (a.minutos ?? Infinity) - (b.minutos ?? Infinity))
    let acumulado = 0
    let primero = c.items[c.items.length - 1]
    for (const i of c.items) {
      acumulado += i.cantidad
      if (acumulado > hecho) {
        primero = i
        break
      }
    }
    const hora = primero.minutos === null ? null : horaCanonica(primero.minutos)
    const faltan = total - hecho
    out.push({
      clave: k,
      nombre: c.nombre,
      tamano: c.tamano,
      faltan,
      hora,
      texto: `Faltan ${faltan} de ${nombreCompleto(c.nombre, c.tamano)} ${hora ? `para las ${horaDeSalida(hora)}` : '(sin hora)'}`,
    })
  }
  return out.sort((a, b) => (a.hora ?? '99:99').localeCompare(b.hora ?? '99:99') || a.nombre.localeCompare(b.nombre, 'es'))
}
