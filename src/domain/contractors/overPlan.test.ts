import { describe, expect, it } from 'vitest'
import { overPlan, overPlanPct, planProgress } from './overPlan'

describe('overPlanPct', () => {
  it('formula va yaxlitlash', () => {
    expect(overPlanPct('100', '108')).toBe('8')
    expect(overPlanPct('100', '92')).toBe('-8')
    expect(overPlanPct('3', '4')).toBe('33.33')
    expect(overPlanPct('200', '200.01')).toBe('0.01') // 0.005 → 0.01
    expect(overPlanPct('200', '199.99')).toBe('-0.01') // -0.005 → -0.01 (half away from zero)
    expect(overPlanPct('300', '300.01')).toBe('0') // 0.00333
  })

  it('reja ≤ 0 yoki manfiy qabul — xato', () => {
    expect(() => overPlanPct('0', '1')).toThrow(/musbat/)
    expect(() => overPlanPct('-1', '1')).toThrow(/musbat/)
    expect(() => overPlanPct('1', '-1')).toThrow(/manfiy/)
  })
})

describe('overPlan — qoida 2 (ish_rejadan_ortiq)', () => {
  it("reja yo'q (null) — qoida qo'llanmaydi", () => {
    expect(overPlan(null, '1000', '8')).toBeNull()
  })

  it('aynan chegarada — ortiq emas', () => {
    expect(overPlan('100', '108', '8')).toEqual({ planned: '100', accepted: '108', overPct: '8', exceeded: false, severity: null })
  })

  it('chegaradan oshdi — ogohlantirish', () => {
    expect(overPlan('100', '108.01', '8')).toMatchObject({ overPct: '8.01', exceeded: true, severity: 'ogohlantirish' })
  })

  it('3× chegarada va undan ortiq — jiddiy', () => {
    expect(overPlan('100', '124', '8')?.severity).toBe('jiddiy')
    expect(overPlan('100', '123.99', '8')?.severity).toBe('ogohlantirish')
    expect(overPlan('100', '500', '8')?.severity).toBe('jiddiy')
  })

  it('chegara 0: har qanday ortiq ogohlantirish, hech qachon jiddiy emas', () => {
    expect(overPlan('100', '100', '0')?.exceeded).toBe(false)
    expect(overPlan('100', '100.01', '0')).toMatchObject({ exceeded: true, severity: 'ogohlantirish' })
    expect(overPlan('1', '1000000', '0')).toMatchObject({ exceeded: true, severity: 'ogohlantirish' })
  })

  it('yaxlitlangan foiz solishtiriladi', () => {
    // 0.0033 % → 0 — chegara 0 dan ortiq emas
    expect(overPlan('300', '300.01', '0')?.exceeded).toBe(false)
    // 0.005 → 0.01 = chegara 0.01 — ortiq emas
    expect(overPlan('200', '200.01', '0.01')?.exceeded).toBe(false)
  })

  it('rejadan kam yoki hali qabul yo`q — ortiq emas', () => {
    expect(overPlan('100', '0', '8')).toMatchObject({ overPct: '-100', exceeded: false, severity: null })
    expect(overPlan('100', '99', '0')?.exceeded).toBe(false)
  })

  it('juda katta va juda kichik qiymatlar', () => {
    expect(overPlan('0.000001', '99999999999999.999999', '8')).toMatchObject({ exceeded: true, severity: 'jiddiy' })
    expect(overPlan('99999999999999.999999', '99999999999999.999999', '0')?.exceeded).toBe(false)
  })

  it("noto'g'ri kirish — xato", () => {
    expect(() => overPlan('0', '1', '8')).toThrow(/musbat/)
    expect(() => overPlan('100', '-1', '8')).toThrow(/manfiy/)
    expect(() => overPlan('100', '1', '-1')).toThrow(/chegara manfiy/)
  })
})

describe('planProgress', () => {
  it('xom foiz (100 dan oshishi mumkin)', () => {
    expect(planProgress('100', '0')).toBe('0')
    expect(planProgress('100', '100')).toBe('100')
    expect(planProgress('100', '250')).toBe('250')
    expect(planProgress('3', '2')).toBe('66.67')
  })

  it("reja yo'q yoki ≤ 0 — null", () => {
    expect(planProgress(null, '5')).toBeNull()
    expect(planProgress('0', '5')).toBeNull()
    expect(planProgress('-5', '5')).toBeNull()
  })

  it('manfiy qabul — xato', () => {
    expect(() => planProgress('10', '-1')).toThrow(/manfiy/)
  })

  it('overPlanPct bilan mos: progress − 100 = over_pct (oddiy holatlarda)', () => {
    expect(planProgress('100', '108.01')).toBe('108.01')
    expect(overPlanPct('100', '108.01')).toBe('8.01')
  })
})
