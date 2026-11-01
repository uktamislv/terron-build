// Idempotent saqlash (qoralama id'si): 23505 kelganda mavjud qator o'qiladi. U yuborilgan yozuvdan
// farq qilsa (boshqa material, miqdor, obyekt…) — bu avvalgi, BOSHQA yozuv: "saqlandi" deb qaytarilmaydi,
// `draft_conflict` xatosi beriladi (UI yangi id bilan qayta saqlaydi).
import { cmp } from '@/domain/decimal'
import { RepoError } from './errors'

/** Ikki son (Dec satr) teng — "3" va "3.000000" bir xil; null faqat null bilan. */
export function decEq(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a == null || b == null) return (a ?? null) === (b ?? null)
  try {
    return cmp(a, b) === 0
  } catch {
    return false
  }
}

/** Mavjud qator yuborilgan yozuv emas — `draft_conflict`. */
export function ensureSameDraft<T>(existing: T, same: boolean): T {
  if (!same) throw new RepoError('draft_conflict')
  return existing
}

/** Bir xil vaqt (ISO satrlar, aniqlik farqi — "…05:00:00Z" va "…05:00:00.000+00:00"). Yuborilmagan — teng. */
export function sameInstant(existing: string | null | undefined, sent: string | null | undefined): boolean {
  if (!sent) return true
  if (!existing) return false
  const a = Date.parse(existing)
  const b = Date.parse(sent)
  // O'qib bo'lmaydigan format — bu maydon bo'yicha farq deb hisoblanmaydi (asosiy maydonlar baribir solishtiriladi)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return true
  return a === b
}

/** Ixtiyoriy matn / id: bo'sh va null — bir xil. */
export function sameOptional(existing: string | null | undefined, sent: string | null | undefined): boolean {
  return (existing || null) === (sent || null)
}
