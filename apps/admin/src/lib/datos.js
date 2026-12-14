import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'

const PAGINA = 1000 // tope de filas por consulta de PostgREST
const PAGINAS_A_LA_VEZ = 4

/**
 * Trae TODAS las filas de una consulta, página por página. PostgREST corta en
 * 1000 filas sin avisar — Clientes ya traía los pedidos con ese tope silencioso
 * (columna "Último pedido"), y los segmentos nuevos contarían mal en cuanto se
 * pasara de ahí. `construir` recibe (desde, hasta) y devuelve la consulta ya con
 * su `.range(desde, hasta)` aplicado por esta función.
 */
export async function traerTodo(construir) {
  // Las páginas se piden de a varias a la vez: una tras otra, los ~6.300 clientes tardaban ~5 s (7 viajes a la base).
  const filas = []
  for (let desde = 0; ; desde += PAGINA * PAGINAS_A_LA_VEZ) {
    const tanda = await Promise.all(
      Array.from({ length: PAGINAS_A_LA_VEZ }, (_, i) => construir().range(desde + i * PAGINA, desde + (i + 1) * PAGINA - 1))
    )
    for (const { data, error } of tanda) {
      if (error) throw error
      filas.push(...data)
      if (data.length < PAGINA) return filas
    }
  }
}

/**
 * Se suscribe a cambios de una o varias tablas (Realtime respeta la RLS por
 * sede) y llama a `alCambiar`. Cada suscripción usa un nombre de canal propio:
 * varias pantallas/hook a la vez sobre la misma tabla (el menú, el Resumen, el
 * Control Tower) no deben pisarse entre sí.
 */
export function suscribirTablas(tablas, alCambiar) {
  const nombre = `bakeos-${tablas.join('-')}-${Math.random().toString(36).slice(2, 8)}`
  let canal = supabase.channel(nombre)
  for (const tabla of tablas) {
    canal = canal.on('postgres_changes', { event: '*', schema: 'public', table: tabla }, alCambiar)
  }
  canal.subscribe()
  return () => supabase.removeChannel(canal)
}

/** Hora actual que se refresca sola (cada `cadaMs`) — para que "hoy" y la fecha de la portada no queden congelados. */
export function useAhora(cadaMs = 60_000) {
  const [ahora, setAhora] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), cadaMs)
    return () => clearInterval(t)
  }, [cadaMs])
  return ahora
}

/**
 * Carga + recarga de datos: corre `cargar` al montar, cuando cambia alguna
 * tabla suscrita (Realtime), cada `refrescarCadaMs` y al volver a la pestaña.
 * `cargar` devuelve el dato nuevo; esto devuelve { datos, error, cargando, recargar }.
 */
export function useDatosVivos(cargar, { tablas = [], deps = [], refrescarCadaMs = 0 } = {}) {
  const [estado, setEstado] = useState({ datos: null, error: null })
  const cargarRef = useRef(cargar)
  cargarRef.current = cargar
  const version = useRef(0)

  // Devuelve la promesa: quien acaba de guardar algo puede esperar a ver el dato nuevo.
  const recargar = () => {
    const mia = ++version.current
    return cargarRef
      .current()
      .then((datos) => {
        if (mia === version.current) setEstado({ datos, error: null })
      })
      .catch((err) => {
        if (mia === version.current) setEstado((e) => ({ ...e, error: err.message ?? String(err) }))
      })
  }

  // Aplica en pantalla lo que la API ya confirmó (p. ej. «producido») sin esperar a la próxima carga. Invalida las
  // cargas en curso: traerían el dato de antes y lo pisarían.
  const ajustarDatos = (cambio) => {
    version.current++
    setEstado((e) => (e.datos === null ? e : { datos: cambio(e.datos), error: null }))
  }

  useEffect(() => {
    recargar()
    const quitar = tablas.length ? suscribirTablas(tablas, recargar) : null
    const intervalo = refrescarCadaMs ? setInterval(recargar, refrescarCadaMs) : null
    const alVolver = () => document.visibilityState === 'visible' && recargar()
    document.addEventListener('visibilitychange', alVolver)
    return () => {
      quitar?.()
      if (intervalo) clearInterval(intervalo)
      document.removeEventListener('visibilitychange', alVolver)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tablas.join(','), refrescarCadaMs, ...deps])

  return { datos: estado.datos, error: estado.error, cargando: estado.datos === null && !estado.error, recargar, ajustarDatos }
}

/** Cambia el estado de un pedido (RLS decide si tienes permiso; el trigger de la base valida la transición). Devuelve null si salió bien o el mensaje de error. */
export async function actualizarEstadoPedido(numero, nuevoEstado) {
  const { error, data } = await supabase
    .from('orders')
    .update({ estado: nuevoEstado, actualizado_en: new Date().toISOString() })
    .eq('numero', numero)
    .select('numero')
  if (error) return `No se pudo actualizar ${numero}: ${error.message}`
  // RLS bloqueó la fila (no es de tu sede) sin lanzar error: PostgREST simplemente no devuelve nada.
  if (!data || data.length === 0) return `No tienes permiso para editar el pedido ${numero} (no es de tu sede).`
  return null
}
