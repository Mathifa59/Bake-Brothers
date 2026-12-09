import { useCallback, useEffect, useState } from 'react'
import { usoAlmacenamiento } from '../../lib/apiClient'
import { Tarjeta } from './ui'

const NOMBRE_BUCKET = {
  'whatsapp-media': 'Archivos de WhatsApp',
  catalogo: 'Fotos del catálogo',
}

function tamano(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.round(kb)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

const TONO = {
  normal: { barra: 'bg-ok', texto: 'text-ok' },
  aviso: { barra: 'bg-acento', texto: 'text-acento-oscuro' },
  lleno: { barra: 'bg-red-700', texto: 'text-red-700' },
}

function Barra({ titulo, uso }) {
  const pct = Math.round(uso.fraccion * 100)
  const tono = TONO[uso.nivel] ?? TONO.normal
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-tinta">{titulo}</p>
        <p className={`text-sm font-bold tabular-nums ${tono.texto}`}>{pct} %</p>
      </div>
      <div
        className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-borde/70"
        role="progressbar"
        aria-label={titulo}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, pct)}
      >
        <div className={`h-full rounded-full transition-[width] duration-700 ${tono.barra}`} style={{ width: `${Math.min(100, Math.max(pct, uso.bytes > 0 ? 1 : 0))}%` }} />
      </div>
      <p className="mt-1 text-xs text-gris tabular-nums">
        {tamano(uso.bytes)} de {tamano(uso.limiteBytes)}
      </p>
    </div>
  )
}

/** Ajustes → Almacenamiento (solo Administración): espacio de Supabase frente al límite del plan, con aviso desde el 70 %. */
export default function UsoAlmacenamiento() {
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState(null)
  const [cargando, setCargando] = useState(true)

  const cargar = useCallback(async () => {
    setCargando(true)
    setError(null)
    try {
      setDatos(await usoAlmacenamiento())
    } catch (err) {
      setError(err.detalle || err.message)
    } finally {
      setCargando(false)
    }
  }, [])

  useEffect(() => {
    cargar()
  }, [cargar])

  const peor = datos ? [datos.archivos, datos.base].find((u) => u.nivel === 'lleno') ?? [datos.archivos, datos.base].find((u) => u.nivel === 'aviso') : null

  return (
    <Tarjeta className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-tinta">Espacio en Supabase</p>
          <p className="text-xs text-gris">{datos ? `Plan ${datos.plan}` : 'Archivos y base de datos'}</p>
        </div>
        <button
          type="button"
          onClick={cargar}
          disabled={cargando}
          className="min-h-11 rounded-xl border border-borde bg-white px-3 text-sm font-semibold text-tinta transition hover:border-tinta/40 hover:bg-crema active:scale-[0.98] disabled:opacity-50"
        >
          {cargando ? 'Midiendo…' : 'Actualizar'}
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">
          No se pudo medir el espacio: {error}
        </p>
      )}

      {datos && (
        <>
          {peor && (
            <p role="status" className={`rounded-xl px-3 py-2 text-sm font-medium ${peor.nivel === 'lleno' ? 'bg-red-50 text-red-800' : 'bg-acento-suave text-acento-oscuro'}`}>
              {peor === datos.archivos ? 'Los archivos' : 'La base de datos'} {peor.nivel === 'lleno' ? 'llegaron al límite del plan' : `pasaron el ${Math.round(peor.fraccion * 100)} % del límite del plan`}.
              {' '}Conviene revisar el plan de Supabase o limpiar archivos antiguos.
            </p>
          )}
          <Barra titulo="Archivos (Storage)" uso={datos.archivos} />
          <ul className="space-y-1 border-l-2 border-borde pl-3">
            {datos.archivos.buckets.map((b) => (
              <li key={b.id} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-tinta">{NOMBRE_BUCKET[b.id] ?? b.id}</span>
                <span className="shrink-0 text-xs text-gris tabular-nums">
                  {tamano(b.bytes)} · {b.archivos} {b.archivos === 1 ? 'archivo' : 'archivos'}
                  {!b.completo && ' (parcial)'}
                </span>
              </li>
            ))}
          </ul>
          <Barra titulo="Base de datos" uso={datos.base} />
          {datos.avisos.map((a) => (
            <p key={a} className="text-xs text-acento-oscuro">
              {a}
            </p>
          ))}
          <p className="text-xs text-gris">
            Medido a las{' '}
            {new Date(datos.calculadoEn).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' })} · se
            avisa desde el 70 % del límite.
          </p>
        </>
      )}
    </Tarjeta>
  )
}
