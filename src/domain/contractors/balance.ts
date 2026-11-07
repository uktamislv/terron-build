// Ustalar — balans (docs/contractors-design.md, 1-bo'lim, `public.contractor_balances`).
//   balance = accepted_total − paid_total
//   > 0 — firma ustaga qarz ('qarz'); = 0 — 'teng'; < 0 — avans qilingan ishdan ortiq ('avans_ortiq').
// Summalar `numeric(18,2)`, aniq qo'shish/ayirish (yaxlitlash yo'q). O'chirilgan (`deleted_at`) qabul
// va to'lovlarni chaqiruvchi o'zi chiqarib tashlaydi (view kabi).

import { add, cmp, isNegative, sub, type Dec } from '../decimal'

export type ContractorBalanceState = 'qarz' | 'teng' | 'avans_ortiq'

export interface ContractorBalanceInput {
  /** Qabul qilingan ishlar summalari (`work_acceptances.amount`). */
  accepted: readonly Dec[]
  /** Berilgan pullar (`contractor_payments.amount`). */
  paid: readonly Dec[]
}

export interface ContractorBalance {
  accepted: Dec
  paid: Dec
  balance: Dec
  state: ContractorBalanceState
}

function sum(values: readonly Dec[], name: string): Dec {
  let total: Dec = '0'
  for (const v of values) {
    // Bazada `amount > 0` — manfiy qiymat ma'lumot xatosi, jimgina hisoblanmaydi
    if (isNegative(v)) throw new Error(`contractorBalance: ${name} summasi manfiy: ${v}`)
    total = add(total, v)
  }
  return total
}

/** Balans holati — balance ishorasi bo'yicha. */
export function balanceState(balance: Dec): ContractorBalanceState {
  const s = cmp(balance, '0')
  return s > 0 ? 'qarz' : s === 0 ? 'teng' : 'avans_ortiq'
}

/** Bo'sh ro'yxat — 0 (`coalesce(sum(...), 0)`). Manfiy summa — xato. */
export function contractorBalance(p: ContractorBalanceInput): ContractorBalance {
  const accepted = sum(p.accepted, 'qabul')
  const paid = sum(p.paid, "to'lov")
  const balance = sub(accepted, paid)
  return { accepted, paid, balance, state: balanceState(balance) }
}
