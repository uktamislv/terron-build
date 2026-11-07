// Usta balansi belgisi — veb va Telegram ilovasi uchun umumiy: sariq — firma qarzi, yashil — teng, qizil — avans
// qilingan ishdan ortiq. Holat — domain `balanceState` (src/domain/contractors).
import { Badge } from '@/components/ui'
import { balanceState } from '@/domain/contractors'
import type { Dec } from '@/domain/decimal'
import { t } from '@/i18n'
import { formatSum } from '@/lib/format'
import { absDec, BALANCE_TONE } from './contractorBalance'

/** "Qarzmiz · 1 200 000 so'm" / "Teng" / "Avans ortiq · 300 000 so'm". */
export function ContractorBalancePill({ balance, testId }: { balance: Dec; testId?: string }) {
  const state = balanceState(balance)
  const label = t.contractors.balanceStates[state]
  return (
    <span data-testid={testId} data-state={state} className="inline-flex">
      <Badge tone={BALANCE_TONE[state]}>{state === 'teng' ? label : `${label} · ${formatSum(absDec(balance))}`}</Badge>
    </span>
  )
}
