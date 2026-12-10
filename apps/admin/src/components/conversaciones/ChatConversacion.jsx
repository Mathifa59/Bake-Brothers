import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowDown, ArrowLeft, Bot, Check, CheckCheck, FileText, Lock, MessageSquareText, MoreVertical, Paperclip, Plus, Send, UserCheck, UserRound, X, XCircle } from 'lucide-react'
import { estadoVentana24h, ultimos9 } from '@bakebrothers/domain'
import { Pill } from '../bakeos/ui'
import PanelContexto from './PanelContexto'
import RespuestasRapidas from './RespuestasRapidas'
import SelectorPlantilla from './SelectorPlantilla'
import AdjuntoMensaje, { Contactos, Ubicacion } from './AdjuntoMensaje'
import HojaAdjunto from './HojaAdjunto'
import {
  ESTADOS_BANDEJA,
  agruparPorDia,
  mensajeDeErrorDeEnvio,
  motivoDeConversacion,
  nombreDeConversacion,
  telefonoDeConversacion,
} from '../../utils/conversaciones'

const ETIQUETAS_MEDIA = ['📷 Foto', '🎤 Audio', '🎤 Nota de voz', '📄 Documento', '🎬 Video', 'Sticker']

/** Texto a mostrar debajo de un archivo: el pie si el texto es solo la etiqueta («📷 Foto · pie»), si no el texto. */
function textoDeBurbuja(m) {
  if (m.ubicacion || m.contactos) return m.pie ?? ''
  if (m.media && ETIQUETAS_MEDIA.some((e) => m.texto?.startsWith(e))) return m.pie ?? ''
  return m.texto
}

/** Estado de entrega de un mensaje nuestro (bot o persona), con los mismos signos que WhatsApp. */
function MarcaEntrega({ m }) {
  const estado = m.entrega?.estado ?? (m.wamid ? 'enviado' : null)
  if (!estado || estado === 'fallido') return null
  if (estado === 'enviado') return <Check size={14} className="text-gris" aria-label="Enviado" />
  if (estado === 'entregado') return <CheckCheck size={14} className="text-gris" aria-label="Entregado" />
  return <CheckCheck size={14} className="text-sky-600" aria-label="Leído" />
}

function Burbuja({ m, conversacionId }) {
  const esCliente = m.rol === 'cliente'
  const esBot = m.rol === 'bot'
  // Una reacción (👍 a un mensaje) se ve chiquita, sin burbuja.
  if (m.tipo === 'reaction') {
    return <p className="self-start px-2 text-[12px] text-gris">{m.texto} · {m.hora}</p>
  }
  const noSoportado = typeof m.tipo === 'string' && m.tipo.startsWith('no_soportado')
  const esSticker = m.media?.tipo === 'sticker' && m.media?.estado === 'guardado'
  const estilo = esSticker
    ? 'self-start bg-transparent text-tinta'
    : noSoportado
      ? 'self-start border border-dashed border-amber-300 bg-amber-50 text-amber-900'
      : esCliente
        ? 'self-start border border-borde bg-white text-tinta'
        : esBot
          ? 'self-end bg-lila-suave text-tinta'
          : 'self-end bg-ok-suave text-tinta'
  const quien = esCliente ? null : esBot ? 'Bot' : (m.autor ?? 'Equipo')
  const texto = textoDeBurbuja(m)
  const conAdjunto = Boolean(m.media || m.ubicacion || m.contactos)
  const fallido = !esCliente && m.entrega?.estado === 'fallido'
  // Foto o video guardados: marco fino (como WhatsApp) y la burbuja toma el ancho de la imagen, sin espacio al costado.
  const enMarco = !esSticker && ['image', 'video'].includes(m.media?.tipo) && m.media?.estado === 'guardado'
  const conAncho = conAdjunto && !enMarco && !esSticker
  const px = enMarco ? 'px-1.5' : ''
  return (
    <div
      className={`flex min-w-0 max-w-[75%] flex-col rounded-2xl text-[15px] leading-snug lg:max-w-[min(75%,560px)] ${enMarco ? 'gap-1 p-1' : 'gap-1.5 px-3 py-1.5'} ${conAncho ? 'w-[260px]' : ''} ${estilo} ${fallido ? 'ring-2 ring-red-500' : ''}`}
    >
      {quien && <span className={`text-[11px] font-bold ${px} ${esBot ? 'text-lila' : 'text-ok'}`}>{quien}</span>}
      {m.media && <AdjuntoMensaje conversacionId={conversacionId} media={m.media} />}
      {m.ubicacion && <Ubicacion ubicacion={m.ubicacion} />}
      {m.contactos && <Contactos contactos={m.contactos} />}
      {texto ? <p className={`whitespace-pre-wrap break-words ${px} ${noSoportado ? 'italic' : ''}`}>{texto}</p> : null}
      {noSoportado && <p className="text-[12px]">Ábrelo en el celular de la tienda o pídele al cliente que lo mande de otra forma.</p>}
      {fallido && (
        <div role="alert" className="flex gap-1.5 rounded-xl bg-red-50 px-2.5 py-2 text-[12.5px] leading-snug text-red-800">
          <AlertTriangle size={15} className="mt-px shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-bold">No se entregó al cliente</p>
            <p>{m.entrega.error?.motivo ?? 'Meta no entregó el mensaje.'}</p>
            {m.entrega.error?.detalleMeta && <p className="mt-0.5 break-words text-[11px] opacity-75">{m.entrega.error.detalleMeta}</p>}
          </div>
        </div>
      )}
      <span className={`flex items-center gap-1 self-end text-[10.5px] text-gris ${enMarco ? 'px-1.5 pb-0.5' : ''}`}>
        {m.plantilla ? `Plantilla · ${m.hora}` : m.hora}
        {!esCliente && <MarcaEntrega m={m} />}
      </span>
    </div>
  )
}


/** ¿Pantalla de celular o tablet? (el chat ocupa toda la pantalla por debajo de `lg`). */
function useEsCelular() {
  const consulta = '(max-width: 1023px)'
  const [es, setEs] = useState(() => !!window.matchMedia?.(consulta).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(consulta)
    if (!mq) return undefined
    const cambio = () => setEs(mq.matches)
    mq.addEventListener('change', cambio)
    return () => mq.removeEventListener('change', cambio)
  }, [])
  return es
}

/**
 * En celular el chat es una pantalla completa fija. Su alto es el de la parte VISIBLE de la pantalla
 * (`visualViewport`), que se achica cuando aparece el teclado: así el cuadro de escribir nunca queda tapado. Mientras
 * está abierto, la página de atrás no se desplaza (sin rebote ni scroll horizontal).
 */
function usePantallaCompleta(activo) {
  const [caja, setCaja] = useState(null)
  useLayoutEffect(() => {
    if (!activo) {
      setCaja(null)
      return undefined
    }
    const vv = window.visualViewport
    const medir = () => setCaja({ alto: Math.round(vv?.height ?? window.innerHeight), arriba: Math.round(vv?.offsetTop ?? 0) })
    medir()
    vv?.addEventListener('resize', medir)
    vv?.addEventListener('scroll', medir)
    window.addEventListener('resize', medir)
    const html = document.documentElement
    const antes = { overflow: html.style.overflow, overscroll: html.style.overscrollBehavior, body: document.body.style.overflow }
    html.style.overflow = 'hidden'
    html.style.overscrollBehavior = 'none'
    document.body.style.overflow = 'hidden'
    return () => {
      vv?.removeEventListener('resize', medir)
      vv?.removeEventListener('scroll', medir)
      window.removeEventListener('resize', medir)
      html.style.overflow = antes.overflow
      html.style.overscrollBehavior = antes.overscroll
      document.body.style.overflow = antes.body
    }
  }, [activo])
  return caja
}

/**
 * Desplazamiento de los mensajes, como WhatsApp: al abrir baja al último; si llega uno nuevo baja solo si ya estabas
 * abajo (si no, cuenta los nuevos para el botón «↓ nuevos mensajes»). Las fotos que terminan de cargar no te sacan
 * del final.
 */
function useDesplazamiento(claveConversacion, cantidad) {
  const caja = useRef(null)
  const contenido = useRef(null)
  const pegado = useRef(true)
  const previa = useRef(cantidad)
  const [abajo, setAbajo] = useState(true)
  const [nuevos, setNuevos] = useState(0)

  const bajar = useCallback((suave) => {
    const el = caja.current
    if (!el) return
    pegado.current = true
    el.scrollTo({ top: el.scrollHeight, behavior: suave ? 'smooth' : 'auto' })
    setAbajo(true)
    setNuevos(0)
  }, [])

  // Al cambiar de conversación: al final, sin animación.
  useLayoutEffect(() => {
    previa.current = cantidad
    bajar(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveConversacion, bajar])

  // Mensaje nuevo.
  useLayoutEffect(() => {
    const llegaron = cantidad - previa.current
    previa.current = cantidad
    if (llegaron <= 0) return
    if (pegado.current) bajar(false)
    else setNuevos((n) => n + llegaron)
  }, [cantidad, bajar])

  // Contenido que crece después (una foto que termina de cargar, el teclado que achica la caja).
  useEffect(() => {
    if (!caja.current || !contenido.current || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => {
      if (pegado.current && caja.current) caja.current.scrollTop = caja.current.scrollHeight
    })
    ro.observe(contenido.current)
    ro.observe(caja.current)
    return () => ro.disconnect()
  }, [claveConversacion])

  const alDesplazar = useCallback(() => {
    const el = caja.current
    if (!el) return
    const cerca = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    pegado.current = cerca
    setAbajo(cerca)
    if (cerca) setNuevos(0)
  }, [])

  return { caja, contenido, abajo, nuevos, bajar, alDesplazar }
}

/** Una línea chica con el tiempo que queda de la ventana de 24 h de WhatsApp. */
function LineaVentana({ ventana }) {
  const poca = ventana.abierta && ventana.restanteMs < 2 * 3_600_000
  const color = !ventana.abierta ? 'text-red-700' : poca ? 'text-amber-700' : 'text-ok'
  return (
    <p className={`truncate px-1 text-[11.5px] font-semibold ${color}`} role="status">
      {ventana.abierta ? `${ventana.texto} para responder con texto libre` : 'Pasaron 24 h desde el último mensaje del cliente: solo plantillas'}
    </p>
  )
}

/** Menú ⋮ de la barra superior. */
function MenuAcciones({ abierto, onCerrar, children }) {
  const ref = useRef(null)
  useEffect(() => {
    if (!abierto) return undefined
    const fuera = (e) => !ref.current?.contains(e.target) && !e.target.closest?.('[aria-haspopup="menu"]') && onCerrar()
    const tecla = (e) => e.key === 'Escape' && onCerrar()
    document.addEventListener('pointerdown', fuera)
    document.addEventListener('keydown', tecla)
    return () => {
      document.removeEventListener('pointerdown', fuera)
      document.removeEventListener('keydown', tecla)
    }
  }, [abierto, onCerrar])
  if (!abierto) return null
  return (
    <div ref={ref} role="menu" className="absolute right-2 top-full z-20 mt-1 w-60 overflow-hidden rounded-2xl border border-borde bg-white py-1 shadow-xl">
      {children}
    </div>
  )
}

function ItemMenu({ icono: Icono, children, onClick, to, aviso }) {
  const clase = 'flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-medium text-tinta hover:bg-crema disabled:opacity-50'
  const contenido = (
    <>
      <Icono size={18} className="shrink-0 text-gris" aria-hidden="true" />
      <span className="min-w-0 flex-1">{children}</span>
      {aviso && <span className="h-2 w-2 shrink-0 rounded-full bg-acento-oscuro" aria-label={aviso} />}
    </>
  )
  return to ? (
    <Link role="menuitem" to={to} className={clase}>
      {contenido}
    </Link>
  ) : (
    <button role="menuitem" type="button" onClick={onClick} className={clase}>
      {contenido}
    </button>
  )
}

/**
 * Chat de una conversación. En celular ocupa TODA la pantalla (se oculta el menú de módulos): arriba una sola barra
 * (volver, nombre y teléfono, estado y ⋮), en medio solo los mensajes —lo único que se desplaza— y abajo el cuadro de
 * escribir, siempre a la vista. En escritorio va al lado de la lista, con la misma estructura.
 */
export default function ChatConversacion({
  conversacion,
  cliente,
  ahora,
  esAdmin,
  sedes,
  trabajando,
  errorAccion,
  onLimpiarError,
  onVolver,
  onTomar,
  onDevolver,
  onCerrar,
  onAsignarSede,
  onEnviar,
  onEnviarPlantilla,
  onEnviarAdjunto,
  respuestas,
}) {
  const [texto, setTexto] = useState('')
  const [menu, setMenu] = useState(false)
  const [verDatos, setVerDatos] = useState(false)
  const [verRapidas, setVerRapidas] = useState(false)
  const [verPlantillas, setVerPlantillas] = useState(false)
  const [adjunto, setAdjunto] = useState(null) // archivo elegido, en vista previa
  const [avisoAdjuntoCerrado, setAvisoAdjuntoCerrado] = useState(false)
  const selectorArchivo = useRef(null)
  const cuadro = useRef(null)
  const [pedidosRelacionados, setPedidosRelacionados] = useState([])
  const [sedeParaTomar, setSedeParaTomar] = useState('')

  const esCelular = useEsCelular()
  const pantalla = usePantallaCompleta(esCelular)
  const ocupado = trabajando === conversacion.id
  const estado = ESTADOS_BANDEJA[conversacion.estado] ?? ESTADOS_BANDEJA.activa
  const motivoBase = motivoDeConversacion(conversacion)
  const hayPagoPorRevisar = pedidosRelacionados.some((p) => p.pago_reportado && !p.pago_resultado)
  const ventana = useMemo(() => estadoVentana24h(conversacion.historial ?? [], ahora), [conversacion.historial, ahora])
  const grupos = useMemo(() => agruparPorDia(conversacion.historial, ahora), [conversacion.historial, ahora])
  const esWhatsApp = conversacion.canal === 'whatsapp'
  // Tres situaciones: con el bot o cerrada (hay que tomarla) · tomada pero pasaron 24 h (plantilla) · se puede escribir.
  const tomada = conversacion.estado === 'escalada' || conversacion.estado === 'atendida_por_operador'
  const esperando = conversacion.estado === 'escalada'
  const ventanaCerrada = esWhatsApp && !ventana.abierta
  const nombre = nombreDeConversacion(conversacion, cliente ? new Map([[ultimos9(conversacion.external_id), cliente]]) : null)
  const telefono = telefonoDeConversacion(conversacion)
  const desp = useDesplazamiento(conversacion.id, conversacion.historial?.length ?? 0)

  useEffect(() => {
    setTexto('')
    setMenu(false)
    setVerDatos(false)
    setVerRapidas(false)
    setVerPlantillas(false)
    setAdjunto(null)
    setAvisoAdjuntoCerrado(false)
    onLimpiarError()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversacion.id])

  // El cuadro crece con el texto (hasta 5 líneas) y vuelve a una línea al enviar.
  useLayoutEffect(() => {
    const el = cuadro.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }, [texto])

  const enviar = async () => {
    if (!tomada || ventanaCerrada || !texto.trim() || ocupado) return
    const ok = await onEnviar(conversacion, texto)
    if (ok) {
      setTexto('')
      desp.bajar(true)
    }
  }

  const accion = (fn) => () => {
    setMenu(false)
    fn()
  }
  const tomar = () => onTomar(conversacion, sedeParaTomar)
  const cerrarMenu = useCallback(() => setMenu(false), [])

  const crearPedidoUrl = `/nuevo-pedido?${new URLSearchParams({
    telefono: conversacion.external_id,
    nombre: cliente?.nombre ?? '',
    conversacion: conversacion.id,
  }).toString()}`

  const botonGrande = 'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-tinta px-4 text-[15px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50'

  return (
    <section
      style={pantalla ? { height: pantalla.alto, top: pantalla.arriba } : undefined}
      className="fixed inset-x-0 top-0 z-50 flex h-[100dvh] flex-col overflow-hidden bg-crema lg:static lg:z-auto lg:h-full lg:rounded-2xl lg:border lg:border-borde"
      aria-label={`Conversación con ${nombre}`}
    >
      {/* Barra superior: una sola línea. */}
      <header className="relative shrink-0 border-b border-borde bg-hueso pt-[env(safe-area-inset-top)]">
        <div className="flex h-14 items-center gap-1 px-1">
          <button onClick={onVolver} aria-label="Volver a la lista" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-tinta hover:bg-borde/50 lg:hidden">
            <ArrowLeft size={21} aria-hidden="true" />
          </button>
          <div className="min-w-0 flex-1 pl-1 lg:pl-3">
            <h2 className="truncate text-[15.5px] font-bold leading-tight">{nombre}</h2>
            <p className="truncate text-[12px] leading-tight text-gris">
              {nombre !== telefono ? telefono : (conversacion.sedes?.nombre ?? 'Sin local')}
              {nombre !== telefono && conversacion.sedes?.nombre ? ` · ${conversacion.sedes.nombre}` : ''}
            </p>
          </div>
          <Pill tono={estado.tono} className="shrink-0 px-2! py-0.5! text-[10.5px]!">
            {estado.texto}
          </Pill>
          <button
            type="button"
            onClick={() => setMenu((v) => !v)}
            aria-label="Más acciones"
            aria-haspopup="menu"
            aria-expanded={menu}
            className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full text-tinta hover:bg-borde/50"
          >
            <MoreVertical size={20} aria-hidden="true" />
            {hayPagoPorRevisar && <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full border-2 border-hueso bg-acento-oscuro" aria-label="Pago por revisar" />}
          </button>
        </div>
        <MenuAcciones abierto={menu} onCerrar={cerrarMenu}>
          {conversacion.estado !== 'atendida_por_operador' && (
            <ItemMenu icono={UserCheck} onClick={accion(tomar)}>
              Tomar conversación
            </ItemMenu>
          )}
          {(conversacion.estado === 'atendida_por_operador' || conversacion.estado === 'cerrada') && (
            <ItemMenu icono={Bot} onClick={accion(() => onDevolver(conversacion))}>
              Devolver al bot
            </ItemMenu>
          )}
          {conversacion.estado !== 'cerrada' && (
            <ItemMenu icono={XCircle} onClick={accion(() => onCerrar(conversacion))}>
              Cerrar
            </ItemMenu>
          )}
          <ItemMenu icono={Plus} to={crearPedidoUrl}>
            Crear pedido
          </ItemMenu>
          <ItemMenu icono={UserRound} onClick={accion(() => setVerDatos(true))} aviso={hayPagoPorRevisar ? 'Pago por revisar' : null}>
            Datos del cliente{hayPagoPorRevisar ? ' · pago por revisar' : ''}
          </ItemMenu>
        </MenuAcciones>
      </header>

      {/* Mensajes: lo único que se desplaza. */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={desp.caja}
          onScroll={desp.alDesplazar}
          className="h-full overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-2"
          aria-live="polite"
        >
          <div ref={desp.contenido} className="flex flex-col gap-1">
            {grupos.length === 0 && <p className="py-6 text-center text-sm text-gris">Sin mensajes todavía.</p>}
            {grupos.map((g) => (
              <div key={g.etiqueta} className="flex flex-col gap-1.5">
                <p className="sticky top-0 z-[1] my-2 self-center rounded-full bg-borde/90 px-3 py-1 text-[11px] font-bold text-gris backdrop-blur">{g.etiqueta}</p>
                {g.mensajes.map((m) => (
                  <Burbuja key={m._i} m={m} conversacionId={conversacion.id} />
                ))}
              </div>
            ))}
          </div>
        </div>
        {!desp.abajo && (
          <button
            type="button"
            onClick={() => desp.bajar(true)}
            className={`absolute bottom-3 right-3 flex h-10 items-center gap-1.5 rounded-full border border-borde bg-white px-3 text-[13px] font-semibold text-tinta shadow-lg ${desp.nuevos ? '' : 'w-10 justify-center px-0'}`}
            aria-label={desp.nuevos ? `${desp.nuevos} nuevos mensajes: bajar` : 'Bajar al último mensaje'}
          >
            <ArrowDown size={17} aria-hidden="true" />
            {desp.nuevos ? `${desp.nuevos} ${desp.nuevos === 1 ? 'nuevo mensaje' : 'nuevos mensajes'}` : null}
          </button>
        )}
      </div>

      {/* Abajo, fijo: avisos, la ventana de 24 h en una línea y el cuadro de escribir. */}
      <footer className="shrink-0 border-t border-borde bg-hueso px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5">
        {errorAccion && !verPlantillas && !adjunto && (
          <p role="alert" className="mb-1.5 rounded-xl bg-red-50 px-3 py-2 text-[13px] text-red-700">
            {mensajeDeErrorDeEnvio(errorAccion)}
            {errorAccion.detalle && typeof errorAccion.detalle === 'string' ? <span className="block break-words text-xs opacity-80">{errorAccion.detalle}</span> : null}
          </p>
        )}

        {verRapidas && tomada && !ventanaCerrada && (
          <div className="mb-1.5 max-h-[40dvh] overflow-y-auto">
            <RespuestasRapidas
              respuestas={respuestas.respuestas}
              esAdmin={esAdmin}
              error={respuestas.error}
              onElegir={(t) => {
                setTexto(t)
                setVerRapidas(false)
                cuadro.current?.focus()
              }}
              onGuardar={respuestas.guardar}
              onBorrar={respuestas.borrar}
              onCerrar={() => setVerRapidas(false)}
            />
          </div>
        )}

        {esWhatsApp && <LineaVentana ventana={ventana} />}

        {!tomada ? (
          <div className="mt-1 flex flex-col gap-1.5">
            <p className="px-1 text-[13px] text-gris">
              {conversacion.estado === 'activa' ? 'La está atendiendo el bot. Tómala para escribirle tú.' : 'La conversación está cerrada. Tómala para volver a escribirle.'}
            </p>
            <button type="button" onClick={tomar} disabled={ocupado} className={botonGrande}>
              <UserCheck size={18} aria-hidden="true" /> Tomar conversación
            </button>
          </div>
        ) : (
          <>
            {/* «Esperando persona»: un solo botón, justo encima del cuadro de escribir. */}
            {esperando && (
              <button type="button" onClick={tomar} disabled={ocupado} className={`${botonGrande} mt-1`}>
                <UserCheck size={18} aria-hidden="true" /> Tomar conversación
              </button>
            )}
            {ventanaCerrada ? (
              <div className="mt-1.5 flex flex-col gap-1.5">
                {avisoAdjuntoCerrado && (
                  <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
                    Fotos y PDF tampoco se pueden enviar pasadas las 24 horas. Manda primero una plantilla; cuando el cliente responda, podrás adjuntar.
                  </p>
                )}
                <div className="flex gap-2">
                  {onEnviarAdjunto && (
                    <button
                      type="button"
                      onClick={() => setAvisoAdjuntoCerrado((v) => !v)}
                      aria-label="Adjuntar foto o PDF (no disponible: ventana de 24 horas cerrada)"
                      aria-expanded={avisoAdjuntoCerrado}
                      className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-dashed border-borde bg-white text-gris/60 transition hover:text-gris"
                    >
                      <Paperclip size={18} aria-hidden="true" />
                    </button>
                  )}
                  <button type="button" onClick={() => setVerPlantillas(true)} disabled={ocupado} className={`${esperando ? 'border border-tinta bg-white !text-tinta' : ''} ${botonGrande} !w-auto flex-1`}>
                    <FileText size={18} aria-hidden="true" /> Elegir una plantilla
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-1.5 flex items-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setVerRapidas((v) => !v)}
                  aria-label="Respuestas rápidas"
                  aria-expanded={verRapidas}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-gris hover:bg-borde/50 hover:text-tinta"
                >
                  <MessageSquareText size={20} aria-hidden="true" />
                </button>
                {onEnviarAdjunto && (
                  <>
                    <button
                      type="button"
                      onClick={() => selectorArchivo.current?.click()}
                      disabled={ocupado}
                      aria-label="Adjuntar foto o PDF"
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-gris hover:bg-borde/50 hover:text-tinta disabled:opacity-40"
                    >
                      <Paperclip size={20} aria-hidden="true" />
                    </button>
                    <input
                      ref={selectorArchivo}
                      type="file"
                      accept="image/*,application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        e.target.value = ''
                        if (f) {
                          onLimpiarError()
                          setAdjunto(f)
                        }
                      }}
                    />
                  </>
                )}
                <textarea
                  ref={cuadro}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !esCelular) {
                      e.preventDefault()
                      enviar()
                    }
                  }}
                  rows={1}
                  placeholder="Escribe un mensaje"
                  aria-label="Respuesta"
                  className="max-h-[132px] min-h-11 min-w-0 flex-1 resize-none rounded-3xl border border-borde bg-white px-4 py-2.5 text-[16px] leading-snug outline-none focus:border-acento"
                />
                <button
                  type="button"
                  onClick={enviar}
                  disabled={!texto.trim() || ocupado}
                  aria-label="Enviar"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-tinta text-white transition-opacity disabled:opacity-35"
                >
                  <Send size={18} aria-hidden="true" />
                </button>
              </div>
            )}
          </>
        )}
      </footer>

      {/* Datos del cliente: hoja desde abajo. El panel se monta siempre (alimenta el aviso «pago por revisar»). */}
      <div className={verDatos ? 'fixed inset-0 z-[70] flex items-end justify-center bg-tinta/45 lg:items-center lg:p-4' : 'hidden'} onClick={() => setVerDatos(false)} role="presentation">
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Datos del cliente"
          onClick={(e) => e.stopPropagation()}
          className="flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-crema shadow-2xl lg:max-w-lg lg:rounded-3xl"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-borde px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-base font-bold">{nombre}</p>
              <p className="truncate text-[12px] text-gris">{telefono}</p>
            </div>
            <button onClick={() => setVerDatos(false)} aria-label="Cerrar datos del cliente" className="grid h-11 w-11 place-items-center rounded-full hover:bg-borde/50">
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <div className="flex flex-col gap-2 overflow-y-auto overscroll-contain p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="flex flex-wrap gap-1.5">
              <Pill tono={estado.tono}>{estado.texto}</Pill>
              {motivoBase && <Pill tono="prioridad">{motivoBase.etiqueta}</Pill>}
              {hayPagoPorRevisar && <Pill tono="prioridad">Pago por revisar</Pill>}
              {conversacion.estado === 'atendida_por_operador' && conversacion.contexto?.atendidaPor?.nombre && (
                <Pill tono="ok">Atiende: {conversacion.contexto.atendidaPor.nombre}</Pill>
              )}
            </div>
            {esAdmin ? (
              <label className="flex items-center gap-2 rounded-2xl border border-borde bg-hueso p-3 text-sm">
                <span className="text-gris">Local</span>
                <select
                  value={conversacion.sede_id ?? sedeParaTomar}
                  onChange={(e) => (conversacion.sede_id || e.target.value === '' ? onAsignarSede(conversacion, e.target.value) : setSedeParaTomar(e.target.value))}
                  className="min-h-11 min-w-0 flex-1 rounded-xl border border-borde bg-white px-3 text-sm font-semibold outline-none focus:border-acento"
                >
                  <option value="">Sin local</option>
                  {sedes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nombre}
                    </option>
                  ))}
                </select>
                {!conversacion.sede_id && sedeParaTomar && (
                  <button onClick={() => onAsignarSede(conversacion, sedeParaTomar)} className="min-h-11 shrink-0 rounded-xl border border-borde px-3 text-sm font-semibold">
                    Asignar
                  </button>
                )}
              </label>
            ) : (
              <p className="flex items-center gap-2 rounded-2xl border border-borde bg-hueso px-3 py-2.5 text-sm">
                <Lock size={14} className="text-gris" aria-hidden="true" /> Local: <b>{conversacion.sedes?.nombre ?? 'Sin local'}</b>
              </p>
            )}
            <PanelContexto conversacion={conversacion} cliente={cliente} alCargarPedidos={setPedidosRelacionados} />
          </div>
        </div>
      </div>

      {adjunto && (
        <HojaAdjunto
          archivo={adjunto}
          ocupado={ocupado}
          errorAccion={errorAccion}
          onEnviar={async (archivo, pie) => {
            const ok = await onEnviarAdjunto(conversacion, archivo, pie)
            if (ok) {
              setAdjunto(null)
              desp.bajar(true)
            }
          }}
          onCerrar={() => {
            setAdjunto(null)
            onLimpiarError()
          }}
        />
      )}

      {verPlantillas && (
        <SelectorPlantilla
          conversacionId={conversacion.id}
          ocupado={ocupado}
          errorAccion={errorAccion}
          onEnviar={(datos) => onEnviarPlantilla(conversacion, datos)}
          onCerrar={() => {
            setVerPlantillas(false)
            onLimpiarError()
          }}
        />
      )}
    </section>
  )
}
