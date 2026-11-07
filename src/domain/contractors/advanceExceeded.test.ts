import { describe, expect, it } from 'vitest'
import { advanceExceeded } from './advanceExceeded'

describe('advanceExceeded — qoida 1 (usta_avans_ortiq)', () => {
  it('chegara 0: avans qilingan ishdan bir tiyin ortiq bo`lsa — ogohlantirish', () => {
    expect(advanceExceeded('100.01', '100', '0')).toEqual({ paid: '100.01', accepted: '100', over: '0.01' })
  })

  it('aynan teng — yo`q', () => {
    expect(advanceExceeded('100', '100', '0')).toBeNull()
    expect(advanceExceeded('0', '0', '0')).toBeNull()
  })

  it('aynan chegarada — yo`q; chegaradan oshsa — bor', () => {
    expect(advanceExceeded('1500000', '1000000', '500000')).toBeNull()
    expect(advanceExceeded('1500000.01', '1000000', '500000')?.over).toBe('500000.01')
  })

  it('qarz holatida (to`lov < qabul) — yo`q', () => {
    expect(advanceExceeded('0', '5000000', '0')).toBeNull()
  })

  it('qabul yo`q, faqat avans', () => {
    expect(advanceExceeded('2000000', '0', '1000000')).toEqual({ paid: '2000000', accepted: '0', over: '2000000' })
  })

  it('juda katta summalar — aniq', () => {
    expect(advanceExceeded('9999999999999999.99', '0.01', '0')?.over).toBe('9999999999999999.98')
  })

  it('manfiy qiymat — xato', () => {
    expect(() => advanceExceeded('1', '0', '-1')).toThrow(/chegara manfiy/)
    expect(() => advanceExceeded('-1', '0', '0')).toThrow(/to'langan jami manfiy/)
    expect(() => advanceExceeded('1', '-1', '0')).toThrow(/qabul jami manfiy/)
  })
})
