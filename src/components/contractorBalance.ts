// Usta balansi — ko'rinish yordamchilari (veb va Telegram ilovasi): rang va bir qator matn.
// Holat — domain `balanceState` (src/domain/contractors): > 0 — firma qarzi, 0 — teng, < 0 — avans ortiq.
import type { BadgeTone } from '@/components/ui'
import { balanceState, type ContractorBalanceState } from '@/domain/contractors'
import { isNegative, sub, type Dec } from '@/domain/decimal'
import { t } from '@/i18n'
import { formatSum } from '@/lib/format'

/** Sariq (#8A5300) — qarzmiz, yashil (#1B6E35) — teng, qizil (#B3261E) — avans ortiq. */
export const BALANCE_TONE: Record<ContractorBalanceState, BadgeTone> = { qarz: 'warn', teng: 'ok', avans_ortiq: 'danger' }

export function absDec(v: Dec): Dec {
  return isNegative(v) ? sub('0', v) : v
}

/** Bir qator matn: "Firma qarzi: …" / "Hisob teng" / "Avans ortiq: …". */
export function balanceSentence(balance: Dec): string {
  const state = balanceState(balance)
  const tb = t.contractors.balanceText
  if (state === 'teng') return tb.teng
  return tb[state](formatSum(absDec(balance)))
}
