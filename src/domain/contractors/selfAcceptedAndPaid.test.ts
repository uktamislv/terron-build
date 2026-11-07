import { describe, expect, it } from 'vitest'
import { findSelfPayment, selfAcceptedAndPaid, SELF_ACCEPT_WINDOW_DAYS, type PaymentRef } from './selfAcceptedAndPaid'

const acc = { contractorId: 'u1', acceptedBy: 'ali', acceptedAt: '2026-11-01T10:00:00+05:00' }
const pay = (over: Partial<PaymentRef> = {}): PaymentRef => ({ contractorId: 'u1', payerId: 'ali', paidAt: acc.acceptedAt, ...over })

describe('selfAcceptedAndPaid — qoida 4 (usta_ozi_qabul)', () => {
  it('standart oyna — 30 kun', () => {
    expect(SELF_ACCEPT_WINDOW_DAYS).toBe(30)
  })

  it("bo'sh to'lovlar ro'yxati — yo'q", () => {
    expect(selfAcceptedAndPaid(acc, [])).toBe(false)
  })

  it('shu odam, shu usta, bir vaqtda — bor', () => {
    expect(selfAcceptedAndPaid(acc, [pay()])).toBe(true)
  })

  it('ikki yo`nalish: oldin va keyin — chegaralar kiradi', () => {
    expect(selfAcceptedAndPaid(acc, [pay({ paidAt: '2026-10-02T10:00:00+05:00' })])).toBe(true)
    expect(selfAcceptedAndPaid(acc, [pay({ paidAt: '2026-12-01T10:00:00+05:00' })])).toBe(true)
    expect(selfAcceptedAndPaid(acc, [pay({ paidAt: '2026-10-02T09:59:59.999+05:00' })])).toBe(false)
    expect(selfAcceptedAndPaid(acc, [pay({ paidAt: '2026-12-01T10:00:00.001+05:00' })])).toBe(false)
  })

  it('boshqa odam yoki boshqa usta — yo`q', () => {
    expect(selfAcceptedAndPaid(acc, [pay({ payerId: 'vali' }), pay({ contractorId: 'u2' })])).toBe(false)
  })

  it("noma'lum odam (null yoki '') hech kimga mos emas", () => {
    expect(selfAcceptedAndPaid({ ...acc, acceptedBy: null }, [pay({ payerId: null })])).toBe(false)
    expect(selfAcceptedAndPaid({ ...acc, acceptedBy: '' }, [pay({ payerId: '' })])).toBe(false)
  })

  it('oyna parametri: 0 — faqat aynan bir vaqt; boshqa oyna', () => {
    expect(selfAcceptedAndPaid(acc, [pay({ paidAt: '2026-11-01T05:00:00Z' })], 0)).toBe(true)
    expect(selfAcceptedAndPaid(acc, [pay({ paidAt: '2026-11-01T05:00:01Z' })], 0)).toBe(false)
    expect(selfAcceptedAndPaid(acc, [pay({ paidAt: '2026-10-25T10:00:00+05:00' })], 7)).toBe(true)
    expect(selfAcceptedAndPaid(acc, [pay({ paidAt: '2026-10-24T10:00:00+05:00' })], 6)).toBe(false)
  })

  it("noto'g'ri oyna yoki vaqt — xato", () => {
    expect(() => selfAcceptedAndPaid(acc, [], -1)).toThrow(/oyna/)
    expect(() => selfAcceptedAndPaid(acc, [], Number.NaN)).toThrow(/oyna/)
    expect(() => selfAcceptedAndPaid(acc, [], Infinity)).toThrow(/oyna/)
    expect(() => selfAcceptedAndPaid({ ...acc, acceptedAt: 'kecha' }, [])).toThrow(/acceptedAt/)
    expect(() => selfAcceptedAndPaid(acc, [pay({ paidAt: '' })])).toThrow(/paidAt/)
  })
})

describe('findSelfPayment', () => {
  it("birinchi mos to'lovni qaytaradi (qo'shimcha maydonlar saqlanadi)", () => {
    const list = [
      { ...pay({ payerId: 'vali' }), id: 'p1' },
      { ...pay({ paidAt: '2026-10-20T10:00:00+05:00' }), id: 'p2' },
      { ...pay(), id: 'p3' },
    ]
    expect(findSelfPayment(acc, list)?.id).toBe('p2')
  })

  it("mos yo'q — null", () => {
    expect(findSelfPayment(acc, [{ ...pay({ contractorId: 'u2' }), id: 'x' }])).toBeNull()
  })
})
