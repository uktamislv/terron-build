// Ustalar (20261115000001_contractors.sql) ogohlantirishlari — `details` kalitlari:
//  usta_avans_ortiq: contractor_id, contractor_name, object_id, object_name, paid, accepted, over, limit, over_limit
//  ish_rejadan_ortiq: agreement_id, contractor_id, contractor_name, object_id, object_name, work_name, unit,
//    planned, accepted, over_qty, over_pct, threshold_pct
//  usta_ozi_qabul: contractor_id, contractor_name, object_id, object_name, profile_id, profile_name, pairs,
//    last_acceptance_id, last_payment_id, window_days
//  Yozuvga bog'langan (takroriy_yozuv, joylashuv_farqi, xarid_boshqa_nomidan, yozuv_*): table =
//    work_acceptances | contractor_payments, record_id, contractor_id, contractor_name, work_name, unit, amount, qty
//  Kelishuv o'zgarishi (yozuv_ozgartirildi): table = contractor_agreements, record_id, changed[], before{}, after{}
//    (rate, planned_qty, ...), contractor_id, contractor_name, object_id, object_name, work_name, unit
import type { Alert } from '@/data/types'
import { parseDec } from '@/domain/decimal'
import { t } from '@/i18n'
import { formatQty, formatQtyUnit, formatSum } from '@/lib/format'

const tc = t.contractors

export const CONTRACTOR_ALERT_TYPES = ['usta_avans_ortiq', 'ish_rejadan_ortiq', 'usta_ozi_qabul'] as const
const CONTRACTOR_TABLES = ['work_acceptances', 'contractor_payments', 'contractor_agreements']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function dec(d: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = d[k]
    if (typeof v === 'number' || typeof v === 'string') {
      const x = parseDec(String(v))
      if (x !== null) return x
    }
  }
  return null
}

function str(d: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = d[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

const sum = (v: string | null): string => (v !== null ? formatSum(v) : '?')

/** Ustalar qoidasi (1, 2, 4) yoki ustalar yozuviga bog'langan ogohlantirish. */
export function isContractorAlert(a: Pick<Alert, 'type' | 'details'>): boolean {
  return (CONTRACTOR_ALERT_TYPES as readonly string[]).includes(a.type) || isContractorRecordAlert(a)
}

/** `details.table` — ish qabuli, ustaga to'lov yoki usta kelishuvi. */
export function isContractorRecordAlert(a: Pick<Alert, 'details'>): boolean {
  return CONTRACTOR_TABLES.includes(str(a.details, 'table'))
}

/** Qoidalar matni; boshqa tur — null. */
export function contractorRuleText(a: Pick<Alert, 'type' | 'details'>): string | null {
  const d = a.details
  const name = str(d, 'contractor_name')
  switch (a.type) {
    case 'usta_avans_ortiq': {
      const limit = dec(d, 'limit')
      return tc.alertAdvance(
        name,
        sum(dec(d, 'paid')),
        sum(dec(d, 'accepted')),
        sum(dec(d, 'over')),
        limit !== null && parseDec(limit) !== '0' ? formatSum(limit) : '',
      )
    }
    case 'ish_rejadan_ortiq': {
      const unit = str(d, 'unit') || null
      const accepted = dec(d, 'accepted')
      const planned = dec(d, 'planned')
      const pct = dec(d, 'over_pct')
      return tc.alertOverPlan(
        name,
        str(d, 'work_name'),
        accepted !== null ? formatQtyUnit(accepted, unit) : '?',
        planned !== null ? formatQtyUnit(planned, unit) : '?',
        pct !== null ? formatQty(pct, 2) : '',
      )
    }
    case 'usta_ozi_qabul': {
      const days = dec(d, 'window_days')
      return tc.alertSelfPaid(str(d, 'profile_name'), name, days !== null ? formatQty(days, 0) : '')
    }
    default:
      return null
  }
}

/**
 * Yozuv qatori: "Usta: Karim aka · G'isht terish · 1 200 000 so'm". Kelishuvda summa yo'q — o'rniga obyekt
 * ("Usta: Karim aka · G'isht terish · A blok").
 */
export function contractorRecordLine(a: Pick<Alert, 'details'>): string {
  const d = a.details
  if (str(d, 'table') === 'contractor_agreements') return tc.alertLine(str(d, 'contractor_name'), str(d, 'work_name'), str(d, 'object_name'))
  const amount = dec(d, 'amount', 'total_amount')
  return tc.alertLine(str(d, 'contractor_name'), str(d, 'work_name'), amount !== null ? formatSum(amount) : '')
}

const AGREEMENT_FIELDS = ['rate', 'planned_qty', 'work_name', 'unit', 'status'] as const

/**
 * Kelishuv o'zgarishi: `before`/`after`/`changed` bo'lmasa — tekis `old_<ustun>` / `new_<ustun>` kalitlaridan
 * (masalan old_rate, new_rate) tuziladi, shunda umumiy "o'zgardi" matni ishlaydi. Boshqa jadval — o'zgarishsiz.
 */
export function normalizeAgreementChange(d: Record<string, unknown>): Record<string, unknown> {
  if (str(d, 'table') !== 'contractor_agreements') return d
  const hasObj = (v: unknown) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
  if (hasObj(d.before) || hasObj(d.after)) return d
  const before: Record<string, unknown> = {}
  const after: Record<string, unknown> = {}
  const changed: string[] = []
  for (const k of AGREEMENT_FIELDS) {
    if (!(`old_${k}` in d) && !(`new_${k}` in d)) continue
    before[k] = d[`old_${k}`] ?? null
    after[k] = d[`new_${k}`] ?? null
    if (String(before[k] ?? '') !== String(after[k] ?? '')) changed.push(k)
  }
  return changed.length > 0 ? { ...d, before, after, changed } : d
}

/** Veb havola: `/contractors?contractor=<id>` (obyekt ma'lum bo'lsa — filtr bilan). Bog'lanmagan — null. */
export function contractorAlertHref(a: Pick<Alert, 'type' | 'details'>): string | null {
  if (!isContractorAlert(a)) return null
  const id = str(a.details, 'contractor_id')
  if (!UUID.test(id)) return null
  const q = new URLSearchParams({ contractor: id })
  const object = str(a.details, 'object_id')
  if (UUID.test(object)) q.set('object', object)
  return `/contractors?${q.toString()}`
}
