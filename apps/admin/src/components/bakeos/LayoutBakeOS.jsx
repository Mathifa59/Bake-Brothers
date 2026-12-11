import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Bell, LogOut, MoreHorizontal, X } from 'lucide-react'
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

/** Rutas que no están en el menú pero tienen pantalla propia: su nombre para el encabezado del celular. */
const OTRAS_PANTALLAS = [
  ['/nuevo-pedido', 'Nuevo pedido'],
  ['/avisos', 'Avisos'],
  ['/plan-vitrina', 'Plan de vitrina'],
  ['/simulador', 'Simulador'],
]

export function nombreDePantalla(pathname) {
  const seccion = SECCIONES_ACTIVAS.find((s) => pathname === s.ruta || pathname.startsWith(`${s.ruta}/`))
  if (seccion) return seccion.etiqueta
  return OTRAS_PANTALLAS.find(([ruta]) => pathname.startsWith(ruta))?.[1] ?? 'Bake OS'
}

/**
 * Barra inferior del celular: los 4 accesos que más usa cada perfil (en este orden, solo los que puede ver) + «Más».
 * Lo demás va en la hoja de «Más».
 */
const PRIORIDAD_CELULAR = ['/resumen', '/pedidos', '/conversaciones', '/ordenes', '/produccion', '/stock', '/unidades', '/clientes', '/ajustes']

/** En la barra de abajo no cabe «Conversaciones». */
const ETIQUETA_CORTA = { '/conversaciones': 'Chats', '/produccion': 'Producción' }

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
    <nav aria-label="Secciones" className="sticky top-0 z-30 hidden border-b border-borde bg-crema/95 backdrop-blur md:block">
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

function BotonesCuenta() {
  const { logout } = useAuth()
  const { sinVer } = useAvisos()
  return (
    <div className="flex items-center gap-2">
      <Link
        to="/avisos"
        aria-label={sinVer ? `Avisos: ${sinVer} sin ver` : 'Avisos: sin novedades'}
        className="relative grid h-10 w-10 place-items-center rounded-xl border border-borde bg-hueso transition-colors hover:bg-white"
      >
        <Bell size={18} aria-hidden="true" />
        <Contador n={sinVer} className="absolute -right-1.5 -top-1.5" />
      </Link>
      <button
        type="button"
        onClick={logout}
        aria-label="Salir"
        className="grid h-10 w-10 place-items-center rounded-xl border border-borde bg-hueso text-gris transition-colors hover:bg-white hover:text-tinta"
      >
        <LogOut size={17} aria-hidden="true" />
      </button>
    </div>
  )
}

function Encabezado() {
  const { perfil } = useAuth()
  const { pathname } = useLocation()
  return (
    <>
      {/* Celular: una sola fila fija arriba — el nombre de la pantalla, campana y salir. */}
      <header className="sticky top-0 z-30 border-b border-borde/70 bg-crema/95 backdrop-blur md:hidden">
        <div className={`flex h-14 items-center justify-between gap-3 ${MARCO}`}>
          <h2 className="min-w-0 truncate text-lg font-bold tracking-tight">{nombreDePantalla(pathname)}</h2>
          <BotonesCuenta />
        </div>
      </header>
      {/* Escritorio: Bake OS con el perfil, y los botones. */}
      <header className={`hidden items-center justify-between pt-3 md:flex ${MARCO}`}>
        <Link to={rutaInicial(perfil?.perfiles)} className="flex items-center gap-2.5" aria-label="Bake OS — inicio">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-tinta text-[13px] font-bold text-white">B</span>
          <span className="text-sm font-semibold">Bake OS</span>
          <span className="text-xs capitalize text-gris">
            · {perfil?.rol === 'admin' ? nombreDePerfiles(perfil?.perfiles) : `${nombreDePerfiles(perfil?.perfiles)}${perfil?.sedeNombre ? ` · ${perfil.sedeNombre}` : ''}`}
          </span>
        </Link>
        <BotonesCuenta />
      </header>
    </>
  )
}

function ItemInferior({ seccion, contador, activo }) {
  const Icono = seccion.icono
  return (
    <NavLink
      to={seccion.ruta}
      className={`relative flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 transition-colors ${
        activo ? 'text-acento-oscuro' : 'text-gris active:bg-borde/60'
      }`}
    >
      <span className={`grid h-7 w-12 place-items-center rounded-full transition-colors ${activo ? 'bg-acento-suave' : ''}`}>
        <Icono size={19} aria-hidden="true" />
      </span>
      <span className="w-full truncate px-0.5 text-center text-[10.5px] font-semibold leading-tight">{ETIQUETA_CORTA[seccion.ruta] ?? seccion.etiqueta}</span>
      <Contador n={contador} className="absolute right-[18%] top-0" />
    </NavLink>
  )
}

/** Menú del celular: barra inferior fija con 4 accesos + «Más» (hoja desde abajo con el resto). */
function MenuInferior() {
  const { alertas } = useAlertas()
  const { perfil } = useAuth()
  const { pathname } = useLocation()
  const [abierto, setAbierto] = useState(false)
  const visibles = SECCIONES_ACTIVAS.filter((s) => puedeVerRuta(perfil?.perfiles, s.ruta))
  const principales = PRIORIDAD_CELULAR.map((r) => visibles.find((s) => s.ruta === r))
    .filter(Boolean)
    .slice(0, 4)
  const resto = visibles.filter((s) => !principales.includes(s))
  const esActiva = (s) => pathname === s.ruta || pathname.startsWith(`${s.ruta}/`)
  const masActivo = resto.some(esActiva)
  const alertasEnResto = resto.some((s) => s.conAlertas) ? alertas?.total : 0

  useEffect(() => setAbierto(false), [pathname])

  return (
    <>
      <nav
        aria-label="Secciones"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-borde bg-crema/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <div className="flex h-[60px] items-stretch gap-1 px-2">
          {principales.map((s) => (
            <ItemInferior key={s.ruta} seccion={s} activo={esActiva(s)} contador={s.conAlertas ? alertas?.total : 0} />
          ))}
          {resto.length > 0 && (
            <button
              type="button"
              onClick={() => setAbierto(true)}
              aria-expanded={abierto}
              className={`relative flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 transition-colors ${
                masActivo ? 'text-acento-oscuro' : 'text-gris active:bg-borde/60'
              }`}
            >
              <span className={`grid h-7 w-12 place-items-center rounded-full ${masActivo ? 'bg-acento-suave' : ''}`}>
                <MoreHorizontal size={20} aria-hidden="true" />
              </span>
              <span className="text-[10.5px] font-semibold leading-tight">Más</span>
              <Contador n={alertasEnResto} className="absolute right-[18%] top-0" />
            </button>
          )}
        </div>
      </nav>

      {abierto && (
        <div className="fixed inset-0 z-[60] flex items-end bg-tinta/45 md:hidden" role="presentation" onClick={() => setAbierto(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Más secciones"
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-3xl bg-crema px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-2xl"
          >
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-borde" aria-hidden="true" />
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-bold">Más secciones</p>
              <button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar" className="grid h-9 w-9 place-items-center rounded-xl text-gris hover:bg-borde/60">
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-4 justify-items-center gap-1">
              {resto.map((s) => (
                <ItemMenu key={s.ruta} seccion={s} contador={s.conAlertas ? alertas?.total : 0} />
              ))}
            </div>
          </div>
        </div>
      )}
    </>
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
        {/* --nav-inferior: alto de la barra de abajo del celular (0 desde tablet); lo usan las barras fijas de «Registrar». */}
        <div
          className={`min-h-screen [--nav-inferior:calc(60px+env(safe-area-inset-bottom))] md:[--nav-inferior:0px] ${
            pantallaCompleta ? 'pb-[calc(var(--nav-inferior)+1rem)]' : 'pb-[calc(var(--nav-inferior)+4rem)]'
          }`}
        >
          <MenuSecciones />
          <Encabezado />
          <main className={MARCO}>{children}</main>
          <MenuInferior />
        </div>
      </AvisosProvider>
    </AlertasProvider>
  )
}
