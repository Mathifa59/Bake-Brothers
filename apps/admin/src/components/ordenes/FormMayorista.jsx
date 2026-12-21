import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Repeat } from 'lucide-react'
import { registrarOrdenMayorista, ultimaOrdenMayorista } from '../../lib/apiClient'
import { aOpcionDeHora, mensajeDeError, saborCorto } from '../../utils/ordenes'
import Stepper from './Stepper'
import ListaProductos from './ListaProductos'
import SelectorHora from './SelectorHora'
import BarraRegistrar from './BarraRegistrar'
import { CORTE_TEXTO } from '@bakebrothers/domain'
import { MEDIOS } from '../caja/TicketCaja'

const TAMANOS = ['Mediana', 'Grande']
const clave = (id, tamano) => `${id}|${tamano}`

/**
 * Orden de un mayorista, tan rápida como mandar un mensaje: cliente (con su tamaño y hora habituales), hora,
 * cantidad por sabor y una línea de postres. «Repetir el anterior» carga lo de su última orden. El precio no se
 * pide: queda por cotizar. Pasado el corte de las 11:00 p. m. se avisa, pero se registra igual.
 */
export default function FormMayorista({ empanadas, postres, mayoristas, fecha, corte, onRegistrada, sedeId, destino, onPendiente }) {
  const [clienteId, setClienteId] = useState('')
  const [nombreNuevo, setNombreNuevo] = useState('')
  const [hora, setHora] = useState('7:30 am')
  const [tamano, setTamano] = useState('Mediana')
  const [cant, setCant] = useState({})
  const [lineasPostres, setLineasPostres] = useState([])
  const [borrador, setBorrador] = useState(null) // postre elegido sin tocar «Agregar»
  const [nota, setNota] = useState('')
  // Lo que se cargó con «Repetir pedido habitual»: lo que cambie respecto a esto se marca en otro color.
  const [base, setBase] = useState(null)
  // Venta y cobro en la orden: total a mano (mientras no haya precios de mayoristas) y si ya pagó.
  const [totalTexto, setTotalTexto] = useState('')
  const [pagado, setPagado] = useState(false)
  const [medio, setMedio] = useState('transferencia')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const [aviso, setAviso] = useState(null)
  const [hecho, setHecho] = useState(null)

  const cliente = mayoristas.find((c) => c.id === clienteId)

  const resumen = useMemo(() => {
    const por = { Mediana: 0, Grande: 0 }
    for (const [k, n] of Object.entries(cant)) por[k.split('|')[1]] += n
    return por
  }, [cant])
  const total = resumen.Mediana + resumen.Grande
  const postresFinales = borrador?.linea ? [...lineasPostres, borrador.linea] : lineasPostres

  // Órdenes avisa antes de salir de la pantalla si hay una orden a medio llenar (cambiar de fecha o pestaña ya no la borra).
  const pendiente = !hecho && Boolean(clienteId || nombreNuevo.trim() || total > 0 || lineasPostres.length > 0 || borrador || nota.trim())
  useEffect(() => {
    onPendiente?.(pendiente)
  }, [pendiente, onPendiente])

  const elegirCliente = (id) => {
    setClienteId(id)
    setAviso(null)
    setError(null)
    setBase(null)
    const c = mayoristas.find((x) => x.id === id)
    if (c) {
      if (c.tamano_habitual) setTamano(c.tamano_habitual)
      if (c.hora_habitual) setHora(aOpcionDeHora(c.hora_habitual))
    }
  }

  const repetirAnterior = async () => {
    if (!clienteId || clienteId === 'nuevo') return
    setError(null)
    setAviso(null)
    try {
      const u = await ultimaOrdenMayorista(clienteId)
      if (!u) return setAviso('Este cliente todavía no tiene una orden anterior.')
      const nuevo = {}
      const conteo = { Mediana: 0, Grande: 0 }
      for (const e of u.empanadas) {
        nuevo[clave(e.productoId, e.tamano)] = (nuevo[clave(e.productoId, e.tamano)] ?? 0) + e.cantidad
        conteo[e.tamano] += e.cantidad
      }
      setCant(nuevo)
      if (u.hora) setHora(aOpcionDeHora(u.hora))
      setTamano(conteo.Grande > conteo.Mediana ? 'Grande' : 'Mediana')
      const porId = new Map(postres.map((p) => [p.id, p]))
      setLineasPostres(u.postres.map((p) => ({ productoId: p.productoId, nombre: porId.get(p.productoId)?.nombre ?? 'Producto', tamano: p.tamano, cantidad: p.cantidad })))
      setBase({ cant: nuevo, hora: u.hora ? aOpcionDeHora(u.hora) : null, postres: u.postres.length })
      setAviso(`Cargado de la orden ${u.numero}. Lo que cambies se marca en naranja.`)
    } catch (err) {
      setError(mensajeDeError(err))
    }
  }

  const totalManual = totalTexto.trim() ? Number(totalTexto.replace(',', '.')) : null
  const totalValido = totalManual === null || (Number.isFinite(totalManual) && totalManual > 0)
  const listo =
    clienteId && (clienteId !== 'nuevo' || nombreNuevo.trim()) && hora.trim() && (total > 0 || postresFinales.length > 0) && !borrador?.incompleto && totalValido && (!pagado || totalManual !== null)
  const cambio = (k) => base && (cant[k] ?? 0) !== (base.cant[k] ?? 0)

  const enviar = async (e) => {
    e.preventDefault()
    if (!listo || enviando) return
    setEnviando(true)
    setError(null)
    try {
      const empanadasOrden = Object.entries(cant)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => {
          const [productoId, t] = k.split('|')
          return { productoId, tamano: t, cantidad: n }
        })
      const r = await registrarOrdenMayorista({
        cliente: clienteId === 'nuevo' ? { nombre: nombreNuevo.trim() } : { id: clienteId },
        ...(sedeId ? { sedeId } : {}),
        fechaEntrega: fecha,
        hora: hora.trim(),
        empanadas: empanadasOrden,
        postres: postresFinales.map((l) => ({ productoId: l.productoId, tamano: l.tamano, cantidad: l.cantidad })),
        nota: nota.trim() || null,
        ...(totalManual !== null ? { total: totalManual } : {}),
        ...(pagado && totalManual !== null ? { cobro: { medio } } : {}),
      })
      setHecho({ numero: r.numero, fueraDeCorte: r.corte?.fueraDeCorte, cliente: cliente?.nombre ?? nombreNuevo.trim(), total: totalManual, pagado: pagado && totalManual !== null })
      onRegistrada?.()
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setEnviando(false)
    }
  }

  const limpiar = () => {
    setHecho(null)
    setClienteId('')
    setNombreNuevo('')
    setCant({})
    setLineasPostres([])
    setNota('')
    setAviso(null)
    setBase(null)
    setTotalTexto('')
    setPagado(false)
  }

  if (hecho) {
    return (
      <div className="rounded-2xl border border-borde bg-hueso p-5 text-center">
        <CheckCircle2 className="mx-auto text-ok" size={36} aria-hidden="true" />
        <p className="mt-2 text-lg font-bold">Orden {hecho.numero} registrada</p>
        <p className="mt-1 text-sm text-gris">
          {hecho.cliente} · {hecho.total ? `S/ ${hecho.total.toFixed(2)} · ${hecho.pagado ? 'pagado' : 'por cobrar'}` : 'el total queda por cotizar'}.
        </p>
        {hecho.fueraDeCorte && (
          <p className="mt-3 rounded-xl bg-acento-suave px-3 py-2 text-sm font-semibold text-acento-oscuro">
            Se registró fuera de corte: producción lo verá marcado.
          </p>
        )}
        <button type="button" onClick={limpiar} className="mt-4 h-11 w-full rounded-xl bg-tinta text-sm font-semibold text-white">
          Registrar otra orden
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={enviar} className="space-y-5">
      {corte?.fueraDeCorte && (
        <p role="status" className="rounded-xl bg-acento-suave px-3 py-2.5 text-sm font-semibold text-acento-oscuro">
          {corte.motivo === 'pasado_el_corte'
            ? `Ya pasó el corte de las ${CORTE_TEXTO}. Se registra igual, pero queda marcada como fuera de corte.`
            : 'Esta orden es para hoy o antes: queda marcada como fuera de corte.'}
        </p>
      )}

      {/* En escritorio cliente, hora y tamaño van en una fila con anchos acotados (no a lo ancho de toda la pantalla). */}
      <div className="space-y-4 md:grid md:grid-cols-[minmax(0,24rem)_minmax(0,30rem)] md:items-start md:gap-4 md:space-y-0">
      <div className="space-y-2">
        <label className="block text-sm font-semibold" htmlFor="may-cliente">
          Cliente
        </label>
        <select
          id="may-cliente"
          value={clienteId}
          onChange={(e) => elegirCliente(e.target.value)}
          className="h-12 w-full rounded-xl border border-borde bg-hueso px-3 text-base outline-none focus:border-acento"
        >
          <option value="">Elige un cliente…</option>
          {mayoristas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
          <option value="nuevo">+ Cliente nuevo</option>
        </select>
        {clienteId === 'nuevo' && (
          <input
            value={nombreNuevo}
            onChange={(e) => setNombreNuevo(e.target.value)}
            placeholder="Nombre del cliente"
            aria-label="Nombre del cliente nuevo"
            className="h-12 w-full rounded-xl border border-borde bg-hueso px-3 text-base outline-none focus:border-acento"
          />
        )}
        {clienteId && clienteId !== 'nuevo' && (
          <button
            type="button"
            onClick={repetirAnterior}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-acento-oscuro text-base font-bold text-white shadow-md shadow-acento/25 transition hover:brightness-110 active:scale-[0.99]"
          >
            <Repeat size={18} aria-hidden="true" />
            Repetir pedido habitual
          </button>
        )}
        {aviso && (
          <p role="status" className="text-xs font-semibold text-ok">
            {aviso}
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="mb-1 block text-sm font-semibold" htmlFor="may-hora">
            Hora de despacho
          </label>
          <SelectorHora id="may-hora" value={hora} onChange={setHora} className={base?.hora && base.hora !== hora ? 'border-acento bg-acento-suave font-semibold text-acento-oscuro' : ''} />
        </div>
        <div>
          <span className="mb-1 block text-sm font-semibold">Tamaño</span>
          <div role="group" aria-label="Tamaño de las empanadas" className="grid h-12 grid-cols-2 gap-1 rounded-xl bg-borde/60 p-1">
            {TAMANOS.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={tamano === t}
                onClick={() => setTamano(t)}
                className={`rounded-lg text-sm font-bold transition-colors ${tamano === t ? 'bg-tinta text-white' : 'text-gris'}`}
              >
                {t}
              </button>
            ))}
          </div>
          {cliente?.tamano_habitual && (
            <p className="mt-1 text-xs text-gris">
              {tamano === cliente.tamano_habitual ? `Habitual de ${cliente.nombre}.` : `Lo habitual de ${cliente.nombre} es ${cliente.tamano_habitual.toLowerCase()}.`}
            </p>
          )}
        </div>
      </div>
      </div>

      <div>
        <div className="mb-2 flex items-baseline justify-between">
          <h3 className="text-sm font-semibold">Empanadas {tamano.toLowerCase()}s por sabor</h3>
          <span className="text-xs font-semibold text-gris" aria-live="polite">
            {resumen.Mediana > 0 && `Medianas ${resumen.Mediana}`}
            {resumen.Mediana > 0 && resumen.Grande > 0 && ' · '}
            {resumen.Grande > 0 && `Grandes ${resumen.Grande}`}
            {total === 0 && 'Sin cantidades'}
          </span>
        </div>
        {/* Desde tablet los sabores van en columnas: se ven todos a la vez sin desperdiciar el ancho. */}
        <ul className="grid gap-px overflow-hidden rounded-2xl border border-borde bg-borde md:grid-cols-2 xl:grid-cols-3">
          {empanadas.map((p) => (
            <li key={p.id} className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors ${cambio(clave(p.id, tamano)) ? 'bg-acento-suave' : 'bg-hueso'}`}>
              <span className={`min-w-0 text-[15px] leading-snug ${cambio(clave(p.id, tamano)) ? 'font-bold text-acento-oscuro' : 'font-medium'}`}>
                {saborCorto(p.nombre)}
                {cambio(clave(p.id, tamano)) && <span className="ml-1.5 text-xs font-semibold">(antes {base.cant[clave(p.id, tamano)] ?? 0})</span>}
              </span>
              <Stepper
                valor={cant[clave(p.id, tamano)] ?? 0}
                onCambio={(n) => setCant((c) => ({ ...c, [clave(p.id, tamano)]: n }))}
                etiqueta={`${saborCorto(p.nombre)} ${tamano.toLowerCase()}`}
              />
            </li>
          ))}
        </ul>
        {resumen.Mediana > 0 && resumen.Grande > 0 && (
          <p className="mt-1 text-xs text-gris">Pidió de las dos medidas: cambia de tamaño arriba para ver o editar cada una.</p>
        )}
      </div>

      <ListaProductos
        titulo="Postres"
        vacio="Sin postres. Agrega los que pidió."
        productos={postres}
        lineas={lineasPostres}
        onCambio={setLineasPostres}
        onBorrador={setBorrador}
      />

      <div className="rounded-2xl border border-borde bg-hueso p-3.5">
        <h3 className="text-sm font-semibold">Venta y cobro</h3>
        <div className="mt-2 grid gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:items-start">
          <label className="block text-xs font-semibold text-gris" htmlFor="may-total">
            Total (S/)
            <input
              id="may-total"
              value={totalTexto}
              onChange={(e) => setTotalTexto(e.target.value.replace(/[^\d.,]/g, ''))}
              inputMode="decimal"
              placeholder="Por cotizar"
              className={`mt-1 h-12 w-full rounded-xl border bg-white px-3 text-base text-tinta outline-none focus:border-acento ${totalValido ? 'border-borde' : 'border-red-400'}`}
            />
            <span className="mt-1 block font-normal">Escríbelo a mano mientras no haya precios de mayoristas.</span>
          </label>
          <div>
            <div role="radiogroup" aria-label="Pago" className="grid h-12 grid-cols-2 gap-1 rounded-xl bg-borde/60 p-1">
              {[
                [false, 'Por cobrar'],
                [true, 'Pagado'],
              ].map(([valor, texto]) => (
                <button
                  key={texto}
                  type="button"
                  role="radio"
                  aria-checked={pagado === valor}
                  onClick={() => setPagado(valor)}
                  className={`rounded-lg text-sm font-bold transition-colors ${pagado === valor ? 'bg-tinta text-white' : 'text-gris'}`}
                >
                  {texto}
                </button>
              ))}
            </div>
            {pagado && (
              <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Medio de pago">
                {MEDIOS.map(([v, t]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={medio === v}
                    onClick={() => setMedio(v)}
                    className={`rounded-full px-3 py-1.5 text-sm font-semibold ${medio === v ? 'bg-acento-oscuro text-white' : 'border border-borde bg-white'}`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
            {pagado && totalManual === null && <p className="mt-1.5 text-xs font-semibold text-acento-oscuro">Para marcarla pagada escribe el total.</p>}
          </div>
        </div>
      </div>

      <div>
        <label className="mb-1 block text-sm font-semibold" htmlFor="may-nota">
          Nota (opcional)
        </label>
        <input
          id="may-nota"
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          className="h-12 w-full rounded-xl border border-borde bg-hueso px-3 text-base outline-none focus:border-acento"
        />
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <BarraRegistrar
        deshabilitado={!listo || enviando}
        texto={enviando ? 'Registrando…' : 'Registrar orden'}
        destino={destino}
        resumen={total > 0 || postresFinales.length > 0 ? `${total > 0 ? `${total} ${total === 1 ? 'empanada' : 'empanadas'}` : ''}${total > 0 && postresFinales.length > 0 ? ' · ' : ''}${postresFinales.length > 0 ? `${postresFinales.length} postre(s)` : ''} · ${totalManual ? `S/ ${totalManual.toFixed(2)}${pagado ? ' pagado' : ''}` : 'total por cotizar'}` : 'El total queda por cotizar.'}
      />
    </form>
  )
}
