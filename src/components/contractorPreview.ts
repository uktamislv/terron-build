// Ish qabuli formasi (veb va Telegram ilovasi) uchun oldindan ko'rish: hajm tekshiruvi, hisoblangan summa
// (domain `workAmount` — bazadagi trigger bilan bir xil) va reja qoldig'i. Server summani baribir o'zi hisoblaydi.
import type { ContractorAgreement } from '@/data/types'
import { workAmount } from '@/domain/contractors'
import { add, isNegative, sub, type Dec } from '@/domain/decimal'
import { validateQtyInput, type QtyError } from '@/domain/units'
import { t } from '@/i18n'
import { formatQtyUnit } from '@/lib/format'

export interface AcceptancePreview {
  qty: { ok: true; value: Dec } | { ok: false; reason: QtyError }
  /** round(qty × rate, 2); hajm noto'g'ri — '0'. */
  amount: Dec
  /** "Reja bo'yicha qoldi: 12 m³" yoki "Rejadan 3 m³ ortiq bo'ladi"; reja yo'q — null. */
  planText: string | null
  /** Shu qabul bilan rejadan oshadi. */
  over: boolean
}

export function acceptancePreview(
  agreement: Pick<ContractorAgreement, 'rate' | 'unit' | 'planned_qty'>,
  acceptedTotal: Dec,
  qtyInput: string,
): AcceptancePreview {
  const checked = validateQtyInput(qtyInput)
  const qty: AcceptancePreview['qty'] = checked.ok ? { ok: true, value: checked.value } : { ok: false, reason: checked.reason }
  let amount: Dec = '0'
  if (qty.ok) {
    try {
      amount = workAmount(qty.value, agreement.rate)
    } catch {
      amount = '0'
    }
  }
  if (!agreement.planned_qty) return { qty, amount, planText: null, over: false }
  const total = qty.ok ? add(acceptedTotal, qty.value) : acceptedTotal
  const remaining = sub(agreement.planned_qty, total)
  const over = isNegative(remaining)
  const tc = t.contractors
  const planText = over
    ? tc.planOver(formatQtyUnit(sub('0', remaining), agreement.unit))
    : tc.planRemaining(formatQtyUnit(remaining, agreement.unit))
  return { qty, amount, planText, over }
}
