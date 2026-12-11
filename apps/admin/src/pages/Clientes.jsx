import { useEffect, useMemo, useState } from 'react'
import { ChevronRight, Users, X } from 'lucide-react'
import { COMPRAS_FRECUENTE, DIAS_SIN_COMPRAR, segmentarClientes, telefonoLegible, veClientesCompleto } from '@bakebrothers/domain'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { traerTodo, useDatosVivos } from '../lib/datos'
import { usePedidos } from '../hooks/usePedidos'
import TablaPedidos from '../components/TablaPedidos'
import { Cargando, ErrorCarga, Hero, Portada, Tarjeta } from '../components/bakeos/ui'

// Clientes + pedidos (customer_id, fecha, estado) — la base de los segmentos.
// Se piden TODAS las filas, paginando: PostgREST corta en 1000 sin avisar y la
// versión anterior (columna "Último pedido") ya traía los pedidos con ese
// tope silencioso. RLS por sede: un operador ve solo los clientes con pedidos
// en su sede (política de 0014), y sus pedidos.
async function cargarClientes() {
  const [clientes, pedidos] = await Promise.all([
    traerTodo(() => supabase.from('customers').select('id, nombre, telefono, telefono_secundario, creado_en, es_mayorista, tamano_habitual, es_interno, origen').order('nombre')),
    traerTodo(() => supabase.from('orders').select('customer_id, creado_en, estado').order('creado_en', { ascending: false })),
  ])
  return { clientes, pedidos }
}

const SEGMENTOS = [
  { id: 'frecuentes', letra: 'F', titulo: 'Clientes frecuentes', detalle: `Compra ${COMPRAS_FRECUENTE}+ veces`, clave: 'frecuentes' },
  {
    id: 'sin30',
    letra: 'D',
    titulo: `Sin comprar hace ${DIAS_SIN_COMPRAR} días`,
    detalle: 'Compraron antes, sin pedidos recientes',
    clave: 'sinComprar30',
  },
  { id: 'nuevos', letra: 'N', titulo: 'Nuevos del mes', detalle: 'Registrados este mes', clave: 'nuevosDelMes' },
]

// Con miles de contactos importados no se dibuja todo de una vez: se muestran los primeros y el buscador hace el resto.
const MAX_FILAS = 150
const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const VISTAS = [
  { id: 'todos', etiqueta: 'Todos' },
  { id: 'conPedidos', etiqueta: 'Con pedidos' },
  { id: 'soloContactos', etiqueta: 'Solo contactos' },
]

const fechaUltimo = (iso) => (iso ? new Date(iso).toLocaleDateString('es-PE', { timeZone: 'America/Lima' }) : '—')

function tipoCliente(c, conPedido) {
  if (c.es_interno) return 'Interno'
  if (c.es_mayorista) return `Mayorista${c.tamano_habitual ? ` · ${c.tamano_habitual}` : ''}`
  if (c.origen === 'contactos' && !conPedido.has(c.id)) return 'Contacto'
  return 'Cliente'
}

function EtiquetaTipo({ c }) {
  if (c.es_interno)
    return (
      <span className="ml-2 rounded-full bg-acento-suave px-2 py-0.5 align-middle text-[10px] font-bold uppercase tracking-wide text-acento-oscuro">Interno</span>
    )
  if (c.es_mayorista)
    return (
      <span className="ml-2 rounded-full bg-crema px-2 py-0.5 align-middle text-[10px] font-bold uppercase tracking-wide text-gris">
        Mayorista{c.tamano_habitual ? ` · ${c.tamano_habitual}` : ''}
      </span>
    )
  return null
}

export default function Clientes() {
  // Clientes completo (segmentos, base de contactos, «solo en la lista») es de Administración. Venta digital ve la
  // versión reducida: buscar a un cliente y ver sus pedidos, de todos los locales. Lo que puede LEER ya lo limita la
  // base (solo clientes con pedidos o conversaciones; no los contactos de la agenda).
  const { perfil: cuenta } = useAuth()
  const completo = veClientesCompleto(cuenta?.perfiles)
  const { datos, error } = useDatosVivos(cargarClientes, { tablas: ['orders'] })
  const [seleccionado, setSeleccionado] = useState(null) // { id, nombre }
  const [segmentoId, setSegmentoId] = useState(null)
  const [vista, setVista] = useState('todos')
  const [busqueda, setBusqueda] = useState('')

  const { pedidos, error: errorPedidos, guardando, cambiarEstado, tomarPedido, confirmarPago, rechazarPago, perfil } = usePedidos({ customerId: seleccionado?.id })

  // Los clientes internos (envíos a un local propio) se ven en la lista con su etiqueta, pero no son clientes:
  // no entran en los segmentos ni en el conteo, y sus pedidos tampoco.
  const internos = useMemo(() => new Set((datos?.clientes ?? []).filter((c) => c.es_interno).map((c) => c.id)), [datos])
  const segmentos = useMemo(
    () => (datos ? segmentarClientes(datos.clientes.filter((c) => !c.es_interno), datos.pedidos.filter((p) => !internos.has(p.customer_id))) : null),
    [datos, internos]
  )
  const ultimoPedido = useMemo(() => {
    // Ya viene ordenado por fecha descendente: la primera ocurrencia por cliente es la más reciente.
    const m = {}
    for (const p of datos?.pedidos ?? []) if (!m[p.customer_id]) m[p.customer_id] = p.creado_en
    return m
  }, [datos])

  const numPedidos = useMemo(() => {
    const m = {}
    for (const p of datos?.pedidos ?? []) m[p.customer_id] = (m[p.customer_id] ?? 0) + 1
    return m
  }, [datos])

  // El panel del historial se cierra con Escape.
  useEffect(() => {
    if (!seleccionado) return
    const cerrar = (e) => e.key === 'Escape' && setSeleccionado(null)
    window.addEventListener('keydown', cerrar)
    return () => window.removeEventListener('keydown', cerrar)
  }, [seleccionado])

  // Quién tiene al menos un pedido (cualquier estado): los demás son contactos de la lista, sin compras.
  const conPedido = useMemo(() => new Set((datos?.pedidos ?? []).map((p) => p.customer_id)), [datos])
  const totales = useMemo(() => {
    const reales = (datos?.clientes ?? []).filter((c) => !c.es_interno)
    return {
      total: reales.length,
      conPedidos: reales.filter((c) => conPedido.has(c.id)).length,
      contactos: reales.filter((c) => !conPedido.has(c.id)).length,
    }
  }, [datos, conPedido])

  // Nombre sin tildes y teléfono en dígitos, calculados UNA vez (no en cada tecla del buscador).
  const indice = useMemo(() => {
    const m = new Map()
    for (const c of datos?.clientes ?? []) m.set(c.id, { nombre: sinTildes(c.nombre), digitos: `${c.telefono ?? ''} ${c.telefono_secundario ?? ''}`.replace(/\D/g, '') })
    return m
  }, [datos])

  const filtrados = useMemo(() => {
    if (!datos) return null
    const seg = SEGMENTOS.find((s) => s.id === segmentoId)
    const q = sinTildes(busqueda).trim()
    const qDigitos = busqueda.replace(/\D/g, '')
    return datos.clientes.filter((c) => {
      if (seg && !segmentos[seg.clave].has(c.id)) return false
      if (vista === 'conPedidos' && !conPedido.has(c.id)) return false
      if (vista === 'soloContactos' && conPedido.has(c.id)) return false
      if (!q) return true
      const i = indice.get(c.id)
      if (i.nombre.includes(q)) return true
      return qDigitos.length >= 3 && i.digitos.includes(qDigitos)
    })
  }, [datos, segmentos, segmentoId, vista, busqueda, conPedido, indice])
  const visibles = useMemo(() => (filtrados ? filtrados.slice(0, MAX_FILAS) : null), [filtrados])

  return (
    <>
      <Portada titulo="Clientes" subtitulo={completo ? 'CRM y recompra' : 'Busca un cliente y mira sus pedidos'} />

      {error && <ErrorCarga mensaje={error} />}
      {!datos && !error && <Cargando texto="Cargando clientes…" />}

      {datos && (
        <>
          {/* Resumen de la base y segmentos: en escritorio, una sola fila baja. */}
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]">
            {completo ? (
              <Hero className="flex items-center gap-4 p-4 sm:p-5">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/20 text-acento">
                  <Users size={20} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-widest text-acento">Base de clientes</p>
                  <p className="text-2xl font-semibold leading-snug">
                    {totales.total.toLocaleString('es-PE')} contacto{totales.total === 1 ? '' : 's'}
                  </p>
                  <p className="text-xs leading-relaxed text-white/70">
                    {totales.conPedidos.toLocaleString('es-PE')} con pedidos · {totales.contactos.toLocaleString('es-PE')} solo en la lista
                  </p>
                </div>
              </Hero>
            ) : (
              <Tarjeta className="flex items-center gap-3 p-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-acento-suave text-acento-oscuro">
                  <Users size={18} aria-hidden="true" />
                </span>
                <p className="text-sm">
                  <span className="font-semibold">{totales.total.toLocaleString('es-PE')}</span> cliente{totales.total === 1 ? '' : 's'} con pedidos o conversaciones
                </p>
              </Tarjeta>
            )}

            {completo && (
              <Tarjeta className="p-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <p className="text-[10.5px] font-bold uppercase tracking-wide text-gris">Segmentos útiles · audiencias para esta semana</p>
                  {segmentoId && (
                    <button type="button" onClick={() => setSegmentoId(null)} className="text-xs font-semibold text-acento-oscuro">
                      Quitar filtro
                    </button>
                  )}
                </div>
                <ul className="divide-y divide-borde md:grid md:grid-cols-3 md:gap-2 md:divide-y-0">
                  {SEGMENTOS.map((s) => {
                    const activo = segmentoId === s.id
                    return (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => setSegmentoId(activo ? null : s.id)}
                          aria-pressed={activo}
                          className={`flex w-full items-center gap-3 rounded-xl py-3 text-left transition-colors md:border md:px-3 ${
                            activo ? 'bg-acento-suave/60 md:border-acento/50' : 'md:border-borde md:hover:bg-crema'
                          }`}
                        >
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-acento-suave text-sm font-bold text-acento-oscuro">
                            {s.letra}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold leading-snug">{s.titulo}</span>
                            <span className="block text-xs text-gris">{s.detalle}</span>
                          </span>
                          <span className="text-sm font-bold">{segmentos[s.clave].size}</span>
                          <ChevronRight size={16} className="shrink-0 text-gris md:hidden" aria-hidden="true" />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </Tarjeta>
            )}
          </div>

          {/* La lista a todo el ancho: tabla en escritorio, filas en celular. El historial se abre en un panel. */}
          <Tarjeta className="mt-4 p-0">
            <div className="flex flex-col gap-2 px-4 pt-4 md:flex-row md:items-center md:justify-between">
              <p className="text-[10.5px] font-bold uppercase tracking-wide text-gris">
                {segmentoId ? SEGMENTOS.find((s) => s.id === segmentoId).titulo : completo ? 'Todos los clientes' : 'Clientes'} · {filtrados.length.toLocaleString('es-PE')}
              </p>
              <div className="flex flex-col gap-2 md:flex-row md:items-center">
                {completo && (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Qué clientes ver">
                    {VISTAS.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setVista(v.id)}
                        aria-pressed={vista === v.id}
                        className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                          vista === v.id ? 'bg-tinta text-white' : 'bg-crema text-gris hover:text-tinta'
                        }`}
                      >
                        {v.etiqueta}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  type="search"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder="Buscar por nombre o teléfono"
                  aria-label="Buscar cliente por nombre o teléfono"
                  className="w-full rounded-lg border border-borde bg-hueso px-3 py-2 text-sm outline-none focus:border-acento md:w-72"
                />
              </div>
            </div>
            {visibles.length === 0 ? (
              <p className="p-4 text-sm text-gris">No hay clientes en este grupo todavía.</p>
            ) : (
              <>
                {/* Celular */}
                <ul className="mt-2 divide-y divide-borde md:hidden">
                  {visibles.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => setSeleccionado(c)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-crema"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold">
                            {c.nombre}
                            <EtiquetaTipo c={c} />
                          </span>
                          <span className="block text-xs text-gris">
                            {c.telefono ? telefonoLegible(c.telefono) : 'Sin teléfono'}
                            {c.telefono_secundario && <span> · 2.º {telefonoLegible(c.telefono_secundario)}</span>}
                          </span>
                        </span>
                        <span className="shrink-0 text-right text-[11px] text-gris">
                          {numPedidos[c.id] ?? 0} pedido{numPedidos[c.id] === 1 ? '' : 's'}
                          <span className="block font-semibold text-tinta">{fechaUltimo(ultimoPedido[c.id])}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {/* Escritorio */}
                <div className="mt-3 hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-sm">
                    <thead className="border-y border-borde bg-crema/60 text-[11px] font-bold uppercase tracking-wide text-gris">
                      <tr>
                        <th className="px-4 py-2.5">Nombre</th>
                        <th className="px-4 py-2.5">Teléfono</th>
                        <th className="px-4 py-2.5">Tipo</th>
                        <th className="px-4 py-2.5">Último pedido</th>
                        <th className="px-4 py-2.5 text-right">Pedidos</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borde">
                      {visibles.map((c) => (
                        <tr
                          key={c.id}
                          onClick={() => setSeleccionado(c)}
                          className={`cursor-pointer transition-colors ${seleccionado?.id === c.id ? 'bg-acento-suave/50' : 'hover:bg-crema'}`}
                        >
                          <td className="px-4 py-3 font-semibold">
                            <button type="button" onClick={() => setSeleccionado(c)} className="text-left hover:underline">
                              {c.nombre}
                            </button>
                          </td>
                          <td className="px-4 py-3 text-gris">
                            {c.telefono ? telefonoLegible(c.telefono) : 'Sin teléfono'}
                            {c.telefono_secundario && <span className="block text-xs">2.º {telefonoLegible(c.telefono_secundario)}</span>}
                          </td>
                          <td className="px-4 py-3">{tipoCliente(c, conPedido)}</td>
                          <td className="px-4 py-3">{fechaUltimo(ultimoPedido[c.id])}</td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums">{numPedidos[c.id] ?? 0}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {filtrados.length > visibles.length && (
              <p className="border-t border-borde px-4 py-3 text-xs text-gris">
                Se muestran los primeros {visibles.length} de {filtrados.length.toLocaleString('es-PE')}. Usa el buscador para encontrar a alguien.
              </p>
            )}
          </Tarjeta>

          {seleccionado && (
            <div className="fixed inset-0 z-[60] flex justify-end bg-tinta/40" role="presentation" onClick={() => setSeleccionado(null)}>
              <aside
                role="dialog"
                aria-modal="true"
                aria-label={`Pedidos de ${seleccionado.nombre}`}
                onClick={(e) => e.stopPropagation()}
                className="flex h-full w-full max-w-4xl flex-col bg-crema shadow-2xl"
              >
                <div className="flex items-center justify-between gap-3 border-b border-borde px-4 py-3 sm:px-6">
                  <div className="min-w-0">
                    <p className="text-[10.5px] font-bold uppercase tracking-wide text-gris">Historial de pedidos</p>
                    <h2 className="truncate text-lg font-bold">{seleccionado.nombre}</h2>
                    <p className="text-xs text-gris">
                      {seleccionado.telefono ? telefonoLegible(seleccionado.telefono) : 'Sin teléfono'} · {tipoCliente(seleccionado, conPedido)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSeleccionado(null)}
                    aria-label="Cerrar"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-borde bg-hueso text-gris hover:text-tinta"
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
                  {errorPedidos ? (
                    <p className="text-sm text-red-600">Error al cargar pedidos: {errorPedidos}</p>
                  ) : !pedidos ? (
                    <p className="text-sm text-gris">Cargando…</p>
                  ) : pedidos.length === 0 ? (
                    <p className="text-sm text-gris">Todavía no tiene pedidos.</p>
                  ) : (
                    <TablaPedidos pedidos={pedidos} guardando={guardando} onCambiarEstado={cambiarEstado} onTomar={tomarPedido} onConfirmarPago={confirmarPago} onRechazarPago={rechazarPago} perfil={perfil} sinCliente />
                  )}
                </div>
              </aside>
            </div>
          )}
        </>
      )}
    </>
  )
}
