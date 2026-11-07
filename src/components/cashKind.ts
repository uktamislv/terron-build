// Pul tarixi yozuvi turi nomi (veb "Podotchet" va Telegram "Pul tarixi" uchun umumiy).
import type { CashHistoryEntry } from '@/data/cashRepo'
import { t } from '@/i18n'

/** Berildi / qaytarildi / xarid; sarfda — xarajat yoki ustaga to'lov. */
export function cashKindLabel(h: CashHistoryEntry): string {
  if (h.kind === 'spent' && h.source === 'expense') return t.expenses.cashKind
  if (h.kind === 'spent' && h.source === 'contractor') return t.contractors.cashKind
  return t.cash.kinds[h.kind]
}
