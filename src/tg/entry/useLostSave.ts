// Javobi kelmay qolgan saqlash: so'rov vaqti (20 s) tugagach ham server yozuvni saqlagan bo'lishi mumkin.
// Tarmoq xatosidan keyin keyingi urinishdan OLDIN shu qoralama id'si bo'yicha yozuv qidiriladi: topilsa —
// "saqlandi" deb qabul qilinadi (forma tozalanadi, ikkinchi yozuv yaratilmaydi). Foydalanuvchi xatodan keyin
// maydonlarni o'zgartirgan bo'lsa ham — tuzatish "Yozuvlar" bo'limida.
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { errorCodeOf } from '@/data/errors'

/**
 * Tekshiruv natijasi: yozuv topildi — qator; topilmadi yoki tekshirib bo'lmadi — null (oddiy saqlash davom
 * etadi; o'sha id qayta yuborilsa baza baribir idempotent).
 * `stillPending` — tekshirib bo'lmadi (yana tarmoq xatosi): keyingi urinishda yana tekshiriladi.
 */
export async function findLostSave<T>(
  id: string,
  lookup: (id: string) => Promise<T>,
): Promise<{ row: T | null; stillPending: boolean }> {
  try {
    return { row: await lookup(id), stillPending: false }
  } catch (err) {
    return { row: null, stillPending: errorCodeOf(err) !== 'not_found' }
  }
}

export interface LostSave<T> {
  /** Saqlash xatosi: tarmoq (vaqt tugadi / javob yo'q) bo'lsa — shu id keyingi urinishdan oldin tekshiriladi. */
  noteError: (err: unknown, id: string) => void
  /** Keyingi urinishdan oldin: oldingi id bo'yicha saqlangan yozuv (bo'lsa). */
  check: () => Promise<T | null>
  /** Muvaffaqiyatli saqlangandan keyin. */
  clear: () => void
}

export function useLostSave<T>(lookup: (id: string) => Promise<T>): LostSave<T> {
  const pending = useRef<string | null>(null)
  const lookupRef = useRef(lookup)
  useEffect(() => {
    lookupRef.current = lookup
  }, [lookup])
  const noteError = useCallback((err: unknown, id: string) => {
    if (errorCodeOf(err) === 'network') pending.current = id
  }, [])
  const clear = useCallback(() => {
    pending.current = null
  }, [])
  const check = useCallback(async (): Promise<T | null> => {
    const id = pending.current
    if (!id) return null
    const r = await findLostSave(id, lookupRef.current)
    if (!r.stillPending) pending.current = null
    return r.row
  }, [])
  return useMemo(() => ({ noteError, check, clear }), [noteError, check, clear])
}
