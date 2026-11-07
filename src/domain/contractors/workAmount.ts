// Ustalar — qabul qilingan ish summasi (docs/contractors-design.md, 1-bo'lim, `work_acceptances.amount`).
// Bazadagi trigger bilan bir xil: `amount = round(qty * rate, 2)`; `unit = 'ish'` bo'lsa ham shu formula
// (qty = 1 → rate). PostgreSQL `numeric` ko'paytmasi aniq — `mul` + `round` (half away from zero) bit-bit mos.

import { intDigitsOf, isNegative, mul, round, type Dec } from '../decimal'

/** `amount numeric(18,2)` — butun qismda ko'pi bilan 16 raqam. */
export const AMOUNT_MAX_INT_DIGITS = 16

/**
 * round(qty × rate, 2) — so'm.
 * - `qty` — `numeric(20,6)`, `rate` — `numeric(18,2)` (bir birlik narxi);
 * - manfiy qiymat — xato (bazada `qty > 0`, `rate > 0`);
 * - nol — '0' (forma oldindan ko'rsatishi uchun; nol qabulni baza o'zi rad etadi);
 * - natija `numeric(18,2)` ga sig'masa — xato (SQL'da ham "numeric field overflow").
 */
export function workAmount(qty: Dec, rate: Dec): Dec {
  if (isNegative(qty)) throw new Error(`workAmount: miqdor manfiy: ${qty}`)
  if (isNegative(rate)) throw new Error(`workAmount: narx manfiy: ${rate}`)
  const amount = round(mul(qty, rate), 2)
  if (intDigitsOf(amount) > AMOUNT_MAX_INT_DIGITS) {
    throw new Error(`workAmount: summa numeric(18,2) ga sig'maydi: ${amount}`)
  }
  return amount
}
