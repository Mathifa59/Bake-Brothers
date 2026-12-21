import { describe, expect, it } from 'vitest'
import { compararHoras } from '../src/index.js'

describe('compararHoras', () => {
  it('ordena por la hora real aunque cada una esté escrita distinto, y lo que no tiene hora va al final', () => {
    const horas = ['3pm', '', '10:00 am', '15:30', '7:30 am', null, '12pm', '07:15']
    expect([...horas].sort(compararHoras)).toEqual(['07:15', '7:30 am', '10:00 am', '12pm', '3pm', '15:30', '', null])
  })
})
