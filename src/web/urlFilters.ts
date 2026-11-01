// Sahifa filtrlari uchun URL query o'qish (bosh sahifa kartochkalaridagi havolalar). Sof funksiyalar.
import { validateRange } from '@/domain/reports'
import { isUuid } from '@/lib/uuid'

/** `yyyy-mm-dd` bo'lsa — o'zi, aks holda bo'sh satr. */
export function paramDate(params: URLSearchParams, key: string): string {
  const v = params.get(key) ?? ''
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && validateRange(v, v) === 'ok' ? v : ''
}

/** Ro'yxatdagi qiymatlardan biri bo'lsa — o'zi, aks holda `fallback`. */
export function paramOneOf<T extends string>(params: URLSearchParams, key: string, list: readonly T[], fallback: T | ''): T | '' {
  const v = params.get(key)
  return v !== null && (list as readonly string[]).includes(v) ? (v as T) : fallback
}

/** Id (obyekt, material) — faqat UUID; aks holda bo'sh. */
export function paramId(params: URLSearchParams, key: string): string {
  const v = params.get(key) ?? ''
  return isUuid(v) ? v : ''
}

/**
 * Firmaga bog'liq id filtrlari (obyekt, material, tur, yozuv, xarajat, xarid, xodim, sotuvchi, so'rov).
 * super_admin firmani almashtirganda bular boshqa firmaga tegishli bo'lib qoladi — olib tashlanadi.
 */
export const COMPANY_SCOPED_PARAMS = [
  'object',
  'material',
  'category',
  'record',
  'expense',
  'purchase',
  'actor',
  'supplier',
  'request',
] as const

/** Firmaga bog'liq parametrlar olib tashlangan nusxa; olib tashlanadigan narsa yo'q — null. */
export function stripCompanyScopedParams(params: URLSearchParams): URLSearchParams | null {
  if (!COMPANY_SCOPED_PARAMS.some((k) => params.has(k))) return null
  const next = new URLSearchParams(params)
  for (const k of COMPANY_SCOPED_PARAMS) next.delete(k)
  return next
}
