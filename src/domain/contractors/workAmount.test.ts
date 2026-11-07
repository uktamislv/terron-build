import { describe, expect, it } from 'vitest'
import { workAmount } from './workAmount'

describe('workAmount — round(qty × rate, 2)', () => {
  it('oddiy holatlar', () => {
    expect(workAmount('10', '50000')).toBe('500000')
    expect(workAmount('2.75', '120000')).toBe('330000')
    expect(workAmount('1', '0.01')).toBe('0.01')
  })

  it("'ish' birligi: qty = 1 → rate", () => {
    expect(workAmount('1', '15000000')).toBe('15000000')
  })

  it('nol → 0 (manfiy emas)', () => {
    expect(workAmount('0', '50000')).toBe('0')
    expect(workAmount('5', '0')).toBe('0')
  })

  it('yaxlitlash: half away from zero, float xatosiz', () => {
    expect(workAmount('0.005', '1')).toBe('0.01')
    expect(workAmount('0.004999', '1')).toBe('0')
    expect(workAmount('1.005', '1')).toBe('1.01') // float'da 1.00 bo'lardi
    expect(workAmount('0.1', '0.3')).toBe('0.03')
    expect(workAmount('0.000001', '0.01')).toBe('0')
  })

  it('juda katta son — numeric(18,2) chegarasi', () => {
    expect(workAmount('9999999999999999.99', '1')).toBe('9999999999999999.99')
    expect(() => workAmount('9999999999999999.995', '1')).toThrow(/sig'maydi/)
    expect(() => workAmount('100000000000000', '100')).toThrow(/sig'maydi/)
  })

  it('manfiy — xato', () => {
    expect(() => workAmount('-1', '100')).toThrow(/miqdor manfiy/)
    expect(() => workAmount('1', '-100')).toThrow(/narx manfiy/)
  })

  it("noto'g'ri satr — xato", () => {
    expect(() => workAmount('abc', '1')).toThrow()
  })
})
