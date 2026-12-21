import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckCircle2, ChevronRight, FileText, Printer, RotateCcw, TriangleAlert, X } from 'lucide-react'
import { fechaLimaISO, mismoTelefono, normalizarTelefono, ultimos9, veTodosLosLocales, validarHoraDeRecojo } from '@bakebrothers/domain'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { abrirPdfAutenticado, buscarClientes, crearPedidoDashboard, documentosDeCaja, reintentarComprobanteDeVenta } from '../lib/apiClient'
import { useOcultarMenuInferior } from '../components/bakeos/LayoutBakeOS'
import CatalogoCaja from '../components/caja/CatalogoCaja'
import TicketCaja from '../components/caja/TicketCaja'
import { fechaDeLaDireccion, localDeLaDireccion, textoRegistrandoPara, volverAOrdenes } from '../utils/ordenes'

// Venta tipo caja (Entrega B): catálogo | ticket. Sirve al mostrador («Se lleva ahora»), a los encargos (recojo o
// delivery con día y hora) y a los canjes. Los precios los vuelve a calcular el servidor (packages/domain): aquí el
// total es solo para mostrar.

const ORDEN_FAMILIAS = ['Tortas y Kekes', 'Postres', 'Postres en Caja', 'Alfajores', 'Empanadas', 'Sándwiches', 'Cajitas Dulces', 'Bebidas']
const posFamilia = (f) => (ORDEN_FAMILIAS.includes(f) ? ORDEN_FAMILIAS.indexOf(f) : f === 'Combos' ? 90 : 80)
const sinTildes = (s) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const soles = (n) => `S/ ${Number(n).toFixed(2)}`

const estadoInicial = (hoy, { fecha, telefono }) => ({
  cliente: { modo: 'varios' },
  entrega: fecha || telefono ? 'recojo' : 'ahora',
  fecha: fecha ?? hoy,
  hora: '',
  direccion: '',
  distrito: '',
  referencia: '',
  pagado: !(fecha || telefono),
  medio: 'efectivo',
  documento: 'interna',
  ruc: '',
  razonSocial: '',
  direccionFiscal: '',
  dni: '',
  canje: false,
  destinoId: '',
  destinoDetalle: '',
  motivo: '',
  nota: '',
})

export default function NuevoPedido() {
  const { perfil } = useAuth()
  const eligeLocal = veTodosLosLocales(perfil?.perfiles, 'nuevo_pedido')
  const hoy = fechaLimaISO()

  // «Nuevo encargo» desde Órdenes (?fecha&local&volver) y «Crear pedido» desde Conversaciones (?telefono&nombre).
  const [params] = useSearchParams()
  const fechaDeOrdenes = fechaDeLaDireccion(params.get('fecha'))
  const localDeOrdenes = localDeLaDireccion(params.get('local'))
  const volverOrdenes = volverAOrdenes(params.get('volver'))
  const telefonoDeLaConversacion = params.get('telefono')
  const nombreDeLaConversacion = params.get('nombre') ?? ''

  // ———————————————————————————————————————————————————————— catálogo ————
  const [catalogo, setCatalogo] = useState(null)
  const [sedes, setSedes] = useState([])
  const [destinos, setDestinos] = useState([])
  const [errorCarga, setErrorCarga] = useState(null)
  useEffect(() => {
    Promise.all([
      supabase.from('products').select('id, slug, nombre, precio_base, foto_url, tipo, orden').eq('disponible', true).order('nombre'),
      // La «Mediana» de las empanadas es solo de mayoristas (visible_publico = false).
      supabase.from('product_sizes').select('id, product_id, tamano, precio').eq('activo', true).eq('visible_publico', true).not('precio', 'is', null),
      // Un combo exclusivo de WhatsApp no se vende aquí (el servidor lo rechazaría igual).
      supabase.from('combos').select('id, nombre, precio_promo, foto_url').eq('activo', true).in('canal_permitido', ['presencial', 'ambos']).order('nombre'),
      supabase.from('catering_items').select('id, nombre').eq('activo', true).order('nombre'),
      supabase.from('sedes').select('id, nombre').eq('activo', true).order('nombre'),
      supabase.from('canje_destinos').select('id, nombre, requiere_detalle, orden').eq('activo', true).order('orden'),
    ]).then(([p, ps, c, ci, s, d]) => {
      const error = p.error || ps.error || c.error || ci.error || s.error
      if (error) return setErrorCarga(error.message)
      const tamanos = new Map()
      for (const t of ps.data) tamanos.set(t.product_id, [...(tamanos.get(t.product_id) ?? []), t])
      for (const lista of tamanos.values()) lista.sort((a, b) => Number(a.precio) - Number(b.precio))
      setCatalogo({ productos: p.data, tamanos, combos: c.data, catering: ci.data })
      setSedes(s.data)
      setDestinos(d.error ? [] : d.data)
    })
  }, [])

  const [sedeId, setSedeId] = useState(eligeLocal ? (localDeOrdenes && localDeOrdenes !== 'todos' ? localDeOrdenes : '') : (perfil?.sedeId ?? ''))
  useEffect(() => {
    if (eligeLocal && !sedeId && sedes.length) setSedeId(sedes[0].id)
  }, [eligeLocal, sedeId, sedes])

  // Stock del local (para marcar lo agotado y cuánto queda donde se lleva conteo).
  const [stock, setStock] = useState([])
  // Sube después de cada venta para volver a leer el stock: si no, «quedan N» seguía mostrando lo de antes de vender.
  const [versionStock, setVersionStock] = useState(0)
  useEffect(() => {
    if (!sedeId) return setStock([])
    let vivo = true
    supabase
      .from('stock')
      .select('product_id, product_size_id, disponible, cantidad, reservado')
      .eq('sede_id', sedeId)
      // Para vender cuenta lo libre: saldo − lo apartado para encargos.
      .then(({ data }) => vivo && setStock((data ?? []).map((f) => ({ ...f, cantidad: f.cantidad === null ? null : Math.max(0, f.cantidad - (f.reservado ?? 0)) }))))
    return () => {
      vivo = false
    }
  }, [sedeId, versionStock])
  const filaStock = useCallback(
    (productId, sizeId) => {
      const propia = stock.find((s) => s.product_id === productId && (s.product_size_id ?? null) === (sizeId ?? null))
      const entera = sizeId ? stock.find((s) => s.product_id === productId && !s.product_size_id) : null
      return { propia, entera }
    },
    [stock]
  )
  const estadoStock = useCallback(
    (productId, sizeId) => {
      const { propia, entera } = filaStock(productId, sizeId)
      const agotadaFila = (f) => f && (f.disponible === false || (f.cantidad !== null && f.cantidad <= 0))
      const fila = propia ?? entera
      return { agotado: Boolean(agotadaFila(entera) || agotadaFila(propia)), quedan: fila?.cantidad ?? null }
    },
    [filaStock]
  )


  // ——————————————————————————————————————————————————————— estado ————
  const [v, setV] = useState(() => estadoInicial(hoy, { fecha: fechaDeOrdenes, telefono: telefonoDeLaConversacion }))
  const set = useMemo(() => {
    const campo = (k) => (valor) => setV((prev) => ({ ...prev, [k]: valor }))
    return {
      cliente: campo('cliente'),
      fecha: campo('fecha'),
      hora: campo('hora'),
      direccion: campo('direccion'),
      distrito: campo('distrito'),
      referencia: campo('referencia'),
      medio: campo('medio'),
      ruc: campo('ruc'),
      razonSocial: campo('razonSocial'),
      direccionFiscal: campo('direccionFiscal'),
      dni: campo('dni'),
      destinoId: campo('destinoId'),
      destinoDetalle: campo('destinoDetalle'),
      motivo: campo('motivo'),
      nota: campo('nota'),
      documento: campo('documento'),
      // Lo que se lleva ahora se cobra ahora; un canje se entrega en el local y no lleva documento.
      entrega: (e) => setV((p) => ({ ...p, entrega: e, pagado: e === 'ahora' ? true : p.pagado })),
      pagado: (x) => setV((p) => ({ ...p, pagado: x })),
      canje: (x) => setV((p) => ({ ...p, canje: x, documento: 'interna', entrega: x && p.entrega === 'delivery' ? 'ahora' : p.entrega })),
    }
  }, [])

  // Cliente que llega desde Conversaciones: el registrado si ya existe; si no, uno nuevo con ese teléfono.
  useEffect(() => {
    if (!telefonoDeLaConversacion) return
    let vivo = true
    const u9 = ultimos9(telefonoDeLaConversacion)
    buscarClientes(u9)
      .catch(() => ({ clientes: [] }))
      .then(({ clientes: data }) => {
        if (!vivo) return
        const c = (data ?? []).find((x) => mismoTelefono(x.telefono ?? '', telefonoDeLaConversacion) || mismoTelefono(x.telefono_secundario ?? '', telefonoDeLaConversacion))
        set.cliente(c ? { modo: 'buscar', elegido: c } : { modo: 'nuevo', nombre: nombreDeLaConversacion, telefono: `+${telefonoDeLaConversacion.replace(/\D/g, '')}` })
      })
    return () => {
      vivo = false
    }
  }, [telefonoDeLaConversacion, nombreDeLaConversacion, set])

  // Búsqueda de clientes (por nombre o por los dígitos del teléfono).
  const [clientes, setClientes] = useState([])
  const textoCliente = v.cliente.modo === 'buscar' && !v.cliente.elegido ? (v.cliente.texto ?? '').trim() : ''
  useEffect(() => {
    if (textoCliente.length < 2) return setClientes([])
    let vivo = true
    const t = setTimeout(() => {
      buscarClientes(textoCliente)
        .then((r) => vivo && setClientes(r.clientes ?? []))
        .catch(() => vivo && setClientes([]))
    }, 250)
    return () => {
      vivo = false
      clearTimeout(t)
    }
  }, [textoCliente])
  // Al elegir un cliente con RUC/DNI, se cargan sus datos de comprobante.
  const elegido = v.cliente.elegido
  useEffect(() => {
    if (!elegido) return
    setV((p) => ({ ...p, ruc: elegido.ruc ?? '', razonSocial: elegido.razon_social ?? '', direccionFiscal: elegido.direccion_fiscal ?? '', dni: elegido.dni ?? '' }))
  }, [elegido])

  // ¿Hay Mifact para la razón social que cobra aquí (recojo/mostrador) y en delivery?
  const [docsCfg, setDocsCfg] = useState(null)
  useEffect(() => {
    if (!sedeId && eligeLocal) return
    let vivo = true
    documentosDeCaja(eligeLocal ? sedeId : null)
      .then((r) => vivo && setDocsCfg(r))
      .catch(() => vivo && setDocsCfg(null))
    return () => {
      vivo = false
    }
  }, [sedeId, eligeLocal])
  const docs = (v.entrega === 'delivery' ? docsCfg?.delivery : docsCfg?.tienda) ?? { ok: false, razonSocial: null }
  useEffect(() => {
    if (!docs.ok && v.documento !== 'interna') set.documento('interna')
  }, [docs.ok, v.documento, set])

  // ———————————————————————————————————————————————————— el ticket ————
  const [lineas, setLineas] = useState([])
  const agregar = useCallback((item) => {
    setLineas((prev) => {
      const ya = prev.find((l) => l.clave === item.clave)
      if (ya) return prev.map((l) => (l.clave === item.clave ? { ...l, cantidad: l.cantidad + 1 } : l))
      return [...prev, { ...item, key: `${item.clave}-${Date.now()}`, cantidad: 1 }]
    })
  }, [])
  const cambiarCantidad = (key, cantidad) => setLineas((prev) => prev.map((l) => (l.key === key ? { ...l, cantidad: Math.max(1, Math.min(999, cantidad)) } : l)))
  const quitar = (key) => setLineas((prev) => prev.filter((l) => l.key !== key))
  const total = lineas.reduce((s, l) => s + (l.precio ?? 0) * l.cantidad, 0)
  // Lo que queda en el local para cada línea que sale ahora (solo donde se lleva conteo): el ticket avisa si se pide más.
  // No bloquea: en el mostrador el producto está en la mano; lo que falte queda como faltante para el cierre.
  const lineasConStock = useMemo(
    () =>
      lineas.map((l) => {
        if (v.entrega !== 'ahora' || !l.stockDe) return l
        const st = estadoStock(l.stockDe.productId, l.stockDe.sizeId)
        return { ...l, quedan: st.agotado ? 0 : st.quedan }
      }),
    [lineas, v.entrega, estadoStock]
  )

  // ———————————————————————————————————————————————— tarjetas del catálogo ————
  const [busqueda, setBusqueda] = useState('')
  const [familia, setFamilia] = useState('Todo')
  const enTicket = useMemo(() => {
    const m = new Map()
    for (const l of lineas) m.set(l.tarjeta, (m.get(l.tarjeta) ?? 0) + l.cantidad)
    return m
  }, [lineas])
  const todas = useMemo(() => {
    if (!catalogo) return []
    const productos = catalogo.productos.map((p) => {
      const tam = catalogo.tamanos.get(p.id) ?? []
      const estados = tam.length ? tam.map((t) => estadoStock(p.id, t.id)) : [estadoStock(p.id, null)]
      return {
        clave: `p:${p.id}`,
        tipo: 'producto',
        producto: p,
        tamanos: tam,
        familia: p.tipo || 'Otros',
        nombre: p.nombre,
        foto: p.foto_url,
        precio: tam.length ? Number(tam[0].precio) : Number(p.precio_base),
        varios: tam.length > 1 ? tam.length : 0,
        agotado: estados.every((e) => e.agotado),
        quedan: tam.length > 1 ? null : estados[0].quedan,
        orden: p.orden ?? 0,
      }
    })
    const combos = catalogo.combos.map((c) => ({ clave: `c:${c.id}`, tipo: 'combo', combo: c, familia: 'Combos', nombre: c.nombre, foto: c.foto_url, precio: Number(c.precio_promo), varios: 0, agotado: false, quedan: null, orden: 0 }))
    const catering = catalogo.catering.map((c) => ({ clave: `k:${c.id}`, tipo: 'catering', item: c, familia: 'Catering', nombre: c.nombre, foto: null, precio: null, varios: 0, agotado: false, quedan: null, orden: 0 }))
    return [...productos, ...combos, ...catering]
  }, [catalogo, estadoStock])
  const familias = useMemo(() => {
    const presentes = new Set(todas.map((t) => t.familia))
    const conocidas = ORDEN_FAMILIAS.filter((f) => presentes.has(f))
    const otras = [...presentes].filter((f) => !ORDEN_FAMILIAS.includes(f) && f !== 'Combos' && f !== 'Catering').sort()
    return ['Todo', ...conocidas, ...otras, ...(presentes.has('Combos') ? ['Combos'] : []), ...(presentes.has('Catering') ? ['Catering'] : [])]
  }, [todas])
  const tarjetas = useMemo(() => {
    const q = sinTildes(busqueda.trim())
    return todas
      .filter((t) => (familia === 'Todo' ? t.tipo !== 'catering' || q : t.familia === familia))
      .filter((t) => !q || sinTildes(`${t.nombre} ${t.familia}`).includes(q))
      .sort((a, b) => (familia === 'Todo' ? posFamilia(a.familia) - posFamilia(b.familia) : 0) || a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es'))
      .map((t) => ({ ...t, enTicket: enTicket.get(t.clave) ?? 0 }))
  }, [todas, familia, busqueda, enTicket])

  const [eligiendoTamano, setEligiendoTamano] = useState(null)
  const tocar = useCallback(
    (t) => {
      if (t.tipo === 'combo') return agregar({ clave: t.clave, tarjeta: t.clave, tipo: 'combo', comboId: t.combo.id, nombre: t.nombre, precio: t.precio })
      if (t.tipo === 'catering') return agregar({ clave: t.clave, tarjeta: t.clave, tipo: 'catering', busquedaItem: t.item.nombre, nombre: t.nombre, precio: null })
      if (t.tamanos.length > 1) return setEligiendoTamano(t)
      const tam = t.tamanos[0] ?? null
      agregar({
        clave: `${t.clave}:${tam?.id ?? ''}`,
        tarjeta: t.clave,
        tipo: 'producto',
        productoId: t.producto.slug,
        stockDe: { productId: t.producto.id, sizeId: tam?.id ?? null },
        tamano: tam?.tamano ?? null,
        nombre: t.nombre + (tam ? ` (${tam.tamano})` : ''),
        precio: tam ? Number(tam.precio) : t.precio,
      })
    },
    [agregar]
  )
  const elegirTamano = (t, tam) => {
    agregar({ clave: `${t.clave}:${tam.id}`, tarjeta: t.clave, tipo: 'producto', productoId: t.producto.slug, stockDe: { productId: t.producto.id, sizeId: tam.id }, tamano: tam.tamano, nombre: `${t.nombre} (${tam.tamano})`, precio: Number(tam.precio) })
    setEligiendoTamano(null)
  }

  // ———————————————————————————————————————————————————————— registrar ————
  const [hojaMovil, setHojaMovil] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const [resultado, setResultado] = useState(null)

  const telefonoCliente = v.cliente.modo === 'nuevo' ? v.cliente.telefono.trim() : (v.cliente.elegido?.telefono ?? '')
  const falta = useMemo(() => {
    if (!lineas.length) return 'Agrega al menos un producto'
    if (eligeLocal && !sedeId) return 'Elige el local'
    if (v.cliente.modo === 'buscar' && !v.cliente.elegido) return 'Elige un cliente o usa «Cliente varios»'
    if (v.cliente.modo === 'nuevo') {
      if (!v.cliente.nombre.trim()) return 'Escribe el nombre del cliente'
      if (v.cliente.telefono.trim() && !normalizarTelefono(v.cliente.telefono)) return 'El teléfono no es válido'
    }
    if (v.entrega !== 'ahora' && (!v.fecha || !v.hora)) return 'Elige el día y la hora'
    if (v.entrega === 'recojo' && docsCfg?.horarios?.length) {
      const r = validarHoraDeRecojo({ horarios: docsCfg.horarios, fechaISO: v.fecha, hora: v.hora, ahora: new Date() })
      if (r.motivo === 'LOCAL_CERRADO') return 'El local no abre ese día'
      if (r.motivo === 'HORA_PASADA') return 'Esa hora ya pasó: elige otra'
      if (r.motivo === 'FUERA_DE_HORARIO') return `A esa hora el local está cerrado (${r.abre} a ${r.cierra})`
    }
    if (v.entrega === 'delivery') {
      if (!v.direccion.trim() || !v.distrito.trim()) return 'Falta la dirección y el distrito'
      if (!telefonoCliente) return 'Un delivery necesita el teléfono del cliente'
    }
    if (v.canje) {
      if (!v.destinoId) return 'Elige para quién es el canje'
      if (destinos.find((d) => d.id === v.destinoId)?.requiere_detalle && !v.destinoDetalle.trim()) return 'Escribe el detalle del canje'
      if (!v.motivo.trim()) return 'El motivo del canje es obligatorio'
      return null
    }
    if (v.pagado && !v.medio) return 'Elige con qué pagó'
    if (v.documento === 'factura') {
      if (v.cliente.modo === 'varios') return 'Una factura necesita un cliente con RUC'
      if (v.ruc.length !== 11) return 'Escribe el RUC (11 dígitos)'
      if (!v.razonSocial.trim()) return 'Escribe la razón social'
    }
    if (v.documento === 'boleta' && total > 700 && v.dni.length !== 8) return 'Sobre S/ 700 la boleta necesita DNI'
    return null
  }, [lineas, eligeLocal, sedeId, v, telefonoCliente, destinos, total, docsCfg])

  const registrar = useCallback(async () => {
    if (falta || enviando) return
    setEnviando(true)
    setError(null)
    try {
      const cliente =
        v.cliente.modo === 'varios'
          ? null
          : v.cliente.modo === 'nuevo'
            ? { nombre: v.cliente.nombre.trim(), telefono: v.cliente.telefono.trim() || null }
            : { nombre: v.cliente.elegido.nombre, telefono: v.cliente.elegido.telefono ?? null }
      const seLleva = v.entrega === 'ahora'
      const facturacion =
        v.documento === 'factura'
          ? { ruc: v.ruc, razonSocial: v.razonSocial.trim(), direccionFiscal: v.direccionFiscal.trim() || null }
          : v.documento === 'boleta' && v.dni
            ? { dni: v.dni }
            : null
      const data = await crearPedidoDashboard({
        cliente,
        tipoEntrega: v.entrega === 'delivery' ? 'delivery' : 'tienda',
        seLlevaAhora: seLleva,
        fechaEntrega: seLleva ? hoy : v.fecha,
        horario: seLleva ? '' : v.hora,
        direccion: v.entrega === 'delivery' ? v.direccion.trim() : null,
        distrito: v.entrega === 'delivery' ? v.distrito.trim() : null,
        referencia: v.entrega === 'delivery' && v.referencia.trim() ? v.referencia.trim() : null,
        items: lineas.map((l) =>
          l.tipo === 'producto'
            ? { tipo: 'producto', productoId: l.productoId, tamano: l.tamano, cantidad: l.cantidad }
            : l.tipo === 'combo'
              ? { tipo: 'combo', comboId: l.comboId, cantidad: l.cantidad }
              : { tipo: 'catering', busquedaItem: l.busquedaItem, cantidad: l.cantidad }
        ),
        yaPago: !v.canje && v.pagado,
        ...(!v.canje && v.pagado ? { metodoPago: v.medio } : {}),
        tipoDocumento: v.canje ? 'interna' : v.documento,
        ...(facturacion ? { facturacion } : {}),
        ...(v.canje ? { canje: { destinoId: v.destinoId, detalle: v.destinoDetalle.trim() || null, motivo: v.motivo.trim() } } : {}),
        nota: v.nota.trim() || null,
        ...(eligeLocal ? { sedeId } : {}),
      })
      setResultado(data)
      setHojaMovil(false)
    } catch (e) {
      setError(e)
    } finally {
      setEnviando(false)
    }
  }, [falta, enviando, v, lineas, hoy, eligeLocal, sedeId])

  const nuevaVenta = () => {
    setVersionStock((n) => n + 1)
    setResultado(null)
    setLineas([])
    setError(null)
    setV(estadoInicial(hoy, {}))
    setBusqueda('')
  }

  // Atajos: «/» busca, Enter agrega el primer resultado (desde el buscador), F9 registra.
  const refBuscar = useRef(null)
  useEffect(() => {
    const alPulsar = (e) => {
      if (resultado) return
      const escribiendo = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
      if (e.key === '/' && !escribiendo) {
        e.preventDefault()
        refBuscar.current?.focus()
      } else if (e.key === 'F9') {
        e.preventDefault()
        registrar()
      }
    }
    window.addEventListener('keydown', alPulsar)
    return () => window.removeEventListener('keydown', alPulsar)
  }, [registrar, resultado])

  useOcultarMenuInferior(!resultado && (lineas.length > 0 || hojaMovil))

  const nombreSede = eligeLocal ? (sedes.find((s) => s.id === sedeId)?.nombre ?? null) : (perfil?.sedeNombre ?? null)
  const rutaVolver = useMemo(() => {
    if (!volverOrdenes) return null
    const u = new URL(volverOrdenes, window.location.origin)
    if (fechaDeLaDireccion(v.fecha)) u.searchParams.set('fecha', v.fecha)
    if (eligeLocal) u.searchParams.set('local', sedeId || 'todos')
    return `${u.pathname}${u.search}`
  }, [volverOrdenes, v.fecha, sedeId, eligeLocal])

  const textoBoton = v.canje ? 'Registrar canje' : `Registrar · ${soles(total)}`

  if (errorCarga) return <p className="p-6 text-sm text-red-600">Error al cargar el catálogo: {errorCarga}</p>
  if (resultado) return <ResultadoVenta r={resultado} onNueva={nuevaVenta} rutaVolver={rutaVolver} />

  const ticket = (opciones) => (
    <TicketCaja
      v={{ ...v, hoy, horarios: docsCfg?.horarios }}
      set={set}
      lineas={lineasConStock}
      onCantidad={cambiarCantidad}
      onQuitar={quitar}
      total={total}
      clientes={clientes}
      docs={docs}
      destinos={destinos}
      {...opciones}
    />
  )
  const avisoError = error && (error.codigo === 'CAJA_CERRADA' ? (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
      La caja de este local está cerrada: ábrela para cobrar.{' '}
      <Link to="/caja" className="font-semibold underline">
        Abrir caja
      </Link>
    </div>
  ) : (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
      No se pudo registrar: {error.message}
      {error.detalle ? <span className="mt-0.5 block text-xs opacity-80">{typeof error.detalle === 'string' ? error.detalle : JSON.stringify(error.detalle)}</span> : null}
    </div>
  ))
  const botonRegistrar = (
    <button
      type="button"
      onClick={registrar}
      disabled={Boolean(falta) || enviando}
      className="group flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-tinta px-5 text-base font-bold text-white shadow-lg shadow-tinta/20 transition hover:bg-black active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-gris/40 disabled:shadow-none"
    >
      {enviando ? 'Registrando…' : textoBoton}
      <kbd className="hidden rounded-md bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold md:inline">F9</kbd>
    </button>
  )

  return (
    <div className="pb-28 pt-3 lg:pb-6 lg:pt-5">
      {/* Encabezado: local y aviso de encargo desde Órdenes */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="hidden text-2xl font-bold tracking-tight text-tinta md:block">Nuevo pedido</h1>
          <p className="text-sm text-gris">
            {nombreSede ? `Local ${nombreSede}` : 'Elige el local'} · {v.canje ? 'canje' : v.entrega === 'ahora' ? 'mostrador' : v.entrega === 'recojo' ? 'encargo para recoger' : 'delivery'}
          </p>
        </div>
        {eligeLocal && (
          <select value={sedeId} onChange={(e) => setSedeId(e.target.value)} aria-label="Local" className="h-10 rounded-xl border border-borde bg-white px-3 text-sm font-semibold outline-none focus:border-acento">
            {sedes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </select>
        )}
      </div>
      {rutaVolver && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-acento/40 bg-acento-suave px-3 py-2.5">
          <p className="text-sm font-semibold text-acento-oscuro" aria-live="polite">
            {textoRegistrandoPara(fechaDeLaDireccion(v.fecha), nombreSede)}
          </p>
          <Link to={rutaVolver} className="text-xs font-semibold text-tinta underline underline-offset-2">
            Volver a Órdenes
          </Link>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_440px]">
        <CatalogoCaja
          ref={refBuscar}
          busqueda={busqueda}
          onBusqueda={setBusqueda}
          familias={familias}
          familia={familia}
          onFamilia={setFamilia}
          tarjetas={tarjetas}
          onTocar={tocar}
          onEnterBusqueda={() => tarjetas[0] && tocar(tarjetas[0])}
          cargando={!catalogo}
        />

        {/* Escritorio: el ticket fijo a la derecha */}
        <aside className="hidden lg:block">
          <div className="sticky top-4 flex max-h-[calc(100dvh-13.5rem)] min-h-[30rem] flex-col rounded-3xl border border-borde/70 bg-white shadow-[0_8px_30px_-12px_rgba(34,33,29,0.25)]">
            <div className="min-h-0 flex-1 overflow-y-auto p-4">{ticket()}</div>
            <div className="space-y-2 border-t border-borde/70 p-4">
              {avisoError}
              {falta && lineas.length > 0 && <p className="text-center text-xs font-semibold text-acento-oscuro">{falta}</p>}
              {botonRegistrar}
            </div>
          </div>
        </aside>
      </div>

      {/* Celular: total fijo abajo y «Continuar» abre entrega · pago · documento */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-borde/70 bg-white/95 px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3 shadow-[0_-8px_24px_-12px_rgba(34,33,29,0.2)] backdrop-blur lg:hidden">
        <button
          type="button"
          onClick={() => setHojaMovil(true)}
          disabled={!lineas.length}
          className="flex h-14 w-full items-center justify-between rounded-2xl bg-tinta px-5 text-white shadow-lg shadow-tinta/20 transition active:scale-[0.99] disabled:bg-gris/40 disabled:shadow-none"
        >
          <span className="text-left">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-white/70">
              {lineas.reduce((s, l) => s + l.cantidad, 0)} producto(s)
            </span>
            <span className="block text-lg font-bold tabular-nums">{soles(total)}</span>
          </span>
          <span className="flex items-center gap-1 text-base font-bold">
            Continuar <ChevronRight size={20} aria-hidden />
          </span>
        </button>
      </div>

      {hojaMovil && (
        <div className="fixed inset-0 z-40 flex flex-col bg-crema lg:hidden" role="dialog" aria-modal="true" aria-label="Completar la venta">
          <div className="flex items-center justify-between border-b border-borde/70 bg-white px-4 py-3">
            <p className="text-base font-bold">Completar venta</p>
            <button type="button" onClick={() => setHojaMovil(false)} aria-label="Volver al catálogo" className="grid h-10 w-10 place-items-center rounded-full hover:bg-hueso">
              <X size={20} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{ticket()}</div>
          <div className="space-y-2 border-t border-borde/70 bg-white px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3">
            {avisoError}
            {falta && <p className="text-center text-xs font-semibold text-acento-oscuro">{falta}</p>}
            {botonRegistrar}
          </div>
        </div>
      )}

      {eligiendoTamano && <HojaTamanos t={eligiendoTamano} estadoStock={estadoStock} onElegir={elegirTamano} onCerrar={() => setEligiendoTamano(null)} />}
    </div>
  )
}

/** Hoja pequeña para elegir el tamaño (con su precio y si está agotado en este local). */
function HojaTamanos({ t, estadoStock, onElegir, onCerrar }) {
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onCerrar()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onCerrar])
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-tinta/40 p-0 sm:items-center sm:p-4" onClick={onCerrar}>
      <div role="dialog" aria-modal="true" aria-label={`Tamaños de ${t.nombre}`} onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-t-3xl bg-white p-4 shadow-2xl sm:rounded-3xl">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-base font-bold">{t.nombre}</p>
          <button type="button" onClick={onCerrar} aria-label="Cerrar" className="grid h-9 w-9 place-items-center rounded-full hover:bg-hueso">
            <X size={18} />
          </button>
        </div>
        <ul className="space-y-1.5">
          {t.tamanos.map((tam, i) => {
            const s = estadoStock(t.producto.id, tam.id)
            return (
              <li key={tam.id}>
                <button
                  type="button"
                  autoFocus={i === 0}
                  onClick={() => onElegir(t, tam)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-borde px-3.5 py-3 text-left transition hover:border-acento/60 hover:bg-hueso focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-acento"
                >
                  <span className="text-sm font-semibold">
                    {tam.tamano}
                    {s.agotado && <span className="ml-2 rounded-full bg-tinta/85 px-2 py-0.5 text-[10px] font-bold uppercase text-white">Agotado</span>}
                    {!s.agotado && s.quedan !== null && <span className="ml-2 text-xs font-normal text-gris">quedan {s.quedan}</span>}
                  </span>
                  <span className="text-sm font-bold tabular-nums">{soles(tam.precio)}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

const ESTADO_TEXTO = { delivered: 'Entregado', paid: 'Pagado', confirmed: 'Por cobrar' }

/** Después de «Registrar»: el número, el comprobante (emitido o pendiente con «Reintentar») y lo que se imprime. */
function ResultadoVenta({ r, onNueva, rutaVolver }) {
  const [comp, setComp] = useState(r.comprobante)
  const [reintentando, setReintentando] = useState(false)
  const [errorPdf, setErrorPdf] = useState(null)
  const reintentar = async () => {
    setReintentando(true)
    try {
      setComp(await reintentarComprobanteDeVenta(r.numero, r.tipoDocumento, comp?.comprobanteId ?? null))
    } catch (e) {
      setComp({ estado: 'pendiente', codigo: e.codigo, mensaje: e.message })
    } finally {
      setReintentando(false)
    }
  }
  const imprimir = (formato) =>
    abrirPdfAutenticado(`/api/dashboard/orders/${encodeURIComponent(r.numero)}/comprobante.pdf?formato=${formato}`, `${r.numero}.pdf`).catch((e) => setErrorPdf(e.message))
  const tipoDoc = r.tipoDocumento === 'boleta' ? 'Boleta' : r.tipoDocumento === 'factura' ? 'Factura' : null

  return (
    <div className="mx-auto max-w-md py-6">
      <div className="rounded-3xl border border-borde/70 bg-white p-6 text-center shadow-[0_8px_30px_-12px_rgba(34,33,29,0.25)]">
        <CheckCircle2 size={44} className="mx-auto text-ok" aria-hidden />
        <p className="mt-2 text-xl font-bold">{r.tipoPedido === 'canje' ? 'Canje' : r.estado === 'delivered' ? 'Venta' : 'Pedido'} {r.numero}</p>
        <p className="mt-1 text-sm text-gris">
          {ESTADO_TEXTO[r.estado] ?? r.estado} · {r.tipoPedido === 'canje' ? 'sin cobro' : soles(r.total)}
        </p>

        {r.sinTurno && (
          <p className="mt-4 rounded-xl bg-acento-suave px-3 py-2.5 text-left text-xs text-acento-oscuro">
            <b>Cobrado sin caja abierta:</b> no entra al arqueo de ningún turno.
          </p>
        )}

        {r.faltantes?.length > 0 && (
          <div className="mt-4 rounded-xl bg-acento-suave px-3 py-2.5 text-left text-xs text-acento-oscuro">
            <p className="flex items-center gap-1.5 font-bold">
              <TriangleAlert size={14} aria-hidden /> El stock no alcanzaba: quedó en 0
            </p>
            <ul className="mt-1 list-disc pl-5">
              {r.faltantes.map((f) => (
                <li key={`${f.producto}${f.tamano ?? ''}`}>
                  {f.producto}
                  {f.tamano ? ` (${f.tamano})` : ''}: faltaron {f.faltante}
                </li>
              ))}
            </ul>
          </div>
        )}

        {tipoDoc && comp?.estado === 'emitido' && (
          <div className="mt-4 rounded-xl bg-ok-suave px-3 py-2.5 text-left text-sm text-ok">
            <p className="font-bold">
              {tipoDoc} {comp.comprobante.numero} emitida
            </p>
            <p className="text-xs">{comp.comprobante.estadoLegible}</p>
          </div>
        )}
        {tipoDoc && comp?.estado === 'pendiente' && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-left text-sm text-amber-800">
            <p className="font-bold">Comprobante pendiente</p>
            <p className="text-xs">{comp.mensaje} La venta quedó registrada.</p>
            <button type="button" onClick={reintentar} disabled={reintentando} className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-800 disabled:opacity-60">
              <RotateCcw size={13} aria-hidden /> {reintentando ? 'Reintentando…' : 'Reintentar'}
            </button>
          </div>
        )}

        <div className="mt-5 grid gap-2">
          <button type="button" onClick={onNueva} autoFocus className="h-12 rounded-2xl bg-tinta text-base font-bold text-white shadow-lg shadow-tinta/20 transition hover:bg-black">
            Nueva venta
          </button>
          {rutaVolver && (
            <Link to={rutaVolver} className="grid h-11 place-items-center rounded-2xl border border-borde text-sm font-semibold hover:border-tinta/40">
              Volver a Órdenes
            </Link>
          )}
          <div className="flex justify-center gap-4 pt-1">
            <button type="button" onClick={() => imprimir('ticket')} className="inline-flex items-center gap-1.5 text-sm font-semibold text-acento-oscuro underline underline-offset-2">
              <Printer size={15} aria-hidden /> Ticket (80 mm)
            </button>
            <button type="button" onClick={() => imprimir('a4')} className="inline-flex items-center gap-1.5 text-sm font-semibold text-gris underline underline-offset-2">
              <FileText size={15} aria-hidden /> Comprobante A4
            </button>
          </div>
          {errorPdf && <p className="text-xs text-red-600">{errorPdf}</p>}
        </div>
      </div>
    </div>
  )
}
