import { forwardRef } from 'react'
import { Search } from 'lucide-react'
import FotoProducto from '../bakeos/FotoProducto'

const soles = (n) => `S/ ${Number(n).toFixed(2)}`

/**
 * Catálogo de la caja: buscador, filtros por familia y tarjetas. Tocar una tarjeta agrega 1 (o abre los tamaños).
 * Lo agotado en este local se marca, pero se puede vender igual si está en la mano (la API no bloquea el mostrador).
 */
const CatalogoCaja = forwardRef(function CatalogoCaja(
  { busqueda, onBusqueda, familias, familia, onFamilia, tarjetas, onTocar, onEnterBusqueda, cargando },
  refBuscar
) {
  return (
    <section aria-label="Catálogo" className="min-w-0">
      <div className="sticky top-0 z-10 -mx-1 bg-crema/95 px-1 pb-3 pt-1 backdrop-blur md:static md:bg-transparent md:backdrop-blur-none">
        <label className="relative block">
          <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gris" aria-hidden />
          <span className="sr-only">Buscar producto</span>
          <input
            ref={refBuscar}
            value={busqueda}
            onChange={(e) => onBusqueda(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onEnterBusqueda()
              }
            }}
            placeholder="Buscar producto…"
            className="h-12 w-full rounded-2xl border border-borde bg-white pl-11 pr-14 text-base shadow-sm outline-none transition focus:border-acento focus:ring-4 focus:ring-acento/15"
          />
          <kbd className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-borde bg-hueso px-1.5 py-0.5 text-[11px] font-semibold text-gris md:block">
            /
          </kbd>
        </label>
        <div className="-mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="tablist" aria-label="Familias">
          {familias.map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={familia === f}
              onClick={() => onFamilia(f)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
                familia === f ? 'bg-tinta text-white shadow-sm' : 'border border-borde bg-white text-tinta hover:border-tinta/40'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {cargando ? (
        <p className="py-10 text-center text-sm text-gris">Cargando catálogo…</p>
      ) : tarjetas.length === 0 ? (
        <p className="py-10 text-center text-sm text-gris">Nada coincide con «{busqueda}».</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {tarjetas.map((t) => (
            <li key={t.clave}>
              <button
                onClick={() => onTocar(t)}
                className={`group relative flex h-full w-full flex-col overflow-hidden rounded-2xl border bg-white text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-acento/25 active:translate-y-0 ${
                  t.agotado ? 'border-borde/60 opacity-70' : 'border-borde/60 hover:border-acento/50'
                }`}
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-hueso">
                  <FotoProducto url={t.foto} nombre={t.nombre} className="h-full w-full" />
                  {t.agotado && (
                    <span className="absolute left-2 top-2 rounded-full bg-tinta/85 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
                      Agotado
                    </span>
                  )}
                  {t.enTicket > 0 && (
                    <span className="absolute right-2 top-2 grid h-7 min-w-7 place-items-center rounded-full bg-acento-oscuro px-1.5 text-sm font-bold text-white shadow">
                      {t.enTicket}
                    </span>
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-0.5 p-2.5">
                  <span className="line-clamp-2 text-sm font-semibold leading-snug text-tinta">{t.nombre}</span>
                  <span className="mt-auto flex items-baseline justify-between gap-1 pt-1">
                    <span className="text-sm font-bold text-tinta">
                      {t.precio === null ? 'Por cotizar' : `${t.varios ? 'desde ' : ''}${soles(t.precio)}`}
                    </span>
                    {t.quedan !== null && !t.agotado && <span className="text-[11px] text-gris">quedan {t.quedan}</span>}
                    {t.varios > 0 && <span className="text-[11px] font-semibold text-acento-oscuro">{t.varios} tamaños</span>}
                  </span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
})

export default CatalogoCaja
