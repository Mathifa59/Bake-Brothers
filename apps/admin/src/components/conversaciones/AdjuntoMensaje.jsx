import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Download, ExternalLink, FileText, MapPin, Maximize2, User, X, ZoomIn, ZoomOut } from 'lucide-react'
import { urlDeArchivoDeConversacion } from '../../lib/apiClient'

/**
 * Lo que mandó el cliente además del texto: foto, audio, documento, video, sticker, ubicación o contactos.
 * Los archivos viven en un bucket PRIVADO: se pide a la API una URL firmada que vence en 5 minutos (la API revisa los
 * permisos). Si un audio o video se queda sin URL a mitad de camino, se pide otra.
 */

const VIGENCIA_MS = 4 * 60_000

export function tamanoLegible(bytes) {
  if (bytes === null || bytes === undefined) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.0', '')} MB`
}

function useUrlArchivo(conversacionId, media) {
  const [estado, setEstado] = useState({ url: null, error: null, cargando: false })
  const pedidaEn = useRef(0)
  const guardado = media?.estado === 'guardado' && media?.id

  const pedir = useCallback(async () => {
    if (!guardado) return null
    setEstado((e) => ({ ...e, cargando: true, error: null }))
    try {
      const r = await urlDeArchivoDeConversacion(conversacionId, media.id)
      pedidaEn.current = Date.now()
      setEstado({ url: r.url, error: null, cargando: false })
      return r.url
    } catch (err) {
      setEstado({ url: null, error: err.detalle || err.message, vencido: err.codigo === 'ARCHIVO_VENCIDO', cargando: false })
      return null
    }
  }, [conversacionId, media?.id, guardado])

  useEffect(() => {
    pedir()
  }, [pedir])

  // URL vencida (más de 4 min): se pide otra antes de usarla.
  const vigente = useCallback(async () => (estado.url && Date.now() - pedidaEn.current < VIGENCIA_MS ? estado.url : pedir()), [estado.url, pedir])
  return { ...estado, pedir, vigente }
}

/** Abre o descarga un archivo con una URL recién firmada (la ventana se abre antes para que el celular no la bloquee). */
async function abrirArchivo(conversacionId, mediaId, descargar) {
  const ventana = descargar ? null : window.open('', '_blank')
  try {
    const r = await urlDeArchivoDeConversacion(conversacionId, mediaId, descargar)
    if (ventana) ventana.location.href = r.url
    else window.location.href = r.url
  } catch (err) {
    ventana?.close()
    window.alert(err.detalle || err.message)
  }
}

function ArchivoNoDisponible({ media }) {
  const texto =
    media.estado === 'vencido'
      ? 'Archivo borrado por antigüedad (se guardan 60 días). Si lo necesitas, pídeselo al cliente de nuevo.'
      : media.estado === 'muy_grande'
        ? `Archivo de ${tamanoLegible(media.tamanoBytes) || 'más de 25 MB'}: pasa el límite de 25 MB y no se guardó. Pídeselo al cliente por otro medio.`
        : 'No se pudo guardar este archivo cuando llegó. Pídele al cliente que lo reenvíe.'
  return (
    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
      <span>
        {media.nombreArchivo ? <b className="block break-all">{media.nombreArchivo}</b> : null}
        {texto}
      </span>
    </div>
  )
}

function Cargando({ alto = 'h-40' }) {
  return <div className={`${alto} w-56 max-w-full animate-pulse rounded-xl bg-borde/60`} aria-label="Cargando archivo" />
}

function ErrorCarga({ error, onReintentar }) {
  return (
    <div className="rounded-xl bg-red-50 px-3 py-2 text-[13px] text-red-700">
      {error}{' '}
      <button onClick={onReintentar} className="font-bold underline underline-offset-2">
        Reintentar
      </button>
    </div>
  )
}

/** Foto a pantalla completa, con zoom (botón o doble toque) y descarga. */
function VisorImagen({ url, onCerrar, onDescargar }) {
  const [zoom, setZoom] = useState(false)
  useEffect(() => {
    const alPulsar = (e) => e.key === 'Escape' && onCerrar()
    document.addEventListener('keydown', alPulsar)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', alPulsar)
      document.body.style.overflow = overflow
    }
  }, [onCerrar])
  return (
    <div role="dialog" aria-modal="true" aria-label="Foto" className="fixed inset-0 z-[100] flex flex-col bg-black">
      <div className="flex shrink-0 items-center justify-end gap-2 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button onClick={() => setZoom((z) => !z)} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20" aria-label={zoom ? 'Alejar' : 'Acercar'}>
          {zoom ? <ZoomOut size={20} /> : <ZoomIn size={20} />}
        </button>
        <button onClick={onDescargar} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20" aria-label="Descargar">
          <Download size={20} />
        </button>
        <button onClick={onCerrar} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20" aria-label="Cerrar">
          <X size={22} />
        </button>
      </div>
      <div className={`min-h-0 flex-1 overflow-auto ${zoom ? '' : 'grid place-items-center'}`} style={{ touchAction: 'pinch-zoom pan-x pan-y' }}>
        <img
          src={url}
          alt="Foto que mandó el cliente"
          onDoubleClick={() => setZoom((z) => !z)}
          className={zoom ? 'max-w-none' : 'max-h-full max-w-full object-contain'}
          style={zoom ? { width: '200%' } : undefined}
        />
      </div>
    </div>
  )
}

/** Medida de la foto en el chat: máximo 260 px de ancho y 320 px de alto, con su proporción real (sin espacio al costado). */
const FOTO_ANCHO_MAX = 260
const FOTO_ALTO_MAX = 320
function medidaFoto(natural) {
  if (!natural?.ancho || !natural?.alto) return { width: 220, height: 220 }
  const escala = Math.min(1, FOTO_ANCHO_MAX / natural.ancho, FOTO_ALTO_MAX / natural.alto)
  return { width: Math.round(natural.ancho * escala), height: Math.round(natural.alto * escala) }
}

function Foto({ conversacionId, media, esSticker }) {
  const { url, error, vencido, cargando, pedir } = useUrlArchivo(conversacionId, media)
  const [abierta, setAbierta] = useState(false)
  const [natural, setNatural] = useState(null)
  if (vencido) return <ArchivoNoDisponible media={{ ...media, estado: 'vencido' }} />
  if (error) return <ErrorCarga error={error} onReintentar={pedir} />
  if (!url || cargando) return <Cargando alto={esSticker ? 'h-28' : 'h-40'} />
  if (esSticker) {
    return <img src={url} alt="Sticker" className="h-28 w-28 object-contain" onError={pedir} />
  }
  const medida = medidaFoto(natural)
  return (
    <>
      <button
        onClick={() => setAbierta(true)}
        style={{ width: medida.width, aspectRatio: `${medida.width} / ${medida.height}` }}
        className="group relative block max-w-full overflow-hidden rounded-xl bg-borde/50"
        aria-label="Ver la foto en grande"
      >
        <img
          src={url}
          alt="Foto que mandó el cliente"
          onLoad={(e) => setNatural({ ancho: e.currentTarget.naturalWidth, alto: e.currentTarget.naturalHeight })}
          className="h-full w-full object-cover"
          onError={pedir}
        />
        <span className="absolute bottom-1.5 right-1.5 grid h-7 w-7 place-items-center rounded-full bg-black/45 text-white opacity-80 group-hover:opacity-100">
          <Maximize2 size={13} />
        </span>
      </button>
      {abierta && (
        <VisorImagen url={url} onCerrar={() => setAbierta(false)} onDescargar={() => abrirArchivo(conversacionId, media.id, true)} />
      )}
    </>
  )
}

function Reproductor({ conversacionId, media, video }) {
  const { url, error, vencido, cargando, pedir } = useUrlArchivo(conversacionId, media)
  if (vencido) return <ArchivoNoDisponible media={{ ...media, estado: 'vencido' }} />
  if (error) return <ErrorCarga error={error} onReintentar={pedir} />
  if (!url || cargando) return <Cargando alto={video ? 'h-40' : 'h-12'} />
  return (
    <div className="flex w-full flex-col gap-1">
      {video ? (
        <video src={url} controls playsInline preload="metadata" className="max-h-80 w-[260px] max-w-full rounded-xl bg-black" onError={pedir} />
      ) : (
        <audio src={url} controls preload="metadata" className="w-full min-w-0" onError={pedir} />
      )}
      <button
        onClick={() => abrirArchivo(conversacionId, media.id, true)}
        className="self-start text-[12px] font-semibold text-gris underline-offset-2 hover:underline"
      >
        Descargar{media.tamanoBytes ? ` · ${tamanoLegible(media.tamanoBytes)}` : ''}
      </button>
    </div>
  )
}

function Documento({ conversacionId, media }) {
  const ext = (media.nombreArchivo?.match(/\.([a-z0-9]+)$/i)?.[1] ?? media.mimeType?.split('/')[1] ?? 'archivo').toUpperCase()
  return (
    <div className="flex w-full min-w-0 flex-col gap-2 rounded-xl border border-borde bg-crema/60 p-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white text-acento-oscuro">
          <FileText size={20} aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold">{media.nombreArchivo ?? 'Documento'}</span>
          <span className="block text-[12px] text-gris">
            {ext}
            {media.tamanoBytes ? ` · ${tamanoLegible(media.tamanoBytes)}` : ''}
          </span>
        </span>
      </div>
      <div className="flex gap-2">
        <button
          onClick={() => abrirArchivo(conversacionId, media.id, false)}
          className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-tinta px-3 text-sm font-semibold text-white hover:bg-tinta/90"
        >
          <ExternalLink size={15} aria-hidden /> Abrir
        </button>
        <button
          onClick={() => abrirArchivo(conversacionId, media.id, true)}
          className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-borde bg-white px-3 text-sm font-semibold hover:bg-crema"
        >
          <Download size={15} aria-hidden /> Descargar
        </button>
      </div>
    </div>
  )
}

export function Ubicacion({ ubicacion }) {
  const q = `${ubicacion.latitud},${ubicacion.longitud}`
  return (
    <a
      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-w-0 items-center gap-2.5 rounded-xl border border-borde bg-crema/60 p-2.5 hover:bg-crema"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white text-acento-oscuro">
        <MapPin size={20} aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-bold">{ubicacion.nombre ?? 'Ubicación compartida'}</span>
        {ubicacion.direccion && <span className="block text-[12px] text-gris">{ubicacion.direccion}</span>}
        <span className="mt-0.5 flex items-center gap-1 text-[12px] font-semibold text-acento-oscuro">
          Abrir en Google Maps <ExternalLink size={12} aria-hidden />
        </span>
      </span>
    </a>
  )
}

export function Contactos({ contactos }) {
  return (
    <div className="flex flex-col gap-1.5">
      {contactos.map((c, i) => (
        <div key={i} className="flex min-w-0 items-center gap-2.5 rounded-xl border border-borde bg-crema/60 p-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-gris">
            <User size={18} aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold">{c.nombre}</span>
            {c.telefonos?.map((t) => (
              <a key={t} href={`tel:${t.replace(/[^\d+]/g, '')}`} className="block text-[13px] text-acento-oscuro underline-offset-2 hover:underline">
                {t}
              </a>
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

/** El archivo del mensaje (sin el texto). */
export default function AdjuntoMensaje({ conversacionId, media }) {
  if (!media) return null
  if (media.estado !== 'guardado' || !media.id) return <ArchivoNoDisponible media={media} />
  switch (media.tipo) {
    case 'image':
      return <Foto conversacionId={conversacionId} media={media} />
    case 'sticker':
      return <Foto conversacionId={conversacionId} media={media} esSticker />
    case 'audio':
      return <Reproductor conversacionId={conversacionId} media={media} />
    case 'video':
      return <Reproductor conversacionId={conversacionId} media={media} video />
    default:
      return <Documento conversacionId={conversacionId} media={media} />
  }
}
