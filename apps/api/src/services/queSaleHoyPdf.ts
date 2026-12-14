import PDFDocument from 'pdfkit'
import { NOMBRE_DESTINO, type FilaQueSale, type StockDestino } from '@bakebrothers/domain'

/**
 * «Qué sale hoy» en el ticket de 80 mm (o 58 mm), para la revisión de las 8:40: cada salida por hora con su destino y lo
 * que queda para la tienda. Mismo estilo que el cierre de caja.
 */
export interface DatosQueSalePdf {
  sede: string
  fecha: string
  filas: FilaQueSale[]
  stock: StockDestino[]
  faltantes: { texto: string }[]
  impreso: string
}

const nombreCompleto = (f: { nombre: string; tamano: string | null; sabor?: string | null }) =>
  [f.nombre, f.tamano, f.sabor].filter(Boolean).join(' · ')

export async function generarQueSaleHoyPdf(d: DatosQueSalePdf, anchoMm: 58 | 80 = 80): Promise<Buffer> {
  const ancho = (anchoMm / 25.4) * 72
  const m = anchoMm === 58 ? 8 : 12
  const util = ancho - m * 2
  const fs1 = anchoMm === 58 ? 7.5 : 8.5
  const conTienda = d.stock.filter((s) => s.paraTienda > 0 || s.vitrinaPlan > 0)
  const alto = 220 + d.filas.length * 30 + conTienda.length * 14 + d.faltantes.length * 24
  const doc = new PDFDocument({ size: [ancho, alto], margin: m })
  const chunks: Buffer[] = []
  doc.on('data', (c) => chunks.push(c))
  const fin = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))))

  const linea = () => {
    doc.moveDown(0.3)
    doc.moveTo(m, doc.y).lineTo(ancho - m, doc.y).dash(2, { space: 2 }).strokeColor('#000').stroke().undash()
    doc.moveDown(0.4)
  }
  const fila = (izq: string, der: string, negrita = false) => {
    doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs1)
    const y = doc.y
    doc.text(izq, m, y, { width: util - 34 })
    const yFin = doc.y
    doc.text(der, m, y, { width: util, align: 'right' })
    doc.y = Math.max(yFin, doc.y)
  }
  const titulo = (txt: string) => doc.font('Helvetica-Bold').fontSize(fs1).text(txt.toUpperCase(), m, doc.y, { width: util })

  doc.font('Helvetica-Bold').fontSize(fs1 + 3).text('BAKE BROTHERS', m, m, { width: util, align: 'center' })
  doc.font('Helvetica').fontSize(fs1).text(d.sede, { width: util, align: 'center' })
  doc.font('Helvetica-Bold').text('QUÉ SALE HOY', { width: util, align: 'center' })
  doc.font('Helvetica').text(d.fecha.split('-').reverse().join('/'), { width: util, align: 'center' })
  linea()

  if (d.faltantes.length > 0) {
    titulo('Atención')
    for (const f of d.faltantes) doc.font('Helvetica-Bold').fontSize(fs1).text(`! ${f.texto}`, m, doc.y, { width: util })
    linea()
  }

  titulo('Salidas por hora')
  if (d.filas.length === 0) doc.font('Helvetica').fontSize(fs1).text('Nada programado.', m, doc.y, { width: util })
  for (const f of d.filas) {
    const destino = NOMBRE_DESTINO[f.destino].toUpperCase()
    fila(`${f.minutos === null ? 'Sin hora' : f.hora}  ${destino}${f.salio ? '  (SALIÓ)' : ''}`, String(f.cantidad), true)
    doc.font('Helvetica').fontSize(fs1).text(nombreCompleto(f), m, doc.y, { width: util })
    const quien = [f.pedido, f.cliente].filter(Boolean).join(' · ')
    if (quien) doc.fontSize(fs1 - 1).text(quien, m, doc.y, { width: util })
    doc.moveDown(0.25)
  }
  linea()

  titulo('Queda para tienda')
  if (conTienda.length === 0) doc.font('Helvetica').fontSize(fs1).text('Nada para la tienda.', m, doc.y, { width: util })
  for (const s of conTienda) fila(nombreCompleto(s), String(s.paraTienda))
  linea()
  doc.font('Helvetica').fontSize(fs1 - 1).text(`Impreso ${d.impreso}`, m, doc.y, { width: util, align: 'center' })

  doc.end()
  return fin
}
