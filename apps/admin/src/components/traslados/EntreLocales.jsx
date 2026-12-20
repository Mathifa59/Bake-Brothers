import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, PackageCheck, Plus, Truck, X } from 'lucide-react'
import { anularTraslado, crearTraslado, listarTraslados, mensajeDeError, recibirTraslado } from '../../lib/trasladosApi'
import { Cargando, ErrorCarga, Pill, Tarjeta } from '../bakeos/ui'
import { Campo, claseEntrada, Hoja, MensajeError } from '../equipo/campos'
import { aLinea, Lineas, SelectorProductos } from '../unidades/HojasSalida'
import { Contador, fechaHora, nombreLinea, Segmento } from './comunes'

/**
 * Traslados entre locales (Fase 2 · D3). Sale de un local y entra al otro con lo que el local que recibe confirma. NO es
 * venta: no se cobra y no aparece en ventas. Si llega menos, la diferencia queda como «faltante en traslado» con nota.
 */

const ESTADOS = {
  enviado: { texto: 'En camino', tono: 'prioridad' },
  recibido: { texto: 'Recibido', tono: 'ok' },
  anulado: { texto: 'Anulado', tono: 'neutro' },
}

function HojaNuevo({ sedes, miSede, esAdmin, skus, onCerrar, onHecho }) {
  const [origen, setOrigen] = useState(miSede ?? sedes[0]?.id ?? '')
  const destinos = sedes.filter((s) => s.id !== origen)
  const [destino, setDestino] = useState(destinos[0]?.id ?? '')
  const [lineas, setLineas] = useState([])
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const yaAgregados = useMemo(() => new Set(lineas.map((l) => l.clave)), [lineas])

  useEffect(() => {
    if (destino === origen || !destinos.some((s) => s.id === destino)) setDestino(destinos[0]?.id ?? '')
  }, [origen]) // eslint-disable-line react-hooks/exhaustive-deps

  const enviar = async () => {
    if (!destino) return setError('Elige a qué local va.')
    if (lineas.length === 0) return setError('Agrega al menos un producto.')
    setEnviando(true)
    setError(null)
    try {
      await crearTraslado({
        ...(esAdmin ? { sedeOrigenId: origen } : {}),
        sedeDestinoId: destino,
        nota: nota.trim() || null,
        items: lineas.map((l) => ({ productId: l.productId, productSizeId: l.productSizeId, cantidad: l.cantidad })),
      })
      onHecho()
      onCerrar()
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setEnviando(false)
    }
  }

  const total = lineas.reduce((a, l) => a + l.cantidad, 0)
  return (
    <Hoja
      titulo="Nuevo traslado"
      onCerrar={onCerrar}
      aviso={<MensajeError texto={error} />}
      pie={
        <button type="button" onClick={enviar} disabled={enviando} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-tinta text-base font-semibold text-white disabled:opacity-50">
          <Truck size={18} aria-hidden="true" />
          {enviando ? 'Enviando…' : total > 0 ? `Enviar ${total} unidad${total === 1 ? '' : 'es'}` : 'Enviar'}
        </button>
      }
    >
      <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
        <Campo etiqueta="Sale de" htmlFor="tr-origen">
          {esAdmin ? (
            <select id="tr-origen" value={origen} onChange={(e) => setOrigen(e.target.value)} className={claseEntrada}>
              {sedes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          ) : (
            <p id="tr-origen" className="flex min-h-11 items-center rounded-xl bg-borde/40 px-3.5 text-base font-semibold">
              {sedes.find((s) => s.id === origen)?.nombre ?? 'Tu local'}
            </p>
          )}
        </Campo>
        <ArrowRight size={18} className="mb-3 text-gris" aria-hidden="true" />
        <Campo etiqueta="Va a" htmlFor="tr-destino">
          <select id="tr-destino" value={destino} onChange={(e) => setDestino(e.target.value)} className={claseEntrada}>
            {destinos.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </select>
        </Campo>
      </div>
      <p className="rounded-xl bg-borde/40 px-3.5 py-2.5 text-xs text-gris">Sale del stock de este local ahora. Entra al otro cuando lo confirmen al recibirlo. No es una venta.</p>
      <SelectorProductos skus={skus} yaAgregados={yaAgregados} onAgregar={(s) => setLineas((ls) => [...ls, aLinea(s, 1)])} />
      <Lineas
        lineas={lineas}
        onCambio={(clave, n) => setLineas((ls) => ls.map((l) => (l.clave === clave ? { ...l, cantidad: n } : l)))}
        onQuitar={(clave) => setLineas((ls) => ls.filter((l) => l.clave !== clave))}
      />
      <Campo etiqueta="Nota (opcional)" htmlFor="tr-nota">
        <input id="tr-nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} placeholder="Ej. para el turno de la tarde" className={claseEntrada} />
      </Campo>
    </Hoja>
  )
}

function HojaRecibir({ traslado, onCerrar, onHecho }) {
  const [cant, setCant] = useState(() => Object.fromEntries(traslado.lineas.map((l) => [l.id, l.cantidadEnviada])))
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const faltante = traslado.lineas.reduce((a, l) => a + (l.cantidadEnviada - cant[l.id]), 0)

  const confirmar = async () => {
    if (faltante > 0 && nota.trim().length < 3) return setError('Llegó menos de lo enviado: escribe qué pasó.')
    setEnviando(true)
    setError(null)
    try {
      await recibirTraslado(
        traslado.id,
        traslado.lineas.map((l) => ({ itemId: l.id, cantidadRecibida: cant[l.id] })),
        nota.trim() || null
      )
      onHecho()
      onCerrar()
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Hoja
      titulo={`Recibir traslado T-${traslado.numero}`}
      onCerrar={onCerrar}
      aviso={<MensajeError texto={error} />}
      pie={
        <button type="button" onClick={confirmar} disabled={enviando} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ok text-base font-semibold text-white disabled:opacity-50">
          <PackageCheck size={18} aria-hidden="true" />
          {enviando ? 'Guardando…' : faltante > 0 ? `Confirmar (faltan ${faltante})` : 'Llegó todo'}
        </button>
      }
    >
      <p className="text-sm text-gris">
        De <b className="text-tinta">{traslado.sedeOrigen}</b> · lo envió {traslado.enviadoPor ?? 'alguien del equipo'} · {fechaHora(traslado.enviadoEn)}
      </p>
      {traslado.nota && <p className="text-sm italic text-gris">«{traslado.nota}»</p>}
      <p className="text-sm font-semibold">Cuenta lo que llegó:</p>
      <ul className="space-y-2">
        {traslado.lineas.map((l) => {
          const falta = l.cantidadEnviada - cant[l.id]
          return (
            <li key={l.id} className={`flex items-center gap-3 rounded-xl border p-2.5 ${falta > 0 ? 'border-amber-300 bg-amber-50' : 'border-borde bg-white'}`}>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug">{nombreLinea(l)}</p>
                <p className="text-xs text-gris">{falta > 0 ? <span className="font-semibold text-amber-800">Faltan {falta}</span> : `Enviados ${l.cantidadEnviada}`}</p>
              </div>
              <Contador valor={cant[l.id]} max={l.cantidadEnviada} etiqueta={`Llegaron de ${nombreLinea(l)}`} onCambiar={(n) => setCant((c) => ({ ...c, [l.id]: n }))} />
            </li>
          )
        })}
      </ul>
      {faltante > 0 && (
        <Campo etiqueta="¿Qué pasó? (obligatorio)" htmlFor="rec-nota" ayuda="Queda como faltante en traslado.">
          <input id="rec-nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} placeholder="Ej. se aplastaron en el camino" className={claseEntrada} />
        </Campo>
      )}
    </Hoja>
  )
}

function TarjetaTraslado({ t, miSede, esAdmin, onRecibir, onCambio }) {
  const [anulando, setAnulando] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState(null)
  const puedoRecibir = t.estado === 'enviado' && (esAdmin || t.sedeDestinoId === miSede)
  const puedoAnular = t.estado === 'enviado' && (esAdmin || t.sedeOrigenId === miSede)
  const unidades = t.lineas.reduce((a, l) => a + l.cantidadEnviada, 0)

  const anular = async () => {
    setError(null)
    try {
      await anularTraslado(t.id, motivo.trim())
      onCambio()
    } catch (err) {
      setError(mensajeDeError(err))
    }
  }

  return (
    <Tarjeta className={t.estado === 'anulado' ? 'opacity-60' : ''}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-[15px] font-bold">T-{t.numero}</p>
        <Pill tono={ESTADOS[t.estado].tono}>{ESTADOS[t.estado].texto}</Pill>
        {t.faltante > 0 && <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">Faltan {t.faltante}</span>}
        <span className="ml-auto text-xs text-gris">{fechaHora(t.enviadoEn)}</span>
      </div>
      <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold">
        {t.sedeOrigen} <ArrowRight size={14} aria-hidden="true" className="text-gris" /> {t.sedeDestino}
        <span className="font-normal text-gris">· {unidades} und.</span>
      </p>
      <ul className="mt-2 space-y-0.5 text-sm">
        {t.lineas.map((l) => (
          <li key={l.id} className="flex justify-between gap-3">
            <span className="min-w-0 truncate">{nombreLinea(l)}</span>
            <span className="shrink-0 font-semibold tabular-nums">
              {t.estado === 'recibido' && l.cantidadRecibida !== l.cantidadEnviada ? (
                <>
                  {l.cantidadRecibida}
                  <span className="text-xs font-normal text-gris"> de {l.cantidadEnviada}</span>
                </>
              ) : (
                l.cantidadEnviada
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs text-gris">
        Envió {t.enviadoPor ?? '—'}
        {t.recibidoPor ? ` · recibió ${t.recibidoPor} (${fechaHora(t.recibidoEn)})` : ''}
        {t.anuladoPor ? ` · anuló ${t.anuladoPor}` : ''}
      </p>
      {t.nota && <p className="mt-1 text-xs italic text-gris">«{t.nota}»</p>}
      {t.notaRecepcion && <p className="mt-1 text-xs text-amber-800">Al recibir: «{t.notaRecepcion}»</p>}
      {t.motivoAnulacion && <p className="mt-1 text-xs text-gris">Anulado: «{t.motivoAnulacion}»</p>}

      {(puedoRecibir || puedoAnular) && !anulando && (
        <div className={`mt-3 grid gap-2 ${puedoRecibir && puedoAnular ? 'grid-cols-[1fr_auto]' : 'grid-cols-1'}`}>
          {puedoRecibir && (
            <button type="button" onClick={() => onRecibir(t)} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-tinta px-3 text-sm font-semibold text-white">
              <PackageCheck size={16} aria-hidden="true" />
              Recibir
            </button>
          )}
          {puedoAnular && (
            <button type="button" onClick={() => setAnulando(true)} className="min-h-11 rounded-xl border border-red-200 bg-white px-4 text-sm font-semibold text-red-700">
              Anular
            </button>
          )}
        </div>
      )}
      {anulando && (
        <div className="mt-3 space-y-2 rounded-xl border border-red-200 bg-red-50/50 p-3">
          <p className="text-xs text-gris">Lo enviado vuelve al stock de {t.sedeOrigen}.</p>
          <div className="flex gap-2">
            <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo (obligatorio)" aria-label="Motivo de la anulación" maxLength={300} className={claseEntrada} />
            <button type="button" disabled={motivo.trim().length < 3} onClick={anular} className="min-h-11 shrink-0 rounded-xl bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-40">
              Anular
            </button>
            <button type="button" aria-label="Cancelar" onClick={() => setAnulando(false)} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-gris">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <MensajeError texto={error} />
        </div>
      )}
    </Tarjeta>
  )
}

export default function EntreLocales({ sedes, miSede, esAdmin, skus }) {
  const [estado, setEstado] = useState({ cargando: true, traslados: [], error: null })
  const [filtro, setFiltro] = useState('pendientes')
  const [hoja, setHoja] = useState(null)

  const cargar = useCallback(async () => {
    try {
      const d = await listarTraslados({ dias: 14 })
      setEstado({ cargando: false, traslados: d.traslados ?? [], error: null })
    } catch (err) {
      setEstado({ cargando: false, traslados: [], error: mensajeDeError(err) })
    }
  }, [])
  useEffect(() => {
    cargar()
  }, [cargar])

  const pendientes = estado.traslados.filter((t) => t.estado === 'enviado')
  const porRecibir = pendientes.filter((t) => esAdmin || t.sedeDestinoId === miSede).length
  const lista = filtro === 'pendientes' ? pendientes : estado.traslados.filter((t) => t.estado !== 'enviado')

  return (
    <div className="space-y-3">
      <button type="button" onClick={() => setHoja({ tipo: 'nuevo' })} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-tinta text-sm font-semibold text-white transition-opacity hover:opacity-90">
        <Plus size={16} aria-hidden="true" />
        Nuevo traslado
      </button>
      <Segmento
        etiqueta="Qué traslados ver"
        valor={filtro}
        onCambio={setFiltro}
        opciones={[
          ['pendientes', 'En camino', porRecibir > 0 ? `· ${porRecibir} por recibir` : ''],
          ['historial', 'Últimos 14 días'],
        ]}
      />
      {estado.cargando && <Cargando texto="Leyendo los traslados…" />}
      {estado.error && <ErrorCarga mensaje={estado.error} />}
      {!estado.cargando && !estado.error && lista.length === 0 && (
        <Tarjeta className="text-center text-sm text-gris">{filtro === 'pendientes' ? 'No hay traslados en camino.' : 'No hubo traslados en los últimos 14 días.'}</Tarjeta>
      )}
      <ul className="grid gap-3 lg:grid-cols-2">
        {lista.map((t) => (
          <li key={t.id}>
            <TarjetaTraslado t={t} miSede={miSede} esAdmin={esAdmin} onRecibir={(x) => setHoja({ tipo: 'recibir', traslado: x })} onCambio={cargar} />
          </li>
        ))}
      </ul>
      {hoja?.tipo === 'nuevo' && <HojaNuevo sedes={sedes} miSede={miSede} esAdmin={esAdmin} skus={skus} onCerrar={() => setHoja(null)} onHecho={cargar} />}
      {hoja?.tipo === 'recibir' && <HojaRecibir traslado={hoja.traslado} onCerrar={() => setHoja(null)} onHecho={cargar} />}
    </div>
  )
}
