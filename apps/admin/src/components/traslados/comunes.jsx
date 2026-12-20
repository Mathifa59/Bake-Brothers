import { Minus, Plus } from 'lucide-react'

/** Contador − número + con tope (mismo tamaño de dedo que Despacho). */
export function Contador({ valor, max, min = 0, onCambiar, etiqueta, mostrarMax = true }) {
  return (
    <div className="flex shrink-0 items-center gap-1" role="group" aria-label={etiqueta}>
      <button
        type="button"
        onClick={() => onCambiar(Math.max(min, valor - 1))}
        disabled={valor <= min}
        aria-label="Uno menos"
        className="grid h-11 w-11 place-items-center rounded-xl border border-borde bg-hueso text-tinta transition active:scale-95 disabled:opacity-30"
      >
        <Minus size={16} aria-hidden="true" />
      </button>
      <span className="w-14 text-center text-base font-bold tabular-nums">
        {valor}
        {mostrarMax && max !== undefined && <span className="text-xs font-medium text-gris">/{max}</span>}
      </span>
      <button
        type="button"
        onClick={() => onCambiar(max === undefined ? valor + 1 : Math.min(max, valor + 1))}
        disabled={max !== undefined && valor >= max}
        aria-label="Uno más"
        className="grid h-11 w-11 place-items-center rounded-xl border border-borde bg-hueso text-tinta transition active:scale-95 disabled:opacity-30"
      >
        <Plus size={16} aria-hidden="true" />
      </button>
    </div>
  )
}

/** Pestañas tipo segmento (mismo patrón que Unidades). */
export function Segmento({ opciones, valor, onCambio, etiqueta }) {
  return (
    <div className="grid gap-1.5 rounded-xl bg-borde/60 p-1" style={{ gridTemplateColumns: `repeat(${opciones.length}, minmax(0, 1fr))` }} role="tablist" aria-label={etiqueta}>
      {opciones.map(([id, texto, extra]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={valor === id}
          onClick={() => onCambio(id)}
          className={`min-h-11 rounded-lg px-1 text-sm font-semibold transition-colors ${valor === id ? 'bg-hueso shadow-sm' : 'text-gris hover:text-tinta'}`}
        >
          {texto}
          {extra ? <span className="ml-1 text-acento-oscuro">{extra}</span> : null}
        </button>
      ))}
    </div>
  )
}

export const nombreLinea = (l) => (l.tamano ? `${l.producto} · ${l.tamano}` : l.producto)

export const horaCorta = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ') : ''

export const fechaHora = (iso) =>
  iso ? new Date(iso).toLocaleString('es-PE', { timeZone: 'America/Lima', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''
