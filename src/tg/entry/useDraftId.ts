// Qoralama id'si (idempotent saqlash): tarmoq xatosidan keyin AYNAN SHU yozuv qayta yuborilsa — o'sha id
// (baza 23505 → saqlangan qator qaytadi, ikki marta yozilmaydi). Muvaffaqiyatsiz urinishdan keyin
// foydalanuvchi asosiy maydonlarni (tur, obyekt, material, birlik, miqdor, summa) o'zgartirsa — bu boshqa
// yozuv: yangi id, aks holda baza eski (boshqa) qatorni "saqlandi" deb qaytarardi.
import { useCallback, useMemo, useRef, useState } from 'react'
import { uuid } from '@/lib/uuid'

export interface DraftIdState {
  id: string
  /** Oxirgi urinishdagi asosiy maydonlar izi; null — hali urinish bo'lmagan. */
  fingerprint: string | null
}

/** Sof qoida: oldingi urinish izi boshqacha bo'lsa — yangi id, aks holda o'sha id. */
export function nextDraftId(prev: DraftIdState, fingerprint: string, makeId: () => string = uuid): DraftIdState {
  if (prev.fingerprint !== null && prev.fingerprint !== fingerprint) return { id: makeId(), fingerprint }
  return { id: prev.id, fingerprint }
}

/** Asosiy maydonlardan iz (tartib muhim; bo'sh qiymat — ''). */
export function draftFingerprint(parts: readonly (string | null | undefined)[]): string {
  return JSON.stringify(parts.map((p) => p ?? ''))
}

/** Qoralama id'siga bog'langan "muzlatilgan" qiymat (masalan yozuv vaqti). */
export interface FrozenValue<T> {
  id: string
  key: string
  value: T
}

/**
 * Sof qoida: shu id va shu kalit (tanlangan sana) uchun avval muzlatilgan qiymat bo'lsa — o'sha, aks holda
 * yangi qiymat muzlatiladi. Id yangilansa yoki foydalanuvchi sanani o'zgartirsa — qayta hisoblanadi.
 */
export function nextFrozen<T>(prev: FrozenValue<T> | null, id: string, key: string, value: T): FrozenValue<T> {
  if (prev && prev.id === id && prev.key === key) return prev
  return { id, key, value }
}

export interface DraftIds {
  idFor: (fingerprint: string) => string
  renew: () => void
  /**
   * `idFor` dan keyin chaqiriladi: yozuv vaqti (`paid_at`, `occurred_at` …) shu id uchun bir marta hisoblanadi.
   * Javobi yo'qolgan saqlashni qayta yuborishda aynan o'sha vaqt ketadi — baza avval saqlangan qatorni qaytaradi
   * (aks holda o'tgan sanadagi kun vaqti har urinishda boshqacha bo'lib, `draft_conflict` → ikkinchi yozuv).
   * `key` — foydalanuvchi tanlagan sana (o'zgarsa — yangi vaqt).
   */
  freeze: <T>(key: string, value: T) => T
}

/**
 * `idFor(iz)` — saqlash urinishida chaqiriladi va yuboriladigan id ni qaytaradi.
 * `renew()` — muvaffaqiyatli saqlashdan (yoki "boshqa ma'lumot bilan saqlangan" xatosidan) keyin yangi id.
 */
export function useDraftId(): DraftIds {
  const [initial] = useState(() => uuid())
  const ref = useRef<DraftIdState>({ id: initial, fingerprint: null })
  const frozen = useRef<FrozenValue<unknown> | null>(null)
  const idFor = useCallback((fingerprint: string) => {
    ref.current = nextDraftId(ref.current, fingerprint)
    return ref.current.id
  }, [])
  const renew = useCallback(() => {
    ref.current = { id: uuid(), fingerprint: null }
    frozen.current = null
  }, [])
  const freeze = useCallback(<T,>(key: string, value: T): T => {
    frozen.current = nextFrozen<unknown>(frozen.current, ref.current.id, key, value)
    return frozen.current.value as T
  }, [])
  return useMemo(() => ({ idFor, renew, freeze }), [idFor, renew, freeze])
}
