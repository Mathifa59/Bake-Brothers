import { HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { puedeVerRuta, rutaInicial } from '@bakebrothers/domain'
import { AuthProvider, useAuth } from './context/AuthContext'
import LayoutBakeOS from './components/bakeos/LayoutBakeOS'
import Login from './pages/Login'
import DefinirContrasena from './pages/DefinirContrasena'
import Hoy from './pages/Hoy'
import Resumen from './pages/Resumen'
import Pedidos from './pages/Pedidos'
import NuevoPedido from './pages/NuevoPedido'
import Ordenes from './pages/Ordenes'
import Produccion from './pages/Produccion'
import Despacho from './pages/Despacho'
import Traslados from './pages/Traslados'
import PlanVitrina from './pages/PlanVitrina'
import Stock from './pages/Stock'
import Catalogo from './pages/Catalogo'
import Clientes from './pages/Clientes'
import Atencion from './pages/Atencion'
import Atribucion from './pages/Atribucion'
import Conversaciones from './pages/Conversaciones'
import Metricas from './pages/Metricas'
import Equipo from './pages/Equipo'
import Unidades from './pages/Unidades'
import Caja from './pages/Caja'
import Ajustes from './pages/Ajustes'
import Avisos from './pages/Avisos'

// Espera a saber si hay sesión y, si la hay, a leer el perfil (rol/sede) en
// usuarios_dashboard antes de decidir qué mostrar.
function ConGuardia({ children }) {
  const { session, perfil, cargando } = useAuth()
  const { pathname } = useLocation()

  if (cargando) {
    return <div className="grid min-h-screen place-items-center text-sm text-gris">Cargando…</div>
  }
  if (!session) return <Navigate to="/login" replace />
  if (!perfil) {
    return (
      <div className="grid min-h-screen place-items-center px-4 text-center">
        <div>
          <p className="font-bold">Tu cuenta no tiene acceso al panel.</p>
          <p className="mt-1 text-sm text-gris">Puede que tu cuenta esté desactivada o que todavía no te hayan dado de alta. Pídele a un administrador que lo revise en Equipo.</p>
        </div>
      </div>
    )
  }
  // Cada perfil abre solo lo suyo (ver packages/domain/permisosPanel.ts); cualquier otra ruta lo devuelve a su inicio.
  // (El bloqueo real de los datos está en la base y en la API; esto evita pantallas vacías o con errores.)
  if (!puedeVerRuta(perfil.perfiles, pathname)) return <Navigate to={rutaInicial(perfil.perfiles)} replace />
  return <LayoutBakeOS>{children}</LayoutBakeOS>
}

function RutaLogin() {
  const { session, cargando } = useAuth()
  if (cargando) return null
  if (session) return <Navigate to="/inicio" replace />
  return <Login />
}

// Pantalla de entrada según el perfil: Administración al Resumen, Venta digital a Conversaciones, etc.
function Inicio() {
  const { session, perfil, cargando } = useAuth()
  if (cargando) return null
  if (!session) return <Navigate to="/login" replace />
  return <Navigate to={rutaInicial(perfil?.perfiles)} replace />
}

const protegida = (elemento) => <ConGuardia>{elemento}</ConGuardia>

// Quien llega por un enlace de invitación o recuperación define su contraseña ANTES de ver cualquier pantalla.
function Contenido() {
  const { definiendoContrasena } = useAuth()
  if (definiendoContrasena) return <DefinirContrasena />
  return (
    <HashRouter>
        <Routes>
          <Route path="/login" element={<RutaLogin />} />
          <Route path="/hoy" element={protegida(<Hoy />)} />
          <Route path="/resumen" element={protegida(<Resumen />)} />
          {/* «Control Tower» se fundió en el Resumen y «Mifact» pasó a una pestaña de Catálogo: los enlaces viejos siguen sirviendo. */}
          <Route path="/control-tower" element={<Navigate to="/resumen" replace />} />
          <Route path="/mifact" element={<Navigate to="/catalogo" replace />} />
          <Route path="/pedidos" element={protegida(<Pedidos />)} />
          <Route path="/nuevo-pedido" element={protegida(<NuevoPedido />)} />
          <Route path="/ordenes" element={protegida(<Ordenes />)} />
          <Route path="/produccion" element={protegida(<Produccion />)} />
          <Route path="/despacho" element={protegida(<Despacho />)} />
          <Route path="/traslados" element={protegida(<Traslados />)} />
          <Route path="/plan-vitrina" element={protegida(<PlanVitrina />)} />
          <Route path="/stock" element={protegida(<Stock />)} />
          <Route path="/catalogo" element={protegida(<Catalogo />)} />
          <Route path="/clientes" element={protegida(<Clientes />)} />
          <Route path="/atencion" element={protegida(<Atencion />)} />
          <Route path="/conversaciones" element={protegida(<Conversaciones />)} />
          <Route path="/metricas" element={protegida(<Metricas />)} />
          <Route path="/atribucion" element={protegida(<Atribucion />)} />
          <Route path="/equipo" element={protegida(<Equipo />)} />
          <Route path="/unidades" element={protegida(<Unidades />)} />
          <Route path="/caja" element={protegida(<Caja />)} />
          <Route path="/ajustes" element={protegida(<Ajustes />)} />
          <Route path="/avisos" element={protegida(<Avisos />)} />
          <Route path="/inicio" element={<Inicio />} />
          <Route path="*" element={<Navigate to="/inicio" replace />} />
        </Routes>
    </HashRouter>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Contenido />
    </AuthProvider>
  )
}
