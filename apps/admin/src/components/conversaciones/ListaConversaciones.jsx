import { Search } from 'lucide-react'
import { Pill } from '../bakeos/ui'
import {
  ESTADOS_BANDEJA,
  FILTROS_BANDEJA,
  haceCuanto,
  mensajesSinResponder,
  motivoDeConversacion,
  nombreDeConversacion,
  ultimoMensaje,
} from '../../utils/conversaciones'

/** Lista de la bandeja: filtros, local, buscador y una fila por conversación (lo que espera una persona, primero). */
export default function ListaConversaciones({
  conversaciones,
  todas,
  clientes,
  ahora,
  seleccionadoId,
  onSeleccionar,
  filtro,
  onFiltro,
  sedes,
  filtroSede,
  onFiltroSede,
  busqueda,
  onBusqueda,
}) {
  const cuenta = (f) => todas.filter(f.cumple).length
  return (
    <div className="flex flex-col gap-2.5">
      {/* Filtros en una sola fila que se desliza (sin salto de línea en el celular). */}
      <div role="tablist" aria-label="Filtro de conversaciones" className="sin-barra-scroll -mx-4 flex gap-1.5 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        {FILTROS_BANDEJA.map((f) => (
          <button
            key={f.clave}
            role="tab"
            aria-selected={filtro === f.clave}
            onClick={() => onFiltro(f.clave)}
            className={`min-h-10 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13.5px] font-semibold transition-colors ${
              filtro === f.clave ? 'bg-tinta text-white' : 'border border-borde bg-hueso text-tinta hover:bg-white'
            }`}
          >
            {f.etiqueta} <span className="opacity-70">{cuenta(f)}</span>
          </button>
        ))}
      </div>

      {/* Buscador y local en una sola fila. */}
      <div className="flex gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Buscar conversación</span>
          <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-gris" />
          <input
            value={busqueda}
            onChange={(e) => onBusqueda(e.target.value)}
            placeholder="Buscar"
            className="min-h-11 w-full rounded-full border border-borde bg-hueso pl-9 pr-3 text-[16px] outline-none focus:border-acento"
          />
        </label>
        {sedes.length > 0 ? (
          <select
            value={filtroSede}
            onChange={(e) => onFiltroSede(e.target.value)}
            aria-label="Filtrar por local"
            className="min-h-11 w-[38%] max-w-[180px] shrink-0 truncate rounded-full border border-borde bg-hueso px-3 text-[13.5px] font-semibold outline-none focus:border-acento"
          >
            <option value="">Todos los locales</option>
            <option value="sin">Sin local</option>
            {sedes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {conversaciones.length === 0 ? (
        <p className="rounded-2xl border border-borde bg-hueso p-6 text-center text-sm text-gris">
          {todas.length === 0 ? 'Todavía no hay conversaciones.' : 'No hay conversaciones con ese filtro.'}
        </p>
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-borde bg-hueso">
          {conversaciones.map((c) => {
            const estado = ESTADOS_BANDEJA[c.estado] ?? ESTADOS_BANDEJA.activa
            const ultimo = ultimoMensaje(c)
            const sinLeer = mensajesSinResponder(c)
            const motivo = motivoDeConversacion(c)
            const nombre = nombreDeConversacion(c, clientes)
            const activa = seleccionadoId === c.id
            return (
              <li key={c.id} className="border-b border-borde/70 last:border-b-0">
                <button
                  onClick={() => onSeleccionar(c.id)}
                  aria-current={activa ? 'true' : undefined}
                  className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors ${activa ? 'bg-acento-suave' : 'hover:bg-white'}`}
                >
                  <span
                    aria-hidden="true"
                    className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-[15px] font-bold ${
                      c.estado === 'escalada' ? 'bg-acento-suave text-acento-oscuro' : 'bg-borde/70 text-gris'
                    }`}
                  >
                    {inicial(nombre)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={`truncate text-[15px] ${sinLeer > 0 ? 'font-bold' : 'font-semibold'}`}>{nombre}</span>
                      <span className={`shrink-0 text-[11.5px] ${sinLeer > 0 ? 'font-bold text-acento-oscuro' : 'text-gris'}`}>{haceCuanto(c.ultimo_mensaje_en, ahora)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-[13.5px] text-gris">
                        {ultimo ? `${ultimo.rol === 'cliente' ? '' : ultimo.rol === 'bot' ? 'Bot: ' : `${ultimo.autor ?? 'Equipo'}: `}${ultimo.texto}` : 'Sin mensajes todavía'}
                      </span>
                      {sinLeer > 0 && (
                        <span
                          aria-label={`${sinLeer} mensajes sin responder`}
                          className="grid min-w-[20px] shrink-0 place-items-center rounded-full bg-acento-oscuro px-1.5 text-[11px] font-bold leading-[20px] text-white"
                        >
                          {sinLeer}
                        </span>
                      )}
                    </span>
                    <span className="mt-1 flex min-w-0 items-center gap-1.5 overflow-hidden">
                      <Pill tono={estado.tono} className="shrink-0 px-2! py-0.5! text-[10.5px]!">{estado.texto}</Pill>
                      <span className="truncate text-[11.5px] text-gris">
                        {[c.sedes?.nombre ?? 'Sin local', motivo?.etiqueta].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** Primera letra del nombre (o «#» si es un teléfono). */
function inicial(nombre) {
  const letra = (nombre ?? '').trim().match(/\p{L}/u)?.[0]
  return letra ? letra.toUpperCase() : '#'
}
