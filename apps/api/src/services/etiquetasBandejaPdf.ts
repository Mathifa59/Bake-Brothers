import PDFDocument from 'pdfkit'
import { NOMBRE_DESTINO, nombreDeArea, type AreaProduccion, type DestinoSalida } from '@bakebrothers/domain'

/**
 * Etiqueta de bandeja (Fase 2 · D2, punto 5), en el ticket de 80 mm: una por página, para pegar en la bandeja. Lleva el
 * número de pedido en grande (o el destino, si no hay pedido: vitrina), el producto, la cantidad, el destino, el cliente,
 * la hora de salida, el área y la fecha.
 */
export interface EtiquetaBandeja {
  pedido: string | null
  destino: DestinoSalida
  nombre: string
  tamano: string | null
  sabor: string | null
  cantidad: number
  cliente: string | null
  hora: string | null
  area: AreaProduccion | null
}

export async function generarEtiquetasBandejaPdf(etiquetas: EtiquetaBandeja[], fechaISO: string, sede: string, anchoMm: 58 | 80 = 80): Promise<Buffer> {
  const ancho = (anchoMm / 25.4) * 72
  const alto = (52 / 25.4) * 72
  const m = anchoMm === 58 ? 8 : 10
  const util = ancho - m * 2
  const doc = new PDFDocument({ size: [ancho, alto], margin: m, autoFirstPage: false })
  const chunks: Buffer[] = []
  doc.on('data', (c) => chunks.push(c))
  const fin = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))))
  const fecha = fechaISO.split('-').reverse().join('/')

  const lista = etiquetas.length > 0 ? etiquetas : null
  if (!lista) {
    doc.addPage()
    doc.font('Helvetica-Bold').fontSize(10).text('Sin etiquetas para imprimir.', m, m, { width: util, align: 'center' })
  }
  for (const e of lista ?? []) {
    doc.addPage()
    const grande = e.pedido ?? NOMBRE_DESTINO[e.destino].toUpperCase()
    doc.font('Helvetica-Bold').fontSize(e.pedido ? 26 : 22).text(grande, m, m, { width: util, align: 'center', lineBreak: false })
    doc.moveDown(0.2)
    // Con pedido, el destino va debajo del número; sin pedido (vitrina) el destino ya es el título grande.
    const hora = e.hora ? `SALE ${e.hora}` : 'SIN HORA'
    doc.font('Helvetica-Bold').fontSize(9).text(e.pedido ? `${NOMBRE_DESTINO[e.destino].toUpperCase()}  ·  ${hora}` : hora, m, doc.y, { width: util, align: 'center' })
    doc.moveDown(0.35)
    doc.moveTo(m, doc.y).lineTo(ancho - m, doc.y).dash(2, { space: 2 }).strokeColor('#000').stroke().undash()
    doc.moveDown(0.4)
    const y = doc.y
    doc.font('Helvetica-Bold').fontSize(18).text(String(e.cantidad), m, y, { width: 44, align: 'left' })
    doc.font('Helvetica-Bold').fontSize(10).text([e.nombre, e.tamano, e.sabor].filter(Boolean).join(' · '), m + 46, y + 2, { width: util - 46 })
    doc.y = Math.max(doc.y, y + 22)
    if (e.cliente) doc.font('Helvetica').fontSize(9).text(e.cliente, m, doc.y + 2, { width: util })
    doc.font('Helvetica').fontSize(7.5).text(`${nombreDeArea(e.area)}  ·  ${sede}  ·  ${fecha}`, m, alto - m - 10, { width: util, align: 'center' })
  }
  doc.end()
  return fin
}
