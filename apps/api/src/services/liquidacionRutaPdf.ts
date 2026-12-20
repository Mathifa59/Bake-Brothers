import PDFDocument from 'pdfkit'
import { NOMBRE_MEDIO_RUTA, NOMBRE_VEHICULO, type MedioRuta } from '@bakebrothers/domain'
import type { RutaVista } from './ruta.js'

/**
 * Liquidación de ruta imprimible en el ticket de 58/80 mm (Fase 2 · D3).
 *   1. Encabezado: local, fecha, quién llevó la ruta y en qué, salida y liquidación.
 *   2. Unidades por producto: cargado, vendido, devuelto, perdido y diferencia (con el motivo de lo perdido).
 *   3. Dinero: lo vendido por medio, efectivo esperado, entregado y su diferencia.
 *   4. Notas de diferencia y firmas.
 */

const hora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', hour: 'numeric', minute: '2-digit' }) : '—'
const s2 = (n: number | null) => (n === null ? '—' : n.toFixed(2))

export async function generarLiquidacionRutaPdf(r: RutaVista, anchoMm: 58 | 80 = 80): Promise<Buffer> {
  const ancho = (anchoMm / 25.4) * 72
  const m = anchoMm === 58 ? 8 : 12
  const util = ancho - m * 2
  const fs1 = anchoMm === 58 ? 7.5 : 8.5
  const conPerdida = r.lineas.filter((l) => l.perdido > 0).length
  const alto = 360 + r.lineas.length * 26 + conPerdida * 12 + (r.notaDiferencia ? 40 : 0) + (r.notaEfectivo ? 40 : 0)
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
    doc.text(izq, m, y, { width: util - 60 })
    const yFin = doc.y
    doc.text(der, m, y, { width: util, align: 'right' })
    doc.y = Math.max(yFin, doc.y)
  }
  const titulo = (txt: string) => doc.font('Helvetica-Bold').fontSize(fs1).text(txt.toUpperCase(), m, doc.y, { width: util })

  // 1. Encabezado
  doc.font('Helvetica-Bold').fontSize(fs1 + 3).text('BAKE BROTHERS', m, m, { width: util, align: 'center' })
  doc.font('Helvetica').fontSize(fs1).text(r.sede ?? '', { width: util, align: 'center' })
  doc.font('Helvetica-Bold').text(r.liquidadaEn ? 'LIQUIDACIÓN DE RUTA' : 'RUTA EN CURSO (parcial)', { width: util, align: 'center' })
  linea()
  fila('Fecha', r.fecha.split('-').reverse().join('/'))
  fila('Lleva', r.responsable ?? '—')
  fila('En', r.vehiculo ? NOMBRE_VEHICULO[r.vehiculo] : '—')
  fila('Salió', hora(r.salioEn))
  fila('Liquidó', `${hora(r.liquidadaEn)}${r.liquidadaPor ? ` · ${r.liquidadaPor}` : ''}`)
  linea()

  // 2. Unidades
  titulo('Unidades')
  doc.font('Helvetica').fontSize(fs1 - 1).text('Carg. − Vend. − Dev. − Perd. = Dif.', m, doc.y, { width: util, align: 'right' })
  for (const l of r.lineas) {
    doc.font('Helvetica-Bold').fontSize(fs1).text(l.tamano ? `${l.producto} (${l.tamano})` : l.producto, m, doc.y, { width: util })
    const dif = l.cargado - l.vendido - l.devuelto - l.perdido
    fila('', `${l.cargado} − ${l.vendido} − ${l.devuelto} − ${l.perdido} = ${dif}`, dif !== 0)
    if (l.perdido > 0 && l.motivoPerdida) doc.font('Helvetica-Oblique').fontSize(fs1 - 1).text(`Perdido: ${l.motivoPerdida}`, m, doc.y, { width: util })
  }
  fila('Diferencia total', String(r.diferenciaUnidades ?? r.lineas.reduce((a, l) => a + l.cargado - l.vendido - l.devuelto - l.perdido, 0)), true)
  linea()

  // 3. Dinero
  titulo('Vendido en la ruta')
  for (const [medio, total] of Object.entries(r.cobrado) as [MedioRuta, number][]) if (total > 0) fila(NOMBRE_MEDIO_RUTA[medio], s2(total))
  fila('Total vendido', `S/ ${s2(r.totalVendido)}`, true)
  linea()
  titulo('Efectivo')
  const esperado = r.efectivoEsperado ?? r.cobrado.efectivo
  fila('Esperado', s2(esperado))
  fila('Entregado a caja', s2(r.efectivoEntregado))
  fila('Diferencia', r.efectivoEntregado === null ? '—' : s2(Math.round((r.efectivoEntregado - esperado) * 100) / 100), true)
  doc.font('Helvetica').fontSize(fs1 - 1).text('Yape, Plin, transferencia y tarjeta no entran al efectivo.', m, doc.y, { width: util })
  linea()

  // 4. Notas y firmas
  if (r.notaDiferencia) {
    titulo('Nota (unidades)')
    doc.font('Helvetica').fontSize(fs1).text(r.notaDiferencia, m, doc.y, { width: util })
    linea()
  }
  if (r.notaEfectivo) {
    titulo('Nota (efectivo)')
    doc.font('Helvetica').fontSize(fs1).text(r.notaEfectivo, m, doc.y, { width: util })
    linea()
  }
  doc.moveDown(1.6)
  const yFirma = doc.y
  const mitad = util / 2 - 6
  doc.moveTo(m, yFirma).lineTo(m + mitad, yFirma).strokeColor('#000').stroke()
  doc.moveTo(ancho - m - mitad, yFirma).lineTo(ancho - m, yFirma).stroke()
  doc.font('Helvetica').fontSize(fs1 - 1)
  doc.text('Entrega (ruta)', m, yFirma + 3, { width: mitad, align: 'center' })
  doc.text('Recibe (caja)', ancho - m - mitad, yFirma + 3, { width: mitad, align: 'center' })

  doc.end()
  return fin
}
