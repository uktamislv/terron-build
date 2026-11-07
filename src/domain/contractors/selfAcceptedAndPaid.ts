// Ustalar — nazorat qoidasi 4: `usta_ozi_qabul` (belgi — ogohlantirish emas) (docs/contractors-design.md, 4-bo'lim).
// Ishni qabul qilgan odam o'sha ustaga ±30 kun ichida o'zi pul bergan bo'lsa. Ikki yo'nalish
// (qabul → oldingi/keyingi to'lov, to'lov → qabul) — bitta shart: shu usta, shu odam va
//   |paid_at − accepted_at| ≤ window_days   (chegaralar kiradi; SQL `p.paid_at between a.accepted_at -
//   interval 'N days' and a.accepted_at + interval 'N days'`; 1 kun = 24 soat — Toshkentda DST yo'q).
// Vaqtlar — biznes vaqti (`accepted_at`, `paid_at`), `created_at` emas. O'chirilgan yozuvlarni va
// obyekt filtrini (usta + obyekt + odam kaliti) chaqiruvchi o'zi qo'llaydi.

export const SELF_ACCEPT_WINDOW_DAYS = 30

const DAY_MS = 24 * 60 * 60 * 1000

export interface AcceptanceRef {
  contractorId: string
  /** `accepted_by` — null yoki '' hech kimga mos kelmaydi. */
  acceptedBy: string | null
  /** `accepted_at` (ISO 8601). */
  acceptedAt: string
}

export interface PaymentRef {
  contractorId: string
  /** `payer_id` — null hech kimga mos kelmaydi. */
  payerId: string | null
  /** `paid_at` (ISO 8601). */
  paidAt: string
}

function parseTime(iso: string, name: string): number {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) throw new Error(`selfAcceptedAndPaid: noto'g'ri vaqt ${name}: ${JSON.stringify(iso)}`)
  return t
}

/**
 * Qabulga mos (shu usta, shu odam, ±windowDays) birinchi to'lov (`payments` tartibida) yoki null.
 * windowDays — manfiy bo'lmagan chekli son (0 — faqat aynan bir vaqt); aks holda xato.
 * Noto'g'ri vaqt (qabulda yoki istalgan to'lovda) — xato.
 */
export function findSelfPayment<P extends PaymentRef>(
  acceptance: AcceptanceRef,
  payments: readonly P[],
  windowDays: number = SELF_ACCEPT_WINDOW_DAYS,
): P | null {
  if (!Number.isFinite(windowDays) || windowDays < 0) {
    throw new Error(`selfAcceptedAndPaid: noto'g'ri oyna: ${windowDays}`)
  }
  const acceptedAt = parseTime(acceptance.acceptedAt, 'acceptedAt')
  const by = acceptance.acceptedBy
  const windowMs = windowDays * DAY_MS
  for (const p of payments) {
    const paidAt = parseTime(p.paidAt, 'paidAt')
    if (by === null || by === '' || p.payerId !== by || p.contractorId !== acceptance.contractorId) continue
    if (Math.abs(paidAt - acceptedAt) <= windowMs) return p
  }
  return null
}

/** Belgi qo'yiladimi — `findSelfPayment(...) !== null`. */
export function selfAcceptedAndPaid(
  acceptance: AcceptanceRef,
  payments: readonly PaymentRef[],
  windowDays: number = SELF_ACCEPT_WINDOW_DAYS,
): boolean {
  return findSelfPayment(acceptance, payments, windowDays) !== null
}
