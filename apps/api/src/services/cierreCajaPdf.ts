import PDFDocument from 'pdfkit'
import type { ResumenTurno } from './caja.js'

/**
 * Cierre de caja imprimible (mismo motor que el ticket de 58/80 mm). La estructura está lista; los campos exactos se
 * completan cuando llegue la captura del cierre de Mifact (por eso cada bloque está separado y es fácil de mover).
 *   1. Encabezado: local, turno, fecha, responsable, apertura y cierre.
 *   2. Ventas del turno: número de ventas y total cobrado por medio de pago.
 *   3. Movimientos de efectivo: inicial, ingresos y egresos (con motivo).
 *   4. Arqueo: esperado, contado y diferencia por medio.
 *   5. Faltantes de stock del turno (lo que salió sin stock registrado) y la nota del cierre.
 *   6. Firmas: quien entrega y quien recibe.
 */

const MEDIO: Record<string, string> = { efectivo: 'Efectivo', yape: 'Yape', plin: 'Plin', transferencia: 'Transferencia', tarjeta: 'Tarjeta' }
const hora = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' }) : '—')
const s2 = (n: number | null) => (n === null ? '—' : n.toFixed(2))

export async function generarCierreCajaPdf(t: ResumenTurno, anchoMm: 58 | 80 = 80): Promise<Buffer> {
  const ancho = (anchoMm / 25.4) * 72
  const m = anchoMm === 58 ? 8 : 12
  const util = ancho - m * 2
  const fs1 = anchoMm === 58 ? 7.5 : 8.5
  const alto = 330 + t.movimientos.length * 14 + t.arqueo.length * 14 + t.faltantes.length * 14 + (t.notaCierre ? 40 : 0)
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
  doc.font('Helvetica').fontSize(fs1).text(t.sedeNombre, { width: util, align: 'center' })
  doc.font('Helvetica-Bold').text(t.cerradoEn ? 'CIERRE DE CAJA' : 'CAJA ABIERTA (parcial)', { width: util, align: 'center' })
  linea()
  fila('Turno', `${t.numeroTurno} · ${t.fecha.split('-').reverse().join('/')}`)
  fila('Responsable', t.responsable.nombre ?? '—')
  fila('Apertura', hora(t.abiertoEn))
  fila('Cierre', hora(t.cerradoEn))
  linea()

  // 2. Ventas del turno
  titulo('Ventas del turno')
  fila('Ventas cobradas', String(t.ventas))
  for (const [medio, total] of Object.entries(t.porMedio)) if (total > 0) fila(MEDIO[medio] ?? medio, s2(total))
  fila('Total cobrado', `S/ ${s2(t.totalCobrado)}`, true)
  linea()

  // 3. Movimientos de efectivo
  titulo('Efectivo')
  fila('Inicial', s2(t.efectivoInicial))
  for (const mv of t.movimientos) fila(`${mv.tipo === 'ingreso' ? 'Ingreso' : 'Egreso'}: ${mv.motivo}`, `${mv.tipo === 'ingreso' ? '' : '-'}${s2(mv.monto)}`)
  linea()

  // 4. Arqueo
  titulo('Arqueo')
  fila('Medio', 'Esp. / Cont. / Dif.', true)
  for (const l of t.arqueo) fila(MEDIO[l.medio] ?? l.medio, `${s2(l.esperado)} / ${s2(l.contado)} / ${s2(l.diferencia)}`)
  linea()

  // 5. Faltantes y nota
  if (t.faltantes.length > 0) {
    titulo('Salió sin stock registrado')
    for (const f of t.faltantes) fila(f.tamano ? `${f.producto} (${f.tamano})` : f.producto, String(f.faltante))
    linea()
  }
  if (t.notaCierre) {
    doc.font('Helvetica').fontSize(fs1).text(`Nota: ${t.notaCierre}`, m, doc.y, { width: util })
    linea()
  }

  // 6. Firmas
  fila('Entrega', t.cerradoPor?.nombre ?? '')
  fila('Recibe', t.entregadoA?.nombre ?? '')
  doc.moveDown(1.6)
  doc.moveTo(m, doc.y).lineTo(m + util / 2 - 6, doc.y).strokeColor('#000').stroke()
  doc.moveTo(m + util / 2 + 6, doc.y).lineTo(ancho - m, doc.y).stroke()
  doc.moveDown(0.3)
  const yFirmas = doc.y
  doc.font('Helvetica').fontSize(fs1 - 1).text('Firma entrega', m, yFirmas, { width: util / 2 - 6, align: 'center' })
  doc.text('Firma recibe', m + util / 2 + 6, yFirmas, { width: util / 2 - 6, align: 'center' })
  doc.end()
  return fin
}
