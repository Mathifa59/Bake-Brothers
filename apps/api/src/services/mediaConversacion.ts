import type pg from 'pg'
import { veTodosLosLocalesEn, type OperadorAutenticado } from '../auth/verificarJwtOperador.js'
import { conversacionPorId } from '../repositories/conversacionesRepo.js'
import { SupabaseAdminNoConfigurado } from '../auth/supabaseAdmin.js'
import { SEGUNDOS_URL_FIRMADA, urlFirmadaWhatsApp } from '../storage/whatsappMedia.js'

export type ResultadoMediaConversacion =
  | { ok: true; url: string; tipo: string; mimeType: string | null; nombreArchivo: string | null; tamanoBytes: number | null; venceEnSegundos: number }
  | { ok: false; error: string; detalle?: string }

/**
 * URL firmada (5 min) de un archivo que mandó el cliente. Mismas reglas de acceso que responder la conversación: un
 * administrador o Venta digital ven todas; el resto, las de su local y las que aún no tienen local. El archivo tiene que
 * pertenecer a esa conversación (nunca se firma un archivo por su id suelto).
 */
export async function urlDeMediaDeConversacion(
  client: pg.PoolClient,
  tenantId: string,
  operador: OperadorAutenticado,
  conversacionId: string,
  mediaId: string,
  descargar: boolean
): Promise<ResultadoMediaConversacion> {
  const conversacion = await conversacionPorId(client, tenantId, conversacionId)
  if (!conversacion) return { ok: false, error: 'CONVERSACION_NO_ENCONTRADA' }
  if (!veTodosLosLocalesEn(operador, 'conversaciones') && conversacion.sedeId !== null && conversacion.sedeId !== operador.sedeId) {
    return { ok: false, error: 'SIN_ACCESO_A_LA_CONVERSACION' }
  }

  const { rows } = await client.query(
    `select tipo, mime_type, nombre_archivo, tamano_bytes, ruta_storage, estado
       from mensajes_media where id = $1 and conversacion_id = $2 and tenant_id = $3`,
    [mediaId, conversacionId, tenantId]
  )
  const fila = rows[0]
  if (!fila) return { ok: false, error: 'ARCHIVO_NO_ENCONTRADO' }
  if (fila.estado === 'vencido') {
    return { ok: false, error: 'ARCHIVO_VENCIDO', detalle: 'Este archivo se borró por antigüedad (se guardan 60 días). Si lo necesitas, pídeselo al cliente de nuevo.' }
  }
  if (fila.estado === 'muy_grande') {
    return { ok: false, error: 'ARCHIVO_NO_GUARDADO', detalle: 'El archivo pasa el límite de 25 MB y no se guardó. Pídeselo al cliente por otro medio.' }
  }
  if (fila.estado !== 'guardado' || !fila.ruta_storage) {
    return { ok: false, error: 'ARCHIVO_NO_GUARDADO', detalle: 'No se pudo guardar este archivo cuando llegó. Pídele al cliente que lo reenvíe.' }
  }

  try {
    const nombre = fila.nombre_archivo ?? fila.ruta_storage.split('/').pop()
    const url = await urlFirmadaWhatsApp(fila.ruta_storage, { descargarComo: descargar ? nombre : undefined })
    return {
      ok: true,
      url,
      tipo: fila.tipo,
      mimeType: fila.mime_type,
      nombreArchivo: fila.nombre_archivo,
      tamanoBytes: fila.tamano_bytes === null ? null : Number(fila.tamano_bytes),
      venceEnSegundos: SEGUNDOS_URL_FIRMADA,
    }
  } catch (err) {
    if (err instanceof SupabaseAdminNoConfigurado) return { ok: false, error: 'STORAGE_NO_CONFIGURADO' }
    return { ok: false, error: 'STORAGE_NO_DISPONIBLE', detalle: err instanceof Error ? err.message : String(err) }
  }
}
