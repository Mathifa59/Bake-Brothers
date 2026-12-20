import {
  Plus,
  LayoutGrid,
  ShoppingBag,
  Factory,
  Package,
  Users,
  Headset,
  MessageCircle,
  TrendingUp,
  PieChart,
  ShieldCheck,
  PlayCircle,
  Boxes,
  Megaphone,
  CalendarDays,
  BookOpen,
  LineChart,
  UserCog,
  Workflow,
  Settings,
  ClipboardList,
  Store,
  Wallet,
  Sun, PackageCheck, Truck } from 'lucide-react'

/**
 * Menú de secciones de Bake OS: solo las que funcionan con datos reales.
 * `soloAdmin` las oculta a los operadores de sede.
 */
export const SECCIONES_ACTIVAS = [
  // Fase 2: la primera pantalla de todos (turno del equipo, lo que le toca a cada persona y qué sale hoy).
  { ruta: '/hoy', etiqueta: 'Hoy', icono: Sun },
  // El contador rojo son las alertas activas (antes vivían en «Control Tower»; ahora son la tarjeta de arriba del Resumen).
  { ruta: '/resumen', etiqueta: 'Resumen', icono: LayoutGrid, conAlertas: true },
  { ruta: '/caja', etiqueta: 'Caja', icono: Wallet },
  { ruta: '/pedidos', etiqueta: 'Pedidos', icono: ShoppingBag },
  // La venta tipo caja (Entrega B): Caja, Venta digital y Administración.
  { ruta: '/nuevo-pedido', etiqueta: 'Nuevo pedido', icono: Plus },
  // Mayoristas, Rappi y encargos para el día siguiente (reemplaza el grupo de WhatsApp + Excel de la noche).
  { ruta: '/ordenes', etiqueta: 'Órdenes', icono: ClipboardList },
  { ruta: '/produccion', etiqueta: 'Producción', icono: Factory },
  // Fase 2 · D2: empacar y entregar (también por partes). Caja, Producción y Administración.
  { ruta: '/despacho', etiqueta: 'Despacho', icono: PackageCheck },
  // Fase 2 · D3: traslados entre locales (Caja y Producción) y la ruta: ventas en ruta y liquidación (Órdenes y Caja).
  { ruta: '/traslados', etiqueta: 'Traslados', icono: Truck },
  // Calle y Mayoristas a precio interno: salidas (Órdenes y Administración), reporte y precios (solo Administración).
  { ruta: '/unidades', etiqueta: 'Unidades', icono: Store },
  { ruta: '/stock', etiqueta: 'Stock', icono: Package },
  // Solo dirección: productos, combos y catering (precios, fotos, activo/oculto, orden). Ver pages/Catalogo.jsx.
  { ruta: '/catalogo', etiqueta: 'Catálogo', icono: BookOpen },
  { ruta: '/clientes', etiqueta: 'Clientes', icono: Users },
  { ruta: '/atencion', etiqueta: 'Atención', icono: Headset },
  { ruta: '/conversaciones', etiqueta: 'Conversaciones', icono: MessageCircle },
  { ruta: '/metricas', etiqueta: 'Métricas', icono: TrendingUp },
  // Antes «Atribución»: de qué canal o campaña llegó cada cliente o pedido (ver pages/Atribucion.jsx).
  { ruta: '/atribucion', etiqueta: 'Origen de clientes', icono: PieChart },
  // Solo Administración (lo decide permisosPanel): crear, editar y desactivar cuentas del equipo. Ver pages/Equipo.jsx.
  { ruta: '/equipo', etiqueta: 'Equipo', icono: UserCog },
  // Todos: el bot (solo dirección lo cambia) y los avisos del celular (ver pages/Ajustes.jsx).
  { ruta: '/ajustes', etiqueta: 'Ajustes', icono: Settings },
]

/**
 * NO se muestran en el panel (decisión del cliente, 2026-10-13: quitar todo lo que decía
 * "Pronto"). Se conserva la lista porque documenta qué falta del cliente para construir cada
 * una; para volver a mostrarlas hay que reponer la pantalla `Proximamente` y sus rutas.
 */
export const SECCIONES_PENDIENTES = [
  {
    ruta: '/manifiesto',
    etiqueta: 'Manifiesto',
    icono: ShieldCheck,
    subtitulo: 'Cómo trabajamos',
    descripcion: 'El documento vivo con los valores y las normas de trabajo del equipo.',
    necesita: 'El texto del manifiesto (valores, trato al cliente, rutinas), redactado por Javier.',
  },
  {
    ruta: '/modo-equipo',
    etiqueta: 'Modo Equipo',
    icono: PlayCircle,
    subtitulo: 'Guía paso a paso',
    descripcion: 'Las rutinas del día por rol: apertura, relevo, pre-pico y cierre.',
    necesita: 'Los procesos de cada momento del día en cada sede, con responsables y tiempos.',
  },
  {
    ruta: '/inventario',
    etiqueta: 'Inventario',
    icono: Boxes,
    subtitulo: 'Stock y merma',
    descripcion: 'Valor del stock, merma semanal y reposición.',
    necesita:
      'Los insumos con su costo, conteos periódicos y el registro de merma. Hoy el stock solo marca disponible o agotado por producto y sede (sección Stock).',
  },
  {
    ruta: '/marketing',
    etiqueta: 'Marketing',
    icono: Megaphone,
    subtitulo: 'Campañas y contenido',
    descripcion: 'Campañas activas, su calendario y su resultado.',
    necesita: 'Las campañas planificadas, su presupuesto y los canales donde se invierte.',
  },
  {
    ruta: '/contenido',
    etiqueta: 'Contenido',
    icono: CalendarDays,
    subtitulo: 'Calendario editorial',
    descripcion: 'Cada pieza con objetivo, responsable, fecha y canal.',
    necesita: 'Quién crea y publica cada pieza, en qué canales y con qué frecuencia.',
  },
  {
    ruta: '/academia',
    etiqueta: 'Academia',
    icono: BookOpen,
    subtitulo: 'Aprender haciendo',
    descripcion: 'Microlecciones y checklists para que cada persona ejecute su parte.',
    necesita: 'Las lecciones y checklists, y a quién se asigna cada una.',
  },
  {
    ruta: '/resultados',
    etiqueta: 'Resultados',
    icono: LineChart,
    subtitulo: 'Operación · ventas · caja',
    descripcion: 'Si el negocio funciona mejor y depende menos de una sola persona.',
    necesita: 'Definir con Javier las metas y los indicadores (por ejemplo horas de intervención y cierre de caja).',
  },
  {
    ruta: '/conexiones',
    etiqueta: 'Conexiones',
    icono: Workflow,
    subtitulo: 'Herramientas conectadas',
    descripcion: 'Las herramientas que alimentan Bake OS y su estado.',
    necesita:
      'Las credenciales de cada herramienta. La conexión de WhatsApp (Coexistence) está en desarrollo en una rama aparte y vivirá aquí.',
  },
]
