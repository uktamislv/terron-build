// Telegram ilovasi "Ish qabul" va "Ustaga pul" — tanlov ro'yxatlari (sof): kelishuvlardan obyektlar, obyektdagi
// ustalar va ularning kelishuvlari. Ko'rinish — RLS (prorab: biriktirilgan obyektlar).
import type { Contractor, ContractorAgreement } from '@/data/types'

export interface ObjectChoice {
  id: string
  name: string
}

/** Kelishuvlardagi obyektlar (takrorsiz, nom bo'yicha); `lastUsed` — birinchi. */
export function objectsOf(agreements: readonly ContractorAgreement[], lastUsed: string | null): ObjectChoice[] {
  const seen = new Map<string, string>()
  for (const a of agreements) if (!seen.has(a.object_id)) seen.set(a.object_id, a.object_name ?? '')
  const list = [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'uz'))
  const last = list.find((o) => o.id === lastUsed)
  return last ? [last, ...list.filter((o) => o.id !== lastUsed)] : list
}

export interface ContractorChoice {
  contractor: Contractor
  agreements: ContractorAgreement[]
}

/**
 * Obyektdagi ustalar (kelishuvi borlar), nom bo'yicha. `activeOnly` — faqat faol kelishuvlar va faol ustalar
 * (ish qabuli); aks holda barcha kelishuvlar (to'lov — yopilgan kelishuv bo'yicha qarzni ham to'lash mumkin).
 */
export function contractorsOn(
  agreements: readonly ContractorAgreement[],
  contractors: readonly Contractor[],
  objectId: string | null,
  activeOnly: boolean,
): ContractorChoice[] {
  if (!objectId) return []
  const byId = new Map(contractors.map((c) => [c.id, c]))
  const groups = new Map<string, ContractorAgreement[]>()
  for (const a of agreements) {
    if (a.object_id !== objectId) continue
    if (activeOnly && a.status !== 'faol') continue
    // Ustalar ro'yxati yuklanmagan bo'lsa ham — kelishuvdagi nom bilan (faol deb olinadi; server baribir tekshiradi)
    const c = byId.get(a.contractor_id) ?? fromAgreement(a)
    if (activeOnly && !c.is_active) continue
    if (!byId.has(c.id)) byId.set(c.id, c)
    groups.set(c.id, [...(groups.get(c.id) ?? []), a])
  }
  return [...groups]
    .map(([id, list]) => ({ contractor: byId.get(id) as Contractor, agreements: list }))
    .sort((a, b) => a.contractor.name.localeCompare(b.contractor.name, 'uz'))
}

function fromAgreement(a: ContractorAgreement): Contractor {
  return {
    id: a.contractor_id,
    company_id: a.company_id,
    name: a.contractor_name ?? '—',
    kind: 'usta',
    phone: null,
    specialty: null,
    members_count: null,
    note: null,
    is_active: true,
    created_by: null,
    created_at: a.created_at,
    updated_at: a.updated_at,
    deleted_at: null,
  }
}

const LAST_OBJECT_KEY = 'terron.contractors.object'

export function loadLastContractorObject(): string | null {
  try {
    return window.localStorage.getItem(LAST_OBJECT_KEY)
  } catch {
    return null
  }
}

export function saveLastContractorObject(id: string): void {
  try {
    window.localStorage.setItem(LAST_OBJECT_KEY, id)
  } catch {
    // saqlanmasa ham ishlaydi
  }
}
