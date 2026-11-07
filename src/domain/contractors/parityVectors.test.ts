// Umumiy parity vektorlari — TS tomoni. SQL tomoni shu vektorlarni bazadagi funksiyalar bilan tekshiradi.
import { describe, expect, it } from 'vitest'
import { cmp, type Dec } from '../decimal'
import { advanceExceeded } from './advanceExceeded'
import { contractorBalance } from './balance'
import { overPlan, planProgress } from './overPlan'
import {
  ADVANCE_VECTORS,
  BALANCE_VECTORS,
  OVER_PLAN_VECTORS,
  PROGRESS_VECTORS,
  SELF_ACCEPT_VECTORS,
  WORK_AMOUNT_VECTORS,
} from './parityVectors'
import { selfAcceptedAndPaid } from './selfAcceptedAndPaid'
import { workAmount } from './workAmount'

const eq = (a: Dec, b: Dec) => cmp(a, b) === 0

describe('ustalar parity vektorlari (TS)', () => {
  it.each(WORK_AMOUNT_VECTORS)('workAmount: $name', (v) => {
    if (v.amount === 'overflow') {
      expect(() => workAmount(v.qty, v.rate)).toThrow(/sig'maydi/)
    } else {
      expect(workAmount(v.qty, v.rate)).toBe(v.amount)
    }
  })

  it.each(BALANCE_VECTORS)('contractorBalance: $name', (v) => {
    expect(contractorBalance({ accepted: v.accepted, paid: v.paid })).toEqual(v.expect)
  })

  it.each(ADVANCE_VECTORS)('advanceExceeded: $name', (v) => {
    const r = advanceExceeded(v.paid, v.accepted, v.limit)
    if (v.over === null) expect(r).toBeNull()
    else expect(r).toEqual({ paid: v.paid, accepted: v.accepted, over: v.over })
  })

  it.each(OVER_PLAN_VECTORS)('overPlan: $name', (v) => {
    const r = overPlan(v.planned, v.accepted, v.threshold)
    if (v.expect === null) {
      expect(r).toBeNull()
      return
    }
    expect(r).not.toBeNull()
    expect(eq(r!.overPct, v.expect.overPct), `${r!.overPct} vs ${v.expect.overPct}`).toBe(true)
    expect(r!.exceeded).toBe(v.expect.exceeded)
    expect(r!.severity).toBe(v.expect.severity)
  })

  it.each(PROGRESS_VECTORS)('planProgress($planned, $accepted)', (v) => {
    expect(planProgress(v.planned, v.accepted)).toBe(v.pct)
  })

  it.each(SELF_ACCEPT_VECTORS)('selfAcceptedAndPaid: $name', (v) => {
    expect(selfAcceptedAndPaid(v.acceptance, v.payments, v.windowDays)).toBe(v.flagged)
  })
})
