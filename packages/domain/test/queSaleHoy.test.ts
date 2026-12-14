import { describe, expect, it } from 'vitest'
import { armarQueSaleHoy, calcularFaltantes, destinoDeCanal, type LineaDemanda, type VitrinaConHora } from '../src/index.js'

const MIX = 'prod-mix'
const EMP = 'prod-emp'
const LUNES = '2032-04-12'
const DOMINGO = '2032-04-11'

const linea = (cantidad: number, hora: string | null, canal: string, pedido: string, extra: Partial<LineaDemanda> = {}): LineaDemanda => ({
  origen: 'producto',
  productId: MIX,
  nombre: 'Caja Mix',
  tamano: null,
  cantidad,
  hora,
  canal,
  pedido,
  cliente: `Cliente ${pedido}`,
  area: 'empaque',
  ...extra,
})

const vitrina = (cantidad: number, hora: string | null, extra: Partial<VitrinaConHora> = {}): VitrinaConHora => ({
  productId: MIX,
  nombre: 'Caja Mix',
  tamano: null,
  cantidad,
  cantidadDomingo: null,
  area: 'empaque',
  hora,
  ...extra,
})

describe('destino de cada salida', () => {
  it('sale del canal: mayorista, calle = ruta, el resto encargo', () => {
    expect(destinoDeCanal('mayorista')).toBe('mayorista')
    expect(destinoDeCanal('calle')).toBe('ruta')
    expect(destinoDeCanal('whatsapp')).toBe('encargo')
    expect(destinoDeCanal('presencial')).toBe('encargo')
    expect(destinoDeCanal(null)).toBe('encargo')
  })
})

describe('Qué sale hoy', () => {
  it('ordena por hora de salida y deja lo que no tiene hora al final', () => {
    const { filas } = armarQueSaleHoy(
      LUNES,
      [
        linea(4, '4:30 pm', 'whatsapp', 'BB-3'),
        linea(30, '7:30 am', 'mayorista', 'BB-1'),
        linea(10, null, 'calle', 'Calle · a'),
        linea(2, 'cuando pueda', 'whatsapp', 'BB-4'),
      ],
      [vitrina(12, '8:40 am')],
      []
    )
    expect(filas.map((f) => [f.hora, f.destino, f.cantidad])).toEqual([
      ['7:30 am', 'mayorista', 30],
      ['8:40 am', 'vitrina', 12],
      ['4:30 pm', 'encargo', 4],
      [null, 'ruta', 10],
      ['cuando pueda', 'encargo', 2],
    ])
    expect(filas[0]).toMatchObject({ pedido: 'BB-1', cliente: 'Cliente BB-1' })
    expect(filas[1]).toMatchObject({ pedido: null, cliente: null })
  })

  it('separa el stock por destino y calcula lo que queda para la tienda', () => {
    const demanda = [linea(30, '7:30 am', 'mayorista', 'BB-1'), linea(4, '4:30 pm', 'whatsapp', 'BB-2'), linea(10, '9:00 am', 'calle', 'Calle')]
    const sinProducir = armarQueSaleHoy(LUNES, demanda, [vitrina(12, null)], [])
    expect(sinProducir.stock).toEqual([
      expect.objectContaining({ productId: MIX, producido: null, planificado: 56, mayorista: 30, encargo: 4, ruta: 10, vitrinaPlan: 12, paraTienda: 12 }),
    ])
    // Producido de menos: lo que queda para la tienda no baja de 0.
    const corto = armarQueSaleHoy(LUNES, demanda, [vitrina(12, null)], [{ productId: MIX, tamano: null, cantidadProducida: 40 }])
    expect(corto.stock[0]).toMatchObject({ producido: 40, paraTienda: 0 })
    const sobra = armarQueSaleHoy(LUNES, demanda, [vitrina(12, null)], [{ productId: MIX, tamano: null, cantidadProducida: 60 }])
    expect(sobra.stock[0]).toMatchObject({ producido: 60, paraTienda: 16 })
  })

  it('la vitrina del domingo usa su cantidad del domingo; 0 no sale', () => {
    const { filas } = armarQueSaleHoy(DOMINGO, [], [vitrina(12, null, { cantidadDomingo: 0 }), vitrina(5, '9:00 am', { productId: EMP, nombre: 'Empanada de Carne', cantidadDomingo: 8 })], [])
    expect(filas).toEqual([expect.objectContaining({ nombre: 'Empanada de Carne', cantidad: 8, destino: 'vitrina' })])
  })

  it('el catering sale en la lista pero no entra al stock por producto', () => {
    const { filas, stock } = armarQueSaleHoy(
      LUNES,
      [{ origen: 'catering', cateringItemId: 'c1', nombre: 'Mini empanadas', tamano: null, sabor: 'Carne', cantidad: 50, hora: '11:00 am', canal: 'whatsapp', pedido: 'BB-9', area: 'empanaderia' }],
      [],
      []
    )
    expect(filas[0]).toMatchObject({ destino: 'encargo', sabor: 'Carne', cantidad: 50 })
    expect(stock).toEqual([])
  })
})

describe('Faltan N de X para las HH:MM', () => {
  const demanda = [linea(30, '7:30 am', 'mayorista', 'BB-1'), linea(10, '10:00 am', 'calle', 'Calle'), linea(4, '4:30 pm', 'whatsapp', 'BB-2')]

  it('sin producir todavía no avisa', () => {
    expect(calcularFaltantes(demanda, [])).toEqual([])
  })

  it('si lo producido no cubre lo comprometido, avisa con la hora del primero que no alcanza', () => {
    expect(calcularFaltantes(demanda, [{ productId: MIX, tamano: null, cantidadProducida: 35 }])).toEqual([
      expect.objectContaining({ faltan: 9, hora: '10:00', texto: 'Faltan 9 de Caja Mix para las 10:00 am' }),
    ])
    expect(calcularFaltantes(demanda, [{ productId: MIX, tamano: null, cantidadProducida: 20 }])[0]).toMatchObject({ faltan: 24, hora: '07:30' })
  })

  it('alcanza justo: sin aviso', () => {
    expect(calcularFaltantes(demanda, [{ productId: MIX, tamano: null, cantidadProducida: 44 }])).toEqual([])
  })

  it('si el compromiso que no alcanza no tiene hora, lo dice', () => {
    const sinHora = [linea(5, null, 'whatsapp', 'BB-7')]
    expect(calcularFaltantes(sinHora, [{ productId: MIX, tamano: null, cantidadProducida: 2 }])[0].texto).toBe('Faltan 3 de Caja Mix (sin hora)')
  })

  it('cada tamaño se cuenta aparte', () => {
    const d = [linea(3, '9:00 am', 'whatsapp', 'BB-1', { tamano: 'Familiar' }), linea(3, '9:00 am', 'whatsapp', 'BB-2', { tamano: 'Individual' })]
    const f = calcularFaltantes(d, [{ productId: MIX, tamano: 'Familiar', cantidadProducida: 1 }])
    expect(f).toEqual([expect.objectContaining({ tamano: 'Familiar', faltan: 2, texto: 'Faltan 2 de Caja Mix Familiar para las 9:00 am' })])
  })
})

describe('horaDeSalida: una sola forma de escribir la hora', () => {
  it('normaliza «07:30», «19:00» y «7:30 am»; deja el texto que no se entiende y null', async () => {
    const { horaDeSalida } = await import('../src/queSaleHoy.js')
    expect(horaDeSalida('07:30')).toBe('7:30 am')
    expect(horaDeSalida('19:00')).toBe('7:00 pm')
    expect(horaDeSalida('7:30 am')).toBe('7:30 am')
    expect(horaDeSalida('12:15')).toBe('12:15 pm')
    expect(horaDeSalida('temprano')).toBe('temprano')
    expect(horaDeSalida(null)).toBeNull()
  })
})

describe('lo que ya salió se marca, no se esconde', () => {
  it('un pedido entregado o una salida confirmada viene con salio = true; una ruta se muestra sin número', async () => {
    const { armarQueSaleHoy } = await import('../src/queSaleHoy.js')
    const base = { origen: 'producto' as const, productId: 'p1', nombre: 'Caja Mix', tamano: null, area: null }
    const r = armarQueSaleHoy('2026-12-14', [
      { ...base, cantidad: 5, hora: '07:30', canal: 'mayorista', pedido: 'BB-1', salio: true },
      { ...base, cantidad: 3, hora: '9:00 am', canal: 'calle', pedido: 'Calle · abc', cliente: 'Venta en la calle' },
    ], [], [])
    expect(r.filas.map((f) => [f.hora, f.salio, f.pedido, f.cliente])).toEqual([
      ['7:30 am', true, 'BB-1', null],
      ['9:00 am', false, null, 'Venta en la calle'],
    ])
  })
})
