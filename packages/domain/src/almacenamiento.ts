/** Uso del espacio de Supabase (archivos y base) frente al límite del plan. Lógica pura. */

/** Desde este porcentaje del límite se avisa en Ajustes. */
export const UMBRAL_AVISO_ALMACENAMIENTO = 0.7

export type NivelUso = 'normal' | 'aviso' | 'lleno'

export interface UsoContraLimite {
  bytes: number
  limiteBytes: number
  /** 0–1 (puede pasar de 1 si se excedió). */
  fraccion: number
  nivel: NivelUso
}

export function usoContraLimite(bytes: number, limiteBytes: number): UsoContraLimite {
  const b = Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  const fraccion = limiteBytes > 0 ? b / limiteBytes : 0
  const nivel: NivelUso = fraccion >= 1 ? 'lleno' : fraccion >= UMBRAL_AVISO_ALMACENAMIENTO ? 'aviso' : 'normal'
  return { bytes: b, limiteBytes, fraccion, nivel }
}

/** «512 KB», «3.4 MB», «1.02 GB». */
export function tamanoLegible(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.round(kb)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}
