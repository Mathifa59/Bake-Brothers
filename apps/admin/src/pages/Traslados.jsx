import { useEffect, useMemo, useState } from 'react'
import { pestanasTraslados } from '@bakebrothers/domain'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { traerTodo } from '../lib/datos'
import { armarSkus } from '../utils/unidades'
import { Portada } from '../components/bakeos/ui'
import { Segmento } from '../components/traslados/comunes'
import EntreLocales from '../components/traslados/EntreLocales'
import Ruta from '../components/traslados/Ruta'

/**
 * Fase 2 · D3 — Traslados. Dos pestañas según el perfil:
 *  · Entre locales (Caja y Producción, de su local): sale de un local y entra al otro con lo que confirma quien recibe.
 *  · Ruta (Órdenes y Caja): ventas en la ruta al precio Calle y la liquidación al volver, con el efectivo a la caja.
 * Un traslado no es venta: no se cobra ni aparece en ventas.
 */
export default function Traslados() {
  const { perfil } = useAuth()
  const esAdmin = perfil?.rol === 'admin'
  const ve = pestanasTraslados(perfil?.perfiles)
  const opciones = [...(ve.entreLocales ? [['locales', 'Entre locales']] : []), ...(ve.ruta ? [['ruta', 'Ruta']] : [])]
  const [pestana, setPestana] = useState(() => {
    const guardada = sessionStorage.getItem('bb_traslados_pestana')
    return opciones.some(([id]) => id === guardada) ? guardada : (opciones[0]?.[0] ?? 'locales')
  })
  const [sedes, setSedes] = useState([])
  const [catalogo, setCatalogo] = useState({ productos: [], tamanos: [] })

  useEffect(() => {
    sessionStorage.setItem('bb_traslados_pestana', pestana)
  }, [pestana])

  useEffect(() => {
    supabase
      .from('sedes')
      .select('id, nombre')
      .eq('activo', true)
      .order('nombre')
      .then(({ data }) => setSedes(data ?? []))
    if (!ve.entreLocales) return
    Promise.all([
      traerTodo(() => supabase.from('products').select('id, nombre, tipo').eq('disponible', true).order('nombre')),
      traerTodo(() => supabase.from('product_sizes').select('id, product_id, tamano, orden, visible_publico').eq('activo', true)),
    ])
      .then(([productos, tamanos]) => setCatalogo({ productos, tamanos }))
      .catch(() => setCatalogo({ productos: [], tamanos: [] }))
  }, [ve.entreLocales])

  const skus = useMemo(() => armarSkus(catalogo.productos, catalogo.tamanos), [catalogo])

  return (
    <div className="pb-10">
      <Portada titulo="Traslados" subtitulo="Entre locales y la ruta. Un traslado no es venta: no se cobra." />
      {opciones.length > 1 && (
        <div className="mt-5">
          <Segmento etiqueta="Traslados" valor={pestana} onCambio={setPestana} opciones={opciones} />
        </div>
      )}
      <div className="mt-4">
        {pestana === 'locales' && ve.entreLocales && <EntreLocales sedes={sedes} miSede={perfil?.sedeId ?? null} esAdmin={esAdmin} skus={skus} />}
        {pestana === 'ruta' && ve.ruta && <Ruta sedes={sedes} esAdmin={esAdmin} />}
      </div>
    </div>
  )
}
