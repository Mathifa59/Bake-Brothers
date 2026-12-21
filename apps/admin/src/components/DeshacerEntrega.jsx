import { useState } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { tienePerfil } from '@bakebrothers/domain'
import { deshacerEntrega } from '../lib/apiClient'

/**
 * «Deshacer entrega» (0067): un pedido marcado entregado por error vuelve a «Listo». Solo Administración y con motivo
 * obligatorio; la base lo vuelve a exigir. El stock regresa solo (devolución); cobros y comprobante no se tocan.
 */
// Resultado de la última vez que se deshizo cada pedido en esta pestaña: el pedido cambia de estado en tiempo real y la
// fila se vuelve a dibujar, pero el aviso del comprobante tiene que seguir a la vista.
const recientes = new Map()

// El aviso solo vale mientras el pedido siga fuera de «Despachado». Si después alguien lo vuelve a entregar, el aviso
// viejo se olvida y vuelve el botón (antes quedaba el aviso y ya no se podía deshacer otra vez). Justo después de
// deshacer, el pedido todavía figura entregado hasta que llega el cambio en tiempo real: por eso solo se olvida cuando
// ya se lo vio fuera de «Despachado» y vuelve a estarlo.
const recienteVigente = (pedido) => {
  const r = recientes.get(pedido.numero)
  if (!r) return null
  if (pedido.estado !== 'delivered') {
    r.vistoFuera = true
    return r
  }
  if (r.vistoFuera) {
    recientes.delete(pedido.numero)
    return null
  }
  return r
}

export const puedeDeshacerEntrega = (pedido, perfil) =>
  Boolean(recienteVigente(pedido)) || (pedido.estado === 'delivered' && tienePerfil(perfil?.perfiles, 'administracion'))

export default function DeshacerEntrega({ pedido, perfil }) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const [, setHecho] = useState(null)
  const hecho = recienteVigente(pedido)

  if (hecho) {
    return (
      <div className="mt-2 rounded-xl border border-borde bg-white p-3 text-sm">
        <p className="font-semibold">Entrega deshecha: el pedido volvió a «Listo» y lo que salió regresó al stock.</p>
        {hecho.aviso && (
          <p className="mt-1.5 flex items-start gap-1.5 text-amber-800">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {hecho.aviso}
              {hecho.comprobanteVigente && <span className="text-gris"> ({hecho.comprobanteVigente.numero})</span>}
            </span>
          </p>
        )}
      </div>
    )
  }
  if (pedido.estado !== 'delivered' || !tienePerfil(perfil?.perfiles, 'administracion')) return null

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-borde bg-hueso px-3 py-2 text-xs font-semibold transition hover:border-tinta focus-visible:outline-2 focus-visible:outline-acento"
      >
        <RotateCcw className="size-3.5" aria-hidden /> Deshacer entrega
      </button>
    )
  }

  const listo = motivo.trim().length >= 3
  const confirmar = async () => {
    setEnviando(true)
    setError(null)
    try {
      const r = await deshacerEntrega(pedido.numero, motivo.trim())
      recientes.set(pedido.numero, { ...r })
      setHecho(r)
      setAbierto(false)
      setMotivo('')
    } catch (e) {
      setError(e.codigo === 'SOLO_ADMINISTRACION' ? 'Solo Administración puede deshacer una entrega.' : e.detalle || e.message)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="mt-2 rounded-xl border border-borde bg-white p-3">
      <p className="text-sm font-semibold">Deshacer la entrega de {pedido.numero}</p>
      <p className="mt-0.5 text-xs text-gris">Vuelve a «Listo» y lo que salió regresa al stock. Los cobros y el comprobante no cambian.</p>
      <label className="mt-2 block text-xs font-semibold" htmlFor={`motivo-${pedido.numero}`}>
        Motivo (obligatorio)
      </label>
      <textarea
        id={`motivo-${pedido.numero}`}
        value={motivo}
        onChange={(e) => setMotivo(e.target.value)}
        rows={2}
        maxLength={300}
        placeholder="Ej.: se marcó entregado por error, el cliente aún no lo recoge"
        className="mt-1 w-full rounded-lg border border-borde bg-hueso px-3 py-2 text-sm outline-none focus:border-acento"
      />
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-700">
          {error}
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <button type="button" disabled={!listo || enviando} onClick={confirmar} className="rounded-lg bg-tinta px-3 py-2 text-xs font-semibold text-white transition hover:bg-black disabled:opacity-50">
          {enviando ? 'Deshaciendo…' : 'Deshacer entrega'}
        </button>
        <button type="button" disabled={enviando} onClick={() => { setAbierto(false); setMotivo(''); setError(null) }} className="rounded-lg border border-borde bg-hueso px-3 py-2 text-xs font-semibold disabled:opacity-50">
          Cancelar
        </button>
      </div>
    </div>
  )
}
