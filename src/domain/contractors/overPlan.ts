// Ustalar — nazorat qoidasi 2: `ish_rejadan_ortiq` (docs/contractors-design.md, 4-bo'lim).
// Kelishuvda `planned_qty` bo'lsa, bazadagi bilan bir xil:
//   over_pct = round((accepted - planned) * 100 / planned, 2)
//   exceeded ⇔ over_pct > threshold_pct   (aynan teng — ortiq emas; YAXLITLANGAN qiymat solishtiriladi)
//   severity: threshold > 0 va over_pct >= 3 × threshold → 'jiddiy', aks holda 'ogohlantirish'
// `threshold_pct` — firma `receipt_mismatch_pct` (mavjud farq chegarasi). Miqdorlar `numeric(20,6)`;
// PostgreSQL bo'linmasi `pgNumericDiv` bilan takrorlanadi (receiptMismatch.ts dagi kabi).
// `planProgress` — progress bar uchun xom foiz (cheklash — ko'rsatishda alohida).

import { cmp, isNegative, isZero, mul, pgNumericDiv, round, sub, type Dec } from '../decimal'

export type OverPlanSeverity = 'ogohlantirish' | 'jiddiy'

export interface OverPlanResult {
  planned: Dec
  accepted: Dec
  /** round((accepted − planned) × 100 / planned, 2); rejadan kam bo'lsa manfiy. */
  overPct: Dec
  exceeded: boolean
  /** exceeded = false → null. */
  severity: OverPlanSeverity | null
}

/** `planned_qty` va qabul `qty` ustunlarining dscale'i — numeric(20,6). */
const QTY_DSCALE = 6

function checkQty(planned: Dec, accepted: Dec, fn: string): void {
  if (isNegative(planned) || isZero(planned)) throw new Error(`${fn}: reja hajmi musbat bo'lishi kerak: ${planned}`)
  if (isNegative(accepted)) throw new Error(`${fn}: qabul hajmi manfiy: ${accepted}`)
}

/** round((accepted − planned) × 100 / planned, 2) — PostgreSQL bilan bit-bit. planned ≤ 0 — xato. */
export function overPlanPct(plannedQty: Dec, acceptedQty: Dec): Dec {
  checkQty(plannedQty, acceptedQty, 'overPlanPct')
  return round(pgNumericDiv(mul(sub(acceptedQty, plannedQty), '100'), plannedQty, QTY_DSCALE, QTY_DSCALE), 2)
}

/**
 * Rejadan ortiq hajm qoidasi. `plannedQty` null (kelishuvda reja yo'q) → null (qoida qo'llanmaydi).
 * planned ≤ 0, manfiy qabul jami yoki manfiy chegara — xato (bazada `planned_qty > 0`, `qty > 0`).
 * Chegara 0: rejadan har qanday ortiq (yaxlitlangandan keyin ≥ 0.01 %) — ogohlantirish, hech qachon jiddiy emas.
 */
export function overPlan(plannedQty: Dec | null, acceptedQty: Dec, thresholdPct: Dec): OverPlanResult | null {
  if (plannedQty === null) return null
  if (isNegative(thresholdPct)) throw new Error(`overPlan: chegara manfiy: ${thresholdPct}`)
  const overPct = overPlanPct(plannedQty, acceptedQty)
  const base = { planned: plannedQty, accepted: acceptedQty, overPct }
  if (cmp(overPct, thresholdPct) <= 0) return { ...base, exceeded: false, severity: null }
  // chegara 0 bo'lsa har qanday ortiq "jiddiy" bo'lib qolmasin (receiptMismatch bilan bir xil)
  const severity: OverPlanSeverity =
    cmp(thresholdPct, '0') > 0 && cmp(overPct, mul(thresholdPct, '3')) >= 0 ? 'jiddiy' : 'ogohlantirish'
  return { ...base, exceeded: true, severity }
}

/**
 * Bajarilish foizi: round(accepted × 100 / planned, 2) — xom (100 dan oshishi mumkin; progress bar
 * kengligini ko'rsatishda alohida cheklang). planned null yoki ≤ 0 → null. Manfiy qabul — xato.
 */
export function planProgress(plannedQty: Dec | null, acceptedQty: Dec): Dec | null {
  if (plannedQty === null || isNegative(plannedQty) || isZero(plannedQty)) return null
  if (isNegative(acceptedQty)) throw new Error(`planProgress: qabul hajmi manfiy: ${acceptedQty}`)
  return round(pgNumericDiv(mul(acceptedQty, '100'), plannedQty, QTY_DSCALE, QTY_DSCALE), 2)
}
