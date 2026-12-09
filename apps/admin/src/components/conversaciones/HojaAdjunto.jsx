import { useEffect, useMemo, useState } from 'react'
import { FileText, Send, X } from 'lucide-react'
import { prepararFotoParaWhatsApp } from '../../utils/imagenes'
import { mensajeDeErrorDeEnvio } from '../../utils/conversaciones'
import { tamanoLegible } from './AdjuntoMensaje'

/** Lo mismo que acepta la API: PDF hasta 25 MB (las fotos se ajustan solas a 5 MB antes de enviarlas). */
const MAX_BYTES_PDF = 25 * 1024 * 1024
const MAX_CARACTERES_PIE = 1024

/**
 * Vista previa antes de mandar una foto o un PDF: se ve qué se va a enviar, se puede escribir un texto que lo acompañe
 * y recién al tocar «Enviar» sale por WhatsApp. Hoja desde abajo en el celular, ventana centrada en pantalla ancha.
 */
export default function HojaAdjunto({ archivo, ocupado, errorAccion, onEnviar, onCerrar }) {
  const [pie, setPie] = useState('')
  const [listo, setListo] = useState(null) // File ya preparado para enviar
  const [preparando, setPreparando] = useState(true)
  const [errorLocal, setErrorLocal] = useState(null)
  const esPdf = archivo.type === 'application/pdf'

  useEffect(() => {
    let vigente = true
    setPreparando(true)
    setErrorLocal(null)
    setListo(null)
    ;(async () => {
      try {
        if (esPdf) {
          if (archivo.size > MAX_BYTES_PDF) throw new Error(`El PDF pesa ${tamanoLegible(archivo.size)}: el límite es 25 MB.`)
          if (vigente) setListo(archivo)
        } else if (archivo.type.startsWith('image/')) {
          const foto = await prepararFotoParaWhatsApp(archivo)
          if (vigente) setListo(foto)
        } else {
          throw new Error('Solo se pueden enviar fotos y PDF.')
        }
      } catch (err) {
        if (vigente) setErrorLocal(err.message)
      } finally {
        if (vigente) setPreparando(false)
      }
    })()
    return () => {
      vigente = false
    }
  }, [archivo, esPdf])

  const vistaPrevia = useMemo(() => (listo && !esPdf ? URL.createObjectURL(listo) : null), [listo, esPdf])
  useEffect(() => () => vistaPrevia && URL.revokeObjectURL(vistaPrevia), [vistaPrevia])

  useEffect(() => {
    const alTeclear = (e) => e.key === 'Escape' && !ocupado && onCerrar()
    window.addEventListener('keydown', alTeclear)
    return () => window.removeEventListener('keydown', alTeclear)
  }, [ocupado, onCerrar])

  const enviar = () => {
    if (!listo || ocupado) return
    onEnviar(listo, pie.trim())
  }

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/45 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Enviar archivo">
      <div className="flex max-h-[92svh] w-full max-w-md flex-col gap-3 rounded-t-3xl bg-hueso p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between gap-2">
          <p className="text-base font-bold text-tinta">{esPdf ? 'Enviar PDF' : 'Enviar foto'}</p>
          <button
            type="button"
            onClick={onCerrar}
            disabled={ocupado}
            aria-label="Cancelar"
            className="grid h-11 w-11 place-items-center rounded-xl text-gris transition hover:bg-crema disabled:opacity-40"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="grid min-h-[140px] place-items-center overflow-hidden rounded-2xl border border-borde bg-crema">
          {preparando ? (
            <p className="py-10 text-sm text-gris">Preparando…</p>
          ) : esPdf && listo ? (
            <div className="flex w-full items-center gap-3 p-4">
              <span className="grid h-14 w-12 shrink-0 place-items-center rounded-lg bg-red-600 text-white">
                <FileText size={24} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold text-tinta">{listo.name}</p>
                <p className="text-xs text-gris">PDF · {tamanoLegible(listo.size)}</p>
              </div>
            </div>
          ) : vistaPrevia ? (
            <img src={vistaPrevia} alt="Vista previa de la foto" className="max-h-[45svh] w-full object-contain" />
          ) : null}
        </div>
        {listo && !esPdf && listo !== archivo && (
          <p className="text-xs text-gris">Se ajustó la foto para WhatsApp ({tamanoLegible(listo.size)}).</p>
        )}

        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-gris">Texto que lo acompaña (opcional)</span>
          <textarea
            value={pie}
            onChange={(e) => setPie(e.target.value.slice(0, MAX_CARACTERES_PIE))}
            rows={2}
            placeholder="Por ejemplo: Aquí tienes la carta"
            className="max-h-28 min-h-11 resize-none rounded-xl border border-borde bg-white px-3 py-2.5 text-[15px] outline-none focus:border-acento"
          />
        </label>

        {(errorLocal || errorAccion) && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            {errorLocal ?? mensajeDeErrorDeEnvio(errorAccion)}
            {!errorLocal && typeof errorAccion?.detalle === 'string' && errorAccion.codigo !== 'ARCHIVO_MUY_GRANDE' ? (
              <span className="block break-words text-xs opacity-80">{errorAccion.detalle}</span>
            ) : null}
          </p>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCerrar}
            disabled={ocupado}
            className="min-h-12 flex-1 rounded-xl border border-borde bg-white text-[15px] font-semibold text-tinta transition hover:bg-crema disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={enviar}
            disabled={!listo || ocupado}
            className="flex min-h-12 flex-[2] items-center justify-center gap-2 rounded-xl bg-tinta text-[15px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-40"
          >
            <Send size={17} aria-hidden="true" /> {ocupado ? 'Enviando…' : 'Enviar'}
          </button>
        </div>
      </div>
    </div>
  )
}
