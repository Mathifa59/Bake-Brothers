import { useMemo } from 'react'
import { BarChart3, ShoppingBag, Factory, Headset } from 'lucide-react'
import {
  diaSemanaLegible,
  partesLima,
  sumarIngresos,
  variacionPorcentual,
  ventanasComparacion,
  ventasPorHora,
} from '@bakebrothers/domain'
import { useAuth } from '../context/AuthContext'
import { useAlertas } from '../context/AlertasContext'
import { useAtencion } from '../hooks/useAtencion'
import { supabase } from '../lib/supabase'
import { traerTodo, useDatosVivos } from '../lib/datos'
import { duracionLegible, formatoPrecio, horaLegible, saludoSegunHora } from '../utils/formato'
import { Cargando, EncabezadoBloque, ErrorCarga, Kpi, Portada, Tarjeta } from '../components/bakeos/ui'
import TarjetaAlertas from '../components/bakeos/TarjetaAlertas'
import GraficoArea, { etiquetaHora } from '../components/bakeos/GraficoArea'

const consultaPedidos = (desde, hasta) => () =>
  supabase
    .from('orders')
    .select('total, estado, creado_en, sede_id, customers!inner(es_interno)')
    .eq('customers.es_interno', false) // los envíos a un local propio no son ventas
    .neq('canal', 'mayorista') // las órdenes de mayoristas son transferencias internas a precio interno (ver Unidades), no venta al público
    .gte('creado_en', desde.toISOString())
    .lte('creado_en', hasta.toISOString())
    .order('creado_en', { ascending: true })

// Datos del Resumen. Los KPIs del día salen de metricas_kpis (la función que ya
// existe, con la definición única de "ingreso"). La comparación contra la
// semana anterior NO puede usarla: metricas_kpis corta por día completo, no por
// hora. En vez de duplicar esa lógica en una segunda función SQL, los dos
// cortes (hoy hasta ahora / semana anterior hasta la misma hora de Lima) se
// suman con la MISMA definición de ingreso del dominio (`cuentaComoIngreso`,
// la lista que metricas_kpis ya replica) sobre los pedidos de esas ventanas.
async function cargarResumen(ahora, sedeId) {
  const v = ventanasComparacion(ahora)
  const hoy = partesLima(ahora).fecha
  const [kpis, pedidosHoy, pedidosAnterior, enCurso] = await Promise.all([
    supabase.rpc('metricas_kpis', { p_desde: hoy, p_hasta: hoy, p_sede_id: sedeId ?? null }).single(),
    traerTodo(consultaPedidos(v.hoy.desde, v.hoy.hasta)),
    traerTodo(consultaPedidos(v.semanaAnterior.desde, v.semanaAnterior.hasta)),
    traerTodo(() => supabase.from('orders').select('estado').in('estado', ['confirmed', 'paid', 'in_production'])),
  ])
  if (kpis.error) throw kpis.error
  // Un operador ve por RLS también los pedidos SIN sede (para poder tomarlos), pero esos no son de su sede:
  // no se suman a sus ventas (si no, se contarían en las dos sedes a la vez). El administrador ve el total.
  const deMiSede = (p) => !sedeId || p.sede_id === sedeId
  return {
    kpis: kpis.data,
    pedidosHoy: pedidosHoy.filter(deMiSede),
    pedidosAnterior: pedidosAnterior.filter(deMiSede),
    enProduccion: enCurso.filter((p) => p.estado === 'in_production').length,
    porIniciar: enCurso.filter((p) => p.estado !== 'in_production').length,
    ventanas: v,
  }
}

function seriePorHora(pedidosHoy, ahora) {
  const filas = ventasPorHora(pedidosHoy)
  const horaActual = partesLima(ahora).hora
  const inicio = Math.min(10, filas[0]?.hora ?? 10)
  const fin = Math.max(horaActual, filas.at(-1)?.hora ?? 0, inicio + 5)
  const porHora = new Map(filas.map((f) => [f.hora, f]))
  return Array.from({ length: Math.min(fin, 23) - inicio + 1 }, (_, i) => {
    const hora = inicio + i
    return { hora, ventas: porHora.get(hora)?.ventas ?? 0 }
  })
}

export default function Resumen() {
  const { perfil } = useAuth()
  const { alertas, error: errorAlertas, ahora } = useAlertas()
  const { resumen: atencion } = useAtencion()
  const { datos, error } = useDatosVivos(() => cargarResumen(ahora, perfil?.rol === 'admin' ? null : perfil?.sedeId), {
    tablas: ['orders'],
    deps: [ahora.getTime()],
  })

  const diaAnterior = datos ? diaSemanaLegible(datos.ventanas.fechaSemanaAnterior) : ''
  const horaCorte = horaLegible(ahora)
  const comparacion = useMemo(() => {
    if (!datos) return null
    const hoy = sumarIngresos(datos.pedidosHoy)
    const anterior = sumarIngresos(datos.pedidosAnterior)
    return { hoy, anterior, variacion: variacionPorcentual(hoy, anterior) }
  }, [datos])

  const serie = useMemo(() => (datos ? seriePorHora(datos.pedidosHoy, ahora) : []), [datos, ahora])
  const horaPico = useMemo(() => {
    const conVentas = serie.filter((p) => p.ventas > 0)
    return conVentas.length ? conVentas.reduce((a, b) => (b.ventas > a.ventas ? b : a)) : null
  }, [serie])

  const saludo = saludoSegunHora(ahora)
  const nombre = perfil?.nombre ?? (perfil?.rol === 'admin' ? null : `Equipo ${perfil?.sedeNombre ?? ''}`.trim())
  const titulo = nombre ? `${saludo}, ${nombre}` : saludo

  const detalleVentas = !comparacion
    ? ''
    : comparacion.variacion === null
      ? `Sin ventas el ${diaAnterior} anterior hasta las ${horaCorte} para comparar`
      : `${comparacion.variacion >= 0 ? '+' : '−'}${Math.abs(comparacion.variacion).toFixed(1)}% vs. ${diaAnterior} anterior hasta las ${horaCorte}`

  return (
    <>
      <Portada
        titulo={titulo}
        subtitulo={`Aquí tienes el pulso de ${perfil?.rol === 'admin' ? 'Bake Brothers' : (perfil?.sedeNombre ?? 'tu sede')} para tomar decisiones rápidas.`}
      />

      {/* Celular: prioridades arriba de los números. Desde 1280 px: números y gráfico a la izquierda, prioridades al lado. */}
      <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(340px,420px)] xl:items-start xl:gap-6">
      <div className="xl:order-2 xl:sticky xl:top-24">
        <TarjetaAlertas alertas={alertas} error={errorAlertas} ahora={ahora} />
      </div>

      <div className="min-w-0 xl:order-1">
      {error && <ErrorCarga mensaje={error} />}
      {!datos && !error && <Cargando />}

      {datos && (
        <>
          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi
              icono={BarChart3}
              etiqueta="Ventas de hoy"
              valor={formatoPrecio(datos.kpis.ingresos ?? 0)}
              detalle={detalleVentas}
            />
            <Kpi
              icono={ShoppingBag}
              tono="lila"
              etiqueta="Pedidos"
              valor={Number(datos.kpis.pedidos ?? 0)}
              detalle={`Ticket promedio ${formatoPrecio(datos.kpis.ticket_promedio ?? 0)}`}
            />
            <Kpi
              icono={Factory}
              tono="verde"
              etiqueta="Producción"
              valor={datos.enProduccion}
              detalle={`en producción · ${datos.porIniciar} por iniciar`}
            />
            <Kpi
              icono={Headset}
              tono="azul"
              etiqueta="Atención"
              valor={
                atencion?.humana.muestras && Number.isFinite(Number(atencion.humana.promedioSegundos))
                  ? duracionLegible(atencion.humana.promedioSegundos)
                  : 'Sin datos aún'
              }
              detalle={
                atencion?.humana.muestras
                  ? 'Primera respuesta humana · 30 días'
                  : 'Aún sin respuestas humanas registradas'
              }
            />
          </div>

          <Tarjeta className="mt-4 p-4">
            <EncabezadoBloque
              etiqueta="Ventas por hora"
              titulo={
                horaPico
                  ? `La hora más fuerte hasta ahora: ${etiquetaHora(horaPico.hora)} (${formatoPrecio(horaPico.ventas)})`
                  : 'Aún no hay ventas hoy'
              }
            />
            <GraficoArea puntos={serie} alt="Ventas de hoy por hora, en soles" />
            <p className="mt-2 text-[11px] leading-snug text-gris">
              Hora de Lima, hasta las {horaCorte} La comparación con el {diaAnterior} anterior es hasta esa misma
              hora, no contra el día completo.
              {comparacion && comparacion.anterior > 0 && (
                <> El {diaAnterior} anterior, a esa hora, se habían vendido {formatoPrecio(comparacion.anterior)}.</>
              )}
            </p>
          </Tarjeta>
        </>
      )}
      </div>
      </div>
    </>
  )
}
