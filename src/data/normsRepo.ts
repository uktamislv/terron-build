import { toRepoError } from './errors'
import { fetchAll, IN_CHUNK } from './fetchAll'
import { scopeCompany } from './companyScope'
import { getSupabase } from './supabaseClient'
import type { NormUsage } from './types'

// `norm_usage` view (security_invoker — RLS chaqiruvchi huquqida). Raqamlar `::text`.
const NORM_COLUMNS =
  'company_id, object_id, material_id, estimate_id, norm_qty_base::text, allowed_qty_base::text, ' +
  'consumed_qty_base::text, delivered_qty_base::text, requested_open_qty_base::text, remaining_qty_base::text, usage_pct::text'

interface RawNorm extends Omit<NormUsage, 'usage_pct'> {
  usage_pct: string | null
}

function normalize(r: RawNorm): NormUsage {
  return {
    ...r,
    norm_qty_base: r.norm_qty_base ?? '0',
    allowed_qty_base: r.allowed_qty_base ?? '0',
    consumed_qty_base: r.consumed_qty_base ?? '0',
    delivered_qty_base: r.delivered_qty_base ?? '0',
    requested_open_qty_base: r.requested_open_qty_base ?? '0',
    remaining_qty_base: r.remaining_qty_base ?? '0',
    usage_pct: r.usage_pct ?? null,
  }
}

export interface NormFilters {
  objectId?: string
  objectIds?: string[]
  materialId?: string
  /** Faqat shu materiallar (masalan sahifadagi so'rovlar materiallari). Bo'sh massiv — natija bo'sh. */
  materialIds?: string[]
}

/**
 * Obyekt(lar) bo'yicha norma va sarf. Joriy smetasi yo'q obyektlar qatorlari yo'q.
 * `objectIds` / `materialIds` 100 tadan bo'lib so'raladi (URL uzunligi); har so'rov 1000 tadan sahifalanadi
 * (server bitta javobda ko'pi bilan 1000 qator beradi).
 */
export async function listNormUsage(filters: NormFilters = {}): Promise<NormUsage[]> {
  if (filters.objectIds && filters.objectIds.length === 0) return []
  if (filters.materialIds && filters.materialIds.length === 0) return []
  const objectChunks = filters.objectIds ? chunks(filters.objectIds) : [undefined]
  const materialChunks = filters.materialIds ? chunks(filters.materialIds) : [undefined]
  const out: NormUsage[] = []
  for (const objectIds of objectChunks) {
    for (const materialIds of materialChunks) {
      out.push(...(await loadNormUsage({ ...filters, objectIds, materialIds })))
    }
  }
  return out
}

/** Takrorsiz id'lar `IN_CHUNK` talik bo'laklarda. */
function chunks(ids: readonly string[]): string[][] {
  const unique = [...new Set(ids)]
  const out: string[][] = []
  for (let i = 0; i < unique.length; i += IN_CHUNK) out.push(unique.slice(i, i + IN_CHUNK))
  return out
}

function loadNormUsage(filters: NormFilters): Promise<NormUsage[]> {
  return fetchAll(
    async (req) => {
      let q = scopeCompany(getSupabase().from('norm_usage').select(NORM_COLUMNS))
      if (filters.objectId) q = q.eq('object_id', filters.objectId)
      if (filters.objectIds) q = q.in('object_id', filters.objectIds)
      if (filters.materialId) q = q.eq('material_id', filters.materialId)
      if (filters.materialIds) q = q.in('material_id', filters.materialIds)
      const { data, error } = await q.order('object_id').order('material_id').range(req.from, req.to)
      if (error) throw toRepoError(error)
      return { rows: ((data ?? []) as unknown as RawNorm[]).map(normalize), total: null }
    },
    { keyOf: (r) => `${r.object_id}:${r.material_id}:${r.estimate_id}` },
  )
}

/** Bitta obyekt × material; smetada yo'q yoki joriy smeta yo'q — null. */
export async function getNormUsage(objectId: string, materialId: string): Promise<NormUsage | null> {
  const rows = await listNormUsage({ objectId, materialId })
  return rows[0] ?? null
}
