import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Bell, LogOut } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { AlertasProvider, useAlertas } from '../../context/AlertasContext'
import { AvisosProvider, useAvisos } from '../../context/AvisosContext'
import { SECCIONES_ACTIVAS } from '../../config/secciones'
import { nombreDePerfiles, puedeVerRuta, rutaInicial } from '@bakebrothers/domain'

/**
 * El marco de TODAS las pantallas (menú, encabezado y contenido usan el mismo, así quedan alineados): ancho fluido
 * hasta 1600 px, con márgenes que crecen con la pantalla. Es el que estrenó Conversaciones.
 */
export const MARCO = 'mx-auto w-full max-w-[1600px] px-4 sm:px-6 xl:px-10'

/** Contador naranja (el naranja oscuro, para que el número blanco se lea: contraste AA). */
function Contador({ n, className = '' }) {
  if (!n) return null
  return (
    <span
      className={`grid min-w-[18px] place-items-center rounded-full bg-acento-oscuro px-1 text-[10px] font-bold leading-[18px] text-white ${className}`}
    >
      {n > 99 ? '99+' : n}
    </span>
  )
}

function ItemMenu({ seccion, contador }) {
  const Icono = seccion.icono
  return (
    <NavLink
      to={seccion.ruta}
      className={({ isActive }) =>
        `relative flex w-[76px] shrink-0 flex-col items-center gap-1 rounded-xl px-1 py-2 text-center transition-colors ${
          isActive ? 'bg-acento-suave text-acento-oscuro' : 'text-gris hover:bg-borde/50'
        }`
      }
    >
      <Icono size={19} aria-hidden="true" />
      <span className="text-[10.5px] font-semibold leading-tight">{seccion.etiqueta}</span>
      <Contador n={contador} className="absolute right-1.5 top-0.5" />
    </NavLink>
  )
}

/**
 * Menú de secciones. En celular: una fila que se desliza (la sección activa se centra sola). Desde tablet hacia arriba
 * NO se desliza —sin barra visible, quien usa mouse no sabe que hay más—: usa el ancho de la pantalla y, si aun así no
 * caben todas, baja a una segunda fila centrada. Así ninguna sección (p. ej. «Ajustes») queda cortada.
 */
function MenuSecciones() {
  const { alertas } = useAlertas()
  const { perfil } = useAuth()
  const { pathname } = useLocation()
  const contenedor = useRef(null)
  const seccionesVisibles = SECCIONES_ACTIVAS.filter((s) => puedeVerRuta(perfil?.perfiles, s.ruta))
  // En celular el menú se desliza: un degradado en el borde avisa que hay más secciones de ese lado.
  const [mas, setMas] = useState({ izquierda: false, derecha: false })

  useEffect(() => {
    const el = contenedor.current
    if (!el) return
    const medir = () => {
      const desliza = el.scrollWidth - el.clientWidth > 2
      setMas({
        izquierda: desliza && el.scrollLeft > 4,
        derecha: desliza && el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
      })
    }
    medir()
    el.addEventListener('scroll', medir, { passive: true })
    window.addEventListener('resize', medir)
    return () => {
      el.removeEventListener('scroll', medir)
      window.removeEventListener('resize', medir)
    }
  }, [seccionesVisibles.length])

  useEffect(() => {
    const activo = contenedor.current?.querySelector('[aria-current="page"]')
    activo?.scrollIntoView?.({ inline: 'center', block: 'nearest' })
  }, [pathname])

  return (
    <nav aria-label="Secciones" className="sticky top-0 z-30 border-b border-borde bg-crema/95 backdrop-blur">
      <div className="relative">
        <div
          ref={contenedor}
          className={`sin-barra-scroll flex gap-1 overflow-x-auto py-2 md:flex-wrap md:justify-center md:overflow-visible ${MARCO}`}
        >
          {seccionesVisibles.map((s) => (
            <ItemMenu key={s.ruta} seccion={s} contador={s.conAlertas ? alertas?.total : 0} />
          ))}
        </div>
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-crema to-transparent transition-opacity duration-200 md:hidden ${mas.izquierda ? 'opacity-100' : 'opacity-0'}`}
        />
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-crema via-crema/80 to-transparent transition-opacity duration-200 md:hidden ${mas.derecha ? 'opacity-100' : 'opacity-0'}`}
        />
      </div>
    </nav>
  )
}

function Encabezado() {
  const { logout, perfil } = useAuth()
  const { sinVer } = useAvisos()
  return (
    <header className={`flex items-center justify-between pt-3 ${MARCO}`}>
      <Link to={rutaInicial(perfil?.perfiles)} className="flex items-center gap-2.5" aria-label="Bake OS — inicio">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-tinta text-[13px] font-bold text-white">B</span>
        <span className="text-sm font-semibold">Bake OS</span>
        <span className="hidden text-xs capitalize text-gris sm:inline">
          · {perfil?.rol === 'admin' ? nombreDePerfiles(perfil?.perfiles) : `${nombreDePerfiles(perfil?.perfiles)}${perfil?.sedeNombre ? ` · ${perfil.sedeNombre}` : ''}`}
        </span>
      </Link>
      <div className="flex items-center gap-2">
        <Link
          to="/avisos"
          aria-label={sinVer ? `Avisos: ${sinVer} sin ver` : 'Avisos: sin novedades'}
          className="relative grid h-10 w-10 place-items-center rounded-xl border border-borde bg-hueso"
        >
          <Bell size={18} aria-hidden="true" />
          <Contador n={sinVer} className="absolute -right-1.5 -top-1.5" />
        </Link>
        <button
          type="button"
          onClick={logout}
          aria-label="Salir"
          className="grid h-10 w-10 place-items-center rounded-xl border border-borde bg-hueso text-gris hover:text-tinta"
        >
          <LogOut size={17} aria-hidden="true" />
        </button>
      </div>
    </header>
  )
}

/** Marco común de todas las pantallas del panel: menú arriba, encabezado Bake OS con campana y el contenido. */
export default function LayoutBakeOS({ children }) {
  // Cada sección empieza arriba (el scroll de la anterior no se hereda).
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  // Conversaciones ocupa el alto de la pantalla (lista + chat lado a lado): sin el aire de abajo de las demás.
  const pantallaCompleta = pathname.startsWith('/conversaciones')

  return (
    <AlertasProvider>
      <AvisosProvider>
        <div className={`min-h-screen ${pantallaCompleta ? 'pb-4' : 'pb-16'}`}>
          <MenuSecciones />
          <Encabezado />
          <main className={MARCO}>{children}</main>
        </div>
      </AvisosProvider>
    </AlertasProvider>
  )
}
