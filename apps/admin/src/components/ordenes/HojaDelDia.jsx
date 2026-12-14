import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Download, MoreHorizontal, Printer, RefreshCw, X } from 'lucide-react'
import { urlDePdf } from '../../lib/apiClient'
import { HOJAS, guardarResponsables, parametrosDeHoja, responsablesGuardados } from '../../lib/hojaDelDia'
import { mensajeDeError } from '../../utils/ordenes'

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
/** «lunes 15/12» de un YYYY-MM-DD (sin zona horaria: es una fecha de calendario). */
export function diaCorto(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  const dia = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${DIAS[dia]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`
}
const ddmm = (iso) => iso.split('-').slice(1).reverse().join('/')

// Formularios abiertos en la pantalla (cobrar una orden, «Otra cantidad», «Ajustar»…). Mientras haya alguno, la barra
// fija de abajo se esconde para no taparlo. Un contador a nivel de módulo: cada formulario avisa al abrirse y al cerrarse.
let formulariosAbiertos = 0
const oyentes = new Set()
const avisar = () => oyentes.forEach((f) => f(formulariosAbiertos))

/** Mientras `abierto` sea true, la barra «Hoja del día» se esconde. Lo usa cada formulario que se abre dentro de la lista. */
export function useTapaBarraHoja(abierto) {
  useEffect(() => {
    if (!abierto) return
    formulariosAbiertos++
    avisar()
    return () => {
      formulariosAbiertos--
      avisar()
    }
  }, [abierto])
}

function useHayFormularioAbierto() {
  const [n, setN] = useState(formulariosAbiertos)
  useEffect(() => {
    oyentes.add(setN)
    setN(formulariosAbiertos)
    return () => oyentes.delete(setN)
  }, [])
  return n > 0
}

/**
 * Barra fija abajo: «Hoja del lunes 15/12 · Cedros» con «Imprimir hoja del 15/12». Abre la vista previa del PDF
 * dentro del panel (responsables opcionales, Imprimir y Descargar). Las hojas parciales van en «Más».
 * `parciales`: [{ hoja, texto, extra? }] — `extra` son parámetros adicionales (p. ej. el área de producción).
 */
export default function HojaDelDiaBarra({ fecha, sedeId, esAdmin, nombreLocal, parciales = [], oculta = false }) {
  const [abierta, setAbierta] = useState(null)
  const [menu, setMenu] = useState(false)
  const hayFormulario = useHayFormularioAbierto()
  // La vista previa ya abierta sigue visible aunque se abra un formulario: solo se esconde la barra.
  if (oculta || hayFormulario) return abierta ? <VistaPreviaHoja hoja={abierta} fecha={fecha} sedeId={sedeId} esAdmin={esAdmin} onCerrar={() => setAbierta(null)} /> : null
  return (
    <>
      <div className="sticky bottom-[calc(var(--nav-inferior,0px)+0.75rem)] z-20 mt-4">
        <div className="mx-auto flex max-w-3xl items-center gap-2 rounded-2xl border border-borde/70 bg-white/95 p-2 pl-4 shadow-[0_10px_30px_-12px_rgba(34,33,29,0.35)] backdrop-blur">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-tinta">
              Hoja del {diaCorto(fecha)}
              {nombreLocal ? ` · ${nombreLocal}` : ' · todos los locales'}
            </p>
            <p className="hidden text-xs text-gris sm:block">Mayoristas, agendados y resumen de producción en un solo PDF</p>
          </div>
          {parciales.length > 0 && (
            <div className="relative">
              <button type="button" onClick={() => setMenu((x) => !x)} aria-expanded={menu} aria-label="Más hojas" className="grid h-11 w-11 place-items-center rounded-xl border border-borde text-tinta hover:bg-hueso">
                <MoreHorizontal size={18} />
              </button>
              {menu && (
                <ul className="absolute bottom-12 right-0 w-56 overflow-hidden rounded-xl border border-borde bg-white py-1 shadow-xl">
                  {parciales.map((p) => (
                    <li key={p.texto}>
                      <button
                        type="button"
                        onClick={() => {
                          setMenu(false)
                          setAbierta(p)
                        }}
                        className="w-full px-3.5 py-2.5 text-left text-sm font-semibold hover:bg-hueso"
                      >
                        {p.texto}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => setAbierta({ hoja: 'dia', texto: `Hoja del ${diaCorto(fecha)}` })}
            className="flex h-11 items-center gap-2 rounded-xl bg-tinta px-4 text-sm font-bold text-white shadow-md transition hover:bg-black active:scale-[0.98]"
          >
            <Printer size={17} aria-hidden />
            <span className="hidden sm:inline">Imprimir hoja del {ddmm(fecha)}</span>
            <span className="sm:hidden">Imprimir</span>
          </button>
        </div>
      </div>
      {abierta && <VistaPreviaHoja hoja={abierta} fecha={fecha} sedeId={sedeId} esAdmin={esAdmin} onCerrar={() => setAbierta(null)} />}
    </>
  )
}

/** Vista previa del PDF dentro del panel: responsables (opcional), Imprimir (diálogo del navegador) y Descargar. */
export function VistaPreviaHoja({ hoja, fecha, sedeId, esAdmin, onCerrar }) {
  const def = HOJAS[hoja.hoja]
  const inicial = responsablesGuardados()
  const [carga, setCarga] = useState(inicial.carga)
  const [empaque, setEmpaque] = useState(inicial.empaque)
  const [verResp, setVerResp] = useState(false)
  const [url, setUrl] = useState(null)
  const [error, setError] = useState(null)
  const [version, setVersion] = useState(0)
  const marco = useRef(null)

  useEffect(() => {
    let vivo = true
    let actual = null
    setUrl(null)
    setError(null)
    const params = parametrosDeHoja(hoja.hoja, { fecha, sedeId, esAdmin, carga, empaque })
    for (const [k, v] of Object.entries(hoja.extra ?? {})) params.set(k, v)
    urlDePdf(`${def.ruta}?${params}`)
      .then((u) => {
        actual = u
        if (vivo) setUrl(u)
        else URL.revokeObjectURL(u)
      })
      .catch((e) => vivo && setError(mensajeDeError(e)))
    return () => {
      vivo = false
      if (actual) URL.revokeObjectURL(actual)
    }
    // Se regenera al pedirlo («Actualizar»), no en cada tecla de los responsables.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, hoja, fecha, sedeId, esAdmin])

  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onCerrar()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onCerrar])

  const imprimir = () => {
    try {
      marco.current?.contentWindow?.focus()
      marco.current?.contentWindow?.print()
    } catch {
      window.open(url, '_blank')
    }
  }
  const nombre = `${def.archivo}${hoja.extra?.area ? `-${hoja.extra.area}` : ''}-${fecha}.pdf`
  const conResponsables = def.conResponsables !== false

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-tinta/50 p-0 sm:items-center sm:p-6" onClick={onCerrar}>
      <div role="dialog" aria-modal="true" aria-label={hoja.texto} onClick={(e) => e.stopPropagation()} className="flex h-full w-full max-w-5xl flex-col overflow-hidden bg-crema shadow-2xl sm:h-[90dvh] sm:rounded-3xl">
        <div className="flex flex-wrap items-center gap-2 border-b border-borde/70 bg-white px-4 py-3">
          <p className="min-w-0 flex-1 truncate text-base font-bold">{hoja.texto}</p>
          {conResponsables && (
            <button type="button" onClick={() => setVerResp((x) => !x)} aria-expanded={verResp} className="flex h-10 items-center gap-1 rounded-xl border border-borde px-3 text-sm font-semibold hover:bg-hueso">
              Responsables <ChevronDown size={15} className={`transition ${verResp ? 'rotate-180' : ''}`} aria-hidden />
            </button>
          )}
          <a
            href={url ?? undefined}
            download={nombre}
            aria-disabled={!url}
            className={`flex h-10 items-center gap-1.5 rounded-xl border border-borde px-3 text-sm font-semibold hover:bg-hueso ${url ? '' : 'pointer-events-none opacity-50'}`}
          >
            <Download size={16} aria-hidden /> <span className="hidden sm:inline">Descargar</span>
          </a>
          <button type="button" onClick={imprimir} disabled={!url} className="flex h-10 items-center gap-1.5 rounded-xl bg-tinta px-4 text-sm font-bold text-white hover:bg-black disabled:opacity-50">
            <Printer size={16} aria-hidden /> Imprimir
          </button>
          <button type="button" onClick={onCerrar} aria-label="Cerrar" className="grid h-10 w-10 place-items-center rounded-full hover:bg-hueso">
            <X size={19} />
          </button>
        </div>
        {verResp && conResponsables && (
          <div className="flex flex-wrap items-end gap-2 border-b border-borde/70 bg-white px-4 pb-3">
            <label className="min-w-40 flex-1 text-xs font-semibold text-gris">
              Responsable de carga
              <input value={carga} onChange={(e) => setCarga(e.target.value)} maxLength={40} placeholder="Opcional" className="mt-1 h-10 w-full rounded-xl border border-borde bg-white px-3 text-sm text-tinta outline-none focus:border-acento" />
            </label>
            {def.conEmpaque && (
              <label className="min-w-40 flex-1 text-xs font-semibold text-gris">
                Responsable de empaque
                <input value={empaque} onChange={(e) => setEmpaque(e.target.value)} maxLength={40} placeholder="Opcional" className="mt-1 h-10 w-full rounded-xl border border-borde bg-white px-3 text-sm text-tinta outline-none focus:border-acento" />
              </label>
            )}
            <button
              type="button"
              onClick={() => {
                guardarResponsables({ carga, empaque })
                setVersion((n) => n + 1)
              }}
              className="flex h-10 items-center gap-1.5 rounded-xl border border-tinta px-3 text-sm font-semibold"
            >
              <RefreshCw size={15} aria-hidden /> Poner en la hoja
            </button>
          </div>
        )}
        <div className="relative min-h-0 flex-1 bg-borde/40">
          {error ? (
            <p role="alert" className="m-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>
          ) : url ? (
            <iframe ref={marco} src={`${url}#view=FitH&navpanes=0`} title={hoja.texto} className="h-full w-full" />
          ) : (
            <p className="grid h-full place-items-center text-sm text-gris">Generando la hoja…</p>
          )}
        </div>
      </div>
    </div>
  )
}
