// Ustalar — nazorat qoidasi 1: `usta_avans_ortiq` (ogohlantirish) (docs/contractors-design.md, 4-bo'lim).
// Usta + obyekt bo'yicha: `paid_total − accepted_total > companies.contractor_advance_limit`
// (aynan chegaraga teng — ogohlantirish yo'q). Summalar `numeric(18,2)`, aniq ayirish.
// Qayta baholash: natija null bo'lsa ochiq ogohlantirish avtomatik yopiladi (bazadagi kabi).

import { cmp, isNegative, sub, type Dec } from '../decimal'

export interface AdvanceExceeded {
  paid: Dec
  accepted: Dec
  /** paid − accepted (> limit). */
  over: Dec
}

/**
 * `paid − accepted > limit` → `{ paid, accepted, over }` (alert details), aks holda null.
 * `limit` — firma sozlamasi (`numeric(18,2) default 0`, ≥ 0). Manfiy chegara yoki manfiy jami — xato.
 */
export function advanceExceeded(paidTotal: Dec, acceptedTotal: Dec, limit: Dec): AdvanceExceeded | null {
  if (isNegative(limit)) throw new Error(`advanceExceeded: chegara manfiy: ${limit}`)
  if (isNegative(paidTotal)) throw new Error(`advanceExceeded: to'langan jami manfiy: ${paidTotal}`)
  if (isNegative(acceptedTotal)) throw new Error(`advanceExceeded: qabul jami manfiy: ${acceptedTotal}`)
  const over = sub(paidTotal, acceptedTotal)
  if (cmp(over, limit) <= 0) return null
  return { paid: paidTotal, accepted: acceptedTotal, over }
}
