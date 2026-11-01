import { describe, expect, it } from 'vitest'
import { receiptTotalMismatch } from './receiptTotal'

describe('receiptTotalMismatch', () => {
  it('teng → false', () => {
    expect(receiptTotalMismatch('1250000', '1250000.00', 1)).toBe(false)
  })
  it('aynan 1 so\'m farq (ikki tomonga) → false', () => {
    expect(receiptTotalMismatch('1250001', '1250000', 1)).toBe(false)
    expect(receiptTotalMismatch('1249999', '1250000', 1)).toBe(false)
  })
  it('1.01 so\'m farq → true', () => {
    expect(receiptTotalMismatch('1250001.01', '1250000', 1)).toBe(true)
    expect(receiptTotalMismatch('1249998.99', '1250000', 1)).toBe(true)
  })
  it('chek summasi noma\'lum → false', () => {
    expect(receiptTotalMismatch(null, '5', 1)).toBe(false)
  })
  it('nol summalar', () => {
    expect(receiptTotalMismatch('0', '0', 1)).toBe(false)
    expect(receiptTotalMismatch('0', '2', 1)).toBe(true)
  })
  it('juda katta summa float xatosiz', () => {
    expect(receiptTotalMismatch('9999999999999999.99', '9999999999999998.99', 1)).toBe(false)
    expect(receiptTotalMismatch('9999999999999999.99', '9999999999999998.98', 1)).toBe(true)
  })
  it('ko‘p qatorli chek (items > 1) → false; 0 yoki 1 qator — taqqoslanadi', () => {
    expect(receiptTotalMismatch('900000', '1250000', 2)).toBe(false)
    expect(receiptTotalMismatch('900000', '1250000', 1)).toBe(true)
    expect(receiptTotalMismatch('900000', '1250000', 0)).toBe(true)
  })
})
