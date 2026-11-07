import { describe, expect, it } from 'vitest'
import { balanceState, contractorBalance } from './balance'

describe('contractorBalance', () => {
  it("bo'sh ro'yxatlar — teng", () => {
    expect(contractorBalance({ accepted: [], paid: [] })).toEqual({ accepted: '0', paid: '0', balance: '0', state: 'teng' })
  })

  it('qarz: qabul > to`lov', () => {
    const r = contractorBalance({ accepted: ['3000000', '1500000.5'], paid: ['2000000'] })
    expect(r).toEqual({ accepted: '4500000.5', paid: '2000000', balance: '2500000.5', state: 'qarz' })
  })

  it('avans ortiq: to`lov > qabul', () => {
    const r = contractorBalance({ accepted: ['100'], paid: ['100', '0.01'] })
    expect(r.balance).toBe('-0.01')
    expect(r.state).toBe('avans_ortiq')
  })

  it('teng — float xatosiz (0.1 + 0.2 = 0.3)', () => {
    expect(contractorBalance({ accepted: ['0.1', '0.2'], paid: ['0.3'] }).state).toBe('teng')
  })

  it('nol summalar hisobga olinadi, ta`sirsiz', () => {
    expect(contractorBalance({ accepted: ['0'], paid: ['0'] }).state).toBe('teng')
  })

  it('juda katta summalar — aniq', () => {
    const big = '9999999999999999.99'
    const r = contractorBalance({ accepted: [big, big], paid: ['0.01'] })
    expect(r.accepted).toBe('19999999999999999.98')
    expect(r.balance).toBe('19999999999999999.97')
  })

  it('manfiy summa — xato', () => {
    expect(() => contractorBalance({ accepted: ['-1'], paid: [] })).toThrow(/qabul summasi manfiy/)
    expect(() => contractorBalance({ accepted: [], paid: ['-0.01'] })).toThrow(/to'lov summasi manfiy/)
  })
})

describe('balanceState', () => {
  it('ishora bo`yicha', () => {
    expect(balanceState('0.01')).toBe('qarz')
    expect(balanceState('0')).toBe('teng')
    expect(balanceState('0.00')).toBe('teng')
    expect(balanceState('-0.01')).toBe('avans_ortiq')
  })
})
