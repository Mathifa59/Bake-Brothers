import { describe, expect, it } from 'vitest'
import { tamanoLegible, usoContraLimite } from '../src/index.js'

const GB = 1024 ** 3

describe('uso del almacenamiento', () => {
  it('avisa desde el 70 % y marca lleno desde el 100 %', () => {
    expect(usoContraLimite(0.69 * GB, GB).nivel).toBe('normal')
    expect(usoContraLimite(0.7 * GB, GB).nivel).toBe('aviso')
    expect(usoContraLimite(GB, GB).nivel).toBe('lleno')
    expect(usoContraLimite(1.2 * GB, GB).fraccion).toBeCloseTo(1.2)
  })
  it('valores raros no rompen', () => {
    expect(usoContraLimite(NaN, GB)).toMatchObject({ bytes: 0, nivel: 'normal' })
    expect(usoContraLimite(10, 0).fraccion).toBe(0)
  })
  it('tamaño legible', () => {
    expect(tamanoLegible(500)).toBe('500 B')
    expect(tamanoLegible(512 * 1024)).toBe('512 KB')
    expect(tamanoLegible(3.4 * 1024 * 1024)).toBe('3.4 MB')
    expect(tamanoLegible(1.5 * GB)).toBe('1.50 GB')
  })
})
