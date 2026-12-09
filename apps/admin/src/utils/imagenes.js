/**
 * Prepara una foto para subirla al catálogo: la achica (lado largo máx. 1280 px), respeta la orientación de la cámara y la
 * guarda como WebP; si pesa más de `maxBytes` baja la calidad y, si hace falta, el tamaño, hasta que quepa. El resultado
 * siempre pesa menos que el límite del bucket de Supabase Storage (1 MB). Corre en el navegador (canvas).
 */
export const MAX_BYTES_FOTO = 900 * 1024 // margen bajo el 1 MB del bucket

const aBlob = (canvas, tipo, calidad) => new Promise((resolve) => canvas.toBlob(resolve, tipo, calidad))

export async function comprimirImagen(archivo, { maxLado = 1280, maxBytes = MAX_BYTES_FOTO } = {}) {
  if (!archivo?.type?.startsWith('image/')) throw new Error('El archivo no es una imagen.')
  const bitmap = await createImageBitmap(archivo, { imageOrientation: 'from-image' })
  try {
    let lado = maxLado
    let calidad = 0.82
    for (let intento = 0; intento < 12; intento++) {
      const escala = Math.min(1, lado / Math.max(bitmap.width, bitmap.height))
      const ancho = Math.max(1, Math.round(bitmap.width * escala))
      const alto = Math.max(1, Math.round(bitmap.height * escala))
      const canvas = document.createElement('canvas')
      canvas.width = ancho
      canvas.height = alto
      canvas.getContext('2d').drawImage(bitmap, 0, 0, ancho, alto)
      // Safari antiguo no sabe WebP y devuelve PNG: en ese caso se usa JPEG.
      let blob = await aBlob(canvas, 'image/webp', calidad)
      if (!blob || blob.type !== 'image/webp') blob = await aBlob(canvas, 'image/jpeg', calidad)
      if (blob && blob.size <= maxBytes) return { blob, ancho, alto, tipo: blob.type }
      if (calidad > 0.55) calidad -= 0.1
      else lado = Math.round(lado * 0.8)
    }
    throw new Error('No se pudo reducir la foto a menos de 1 MB. Prueba con otra.')
  } finally {
    bitmap.close?.()
  }
}

export const extensionDeTipo = (tipo) => (tipo === 'image/jpeg' ? 'jpg' : 'webp')

/** WhatsApp acepta fotos JPG o PNG de hasta 5 MB. */
export const MAX_BYTES_FOTO_WHATSAPP = 5 * 1024 * 1024

/**
 * Deja una foto lista para mandar por WhatsApp: si ya es JPG/PNG y pesa menos de 5 MB se manda tal cual; si no (HEIC,
 * WebP, una foto enorme de la cámara) se convierte a JPEG, lado largo máx. 2048 px, bajando la calidad hasta que quepa.
 * Devuelve un File con su nombre (extensión .jpg si se convirtió).
 */
export async function prepararFotoParaWhatsApp(archivo) {
  if ((archivo.type === 'image/jpeg' || archivo.type === 'image/png') && archivo.size <= MAX_BYTES_FOTO_WHATSAPP) return archivo
  let bitmap
  try {
    bitmap = await createImageBitmap(archivo, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('Este formato de foto no se puede enviar desde aquí. Usa una foto JPG o PNG.')
  }
  try {
    let lado = 2048
    let calidad = 0.85
    for (let intento = 0; intento < 10; intento++) {
      const escala = Math.min(1, lado / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * escala))
      canvas.height = Math.max(1, Math.round(bitmap.height * escala))
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await aBlob(canvas, 'image/jpeg', calidad)
      if (blob && blob.size <= MAX_BYTES_FOTO_WHATSAPP - 64 * 1024) {
        const base = (archivo.name || 'foto').replace(/\.[^.]+$/, '')
        return new File([blob], `${base}.jpg`, { type: 'image/jpeg' })
      }
      if (calidad > 0.6) calidad -= 0.1
      else lado = Math.round(lado * 0.8)
    }
    throw new Error('No se pudo reducir la foto a menos de 5 MB. Prueba con otra.')
  } finally {
    bitmap.close?.()
  }
}
