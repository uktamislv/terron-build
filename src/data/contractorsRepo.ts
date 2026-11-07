// Ustalar va brigadalar bilan hisob-kitob (docs/contractors-design.md, 20261115000001_contractors.sql).
// Andoza — expensesRepo.ts: idempotent qoralama id'si (23505 → saqlangan qator, boshqa bo'lsa `draft_conflict`),
// podotchet, rasm, tuzatish va bekor qilish (`correct_entry` / `cancel_own_entry` — correctionsRepo.ts).
// Balans saqlanmaydi — `contractor_balances` view (security_invoker, RLS chaqiruvchi huquqida).
import { add, type Dec } from '@/domain/decimal'
import { decEq, ensureSameDraft, sameInstant, sameOptional } from './draftConflict'
import { isPkeyConflict, toRepoError } from './errors'
import { inChunks } from './fetchAll'
import { geoColumns, GEO_SELECT } from './geo'
import { attachNames } from './profileDirectory'
import { softDeleteById, updateById } from './rowUpdate'
import { scopeCompany } from './companyScope'
import { getSupabase } from './supabaseClient'
import type {
  AgreementStatus,
  Contractor,
  ContractorAgreement,
  ContractorBalanceRow,
  ContractorKind,
  ContractorPayment,
  GeoFix,
  PaymentSource,
  WorkAcceptance,
} from './types'

export const CONTRACTOR_NAME_MAX = 120
export const CONTRACTOR_SPECIALTY_MAX = 80
export const WORK_NAME_MAX = 200
export const WORK_UNIT_MAX = 50
export const CONTRACTOR_NOTE_MAX = 500
/** "Mening yozuvlarim" va takroriy yozuv tekshiruvi uchun. */
export const MY_CONTRACTOR_LIMIT = 50

// numeric ustunlar `::text` — aniqlik yo'qolmasin. Embed'lar FK nomi bilan (kompozit FK'lar).
export const CONTRACTOR_SELECT =
  'id, company_id, name, kind, phone, specialty, members_count, note, is_active, created_by, created_at, updated_at, deleted_at'

export const AGREEMENT_SELECT =
  'id, company_id, contractor_id, object_id, work_name, unit, rate::text, planned_qty::text, estimate_item_id, status, ' +
  'note, created_by, created_at, updated_at, deleted_at, ' +
  'contractor:contractors!contractor_agreements_contractor_fkey(name), ' +
  'object:objects!contractor_agreements_object_fkey(name)'

export const ACCEPTANCE_SELECT =
  'id, company_id, agreement_id, contractor_id, object_id, qty::text, rate::text, amount::text, accepted_at, accepted_by, ' +
  'photo_path, photo_sha256, note, created_by, created_at, deleted_at, ' +
  GEO_SELECT +
  ', ' +
  'contractor:contractors!work_acceptances_contractor_fkey(name), ' +
  'object:objects!work_acceptances_object_fkey(name), ' +
  'agreement:contractor_agreements!work_acceptances_agreement_fkey(work_name, unit)'

export const PAYMENT_SELECT =
  'id, company_id, contractor_id, agreement_id, object_id, amount::text, paid_at, payer_id, payment_source, ' +
  'receipt_photo_path, receipt_photo_sha256, note, created_by, created_at, deleted_at, ' +
  'contractor:contractors!contractor_payments_contractor_fkey(name), ' +
  'object:objects!contractor_payments_object_fkey(name), ' +
  'agreement:contractor_agreements!contractor_payments_agreement_fkey(work_name)'

const BALANCE_SELECT =
  'company_id, contractor_id, object_id, accepted_total::text, paid_total::text, balance::text, last_accepted_at, last_paid_at'

function clean(value: string | null | undefined, max = CONTRACTOR_NOTE_MAX): string | null {
  const v = value?.trim().slice(0, max)
  return v ? v : null
}

// ----------------------------------------------------------------------------
// Ustalar
// ----------------------------------------------------------------------------

export interface ContractorInput {
  name: string
  kind: ContractorKind
  /** Har qanday yozuv — server E.164 ga keltiradi (`contractor_phone_invalid`). Bo'sh — null. */
  phone?: string | null
  specialty?: string | null
  membersCount?: number | null
  note?: string | null
}

function contractorRow(input: ContractorInput): Record<string, unknown> {
  return {
    name: input.name.trim().slice(0, CONTRACTOR_NAME_MAX),
    kind: input.kind,
    phone: clean(input.phone, 32),
    specialty: clean(input.specialty, CONTRACTOR_SPECIALTY_MAX),
    members_count: input.membersCount ?? null,
    note: clean(input.note),
  }
}

/** Ustalar ro'yxati (nom bo'yicha). Standart — faqat o'chirilmaganlar (nofaollar ham). */
export async function listContractors(opts: { activeOnly?: boolean } = {}): Promise<Contractor[]> {
  let q = scopeCompany(getSupabase().from('contractors').select(CONTRACTOR_SELECT)).is('deleted_at', null)
  if (opts.activeOnly) q = q.eq('is_active', true)
  const { data, error } = await q.order('name')
  if (error) throw toRepoError(error)
  return (data ?? []) as unknown as Contractor[]
}

/** Admin, buxgalter. Nom band — `contractor_duplicate`. */
export async function createContractor(companyId: string, input: ContractorInput): Promise<Contractor> {
  const { data, error } = await getSupabase()
    .from('contractors')
    .insert({ company_id: companyId, ...contractorRow(input) })
    .select(CONTRACTOR_SELECT)
    .single()
  if (error) throw toRepoError(error)
  return data as unknown as Contractor
}

export function updateContractor(id: string, input: ContractorInput): Promise<void> {
  return updateById('contractors', id, contractorRow(input))
}

/** Nofaol usta: yangi kelishuv va ish qabul qilinmaydi, qarzni to'lash mumkin. */
export function setContractorActive(id: string, isActive: boolean): Promise<void> {
  return updateById('contractors', id, { is_active: isActive })
}

// ----------------------------------------------------------------------------
// Kelishuvlar
// ----------------------------------------------------------------------------

type RawAgreement = Omit<ContractorAgreement, 'contractor_name' | 'object_name'> & {
  contractor: { name: string } | null
  object: { name: string } | null
}

function normalizeAgreement(raw: RawAgreement): ContractorAgreement {
  const { contractor, object, ...rest } = raw
  return { ...rest, contractor_name: contractor?.name ?? null, object_name: object?.name ?? null }
}

export interface AgreementFilters {
  objectId?: string
  contractorId?: string
  status?: AgreementStatus
}

/** Kelishuvlar (o'chirilmaganlar), yangisi birinchi. Prorab — faqat biriktirilgan obyektlar (RLS). */
export async function listAgreements(filters: AgreementFilters = {}): Promise<ContractorAgreement[]> {
  let q = scopeCompany(getSupabase().from('contractor_agreements').select(AGREEMENT_SELECT)).is('deleted_at', null)
  if (filters.objectId) q = q.eq('object_id', filters.objectId)
  if (filters.contractorId) q = q.eq('contractor_id', filters.contractorId)
  if (filters.status) q = q.eq('status', filters.status)
  const { data, error } = await q.order('created_at', { ascending: false }).order('id')
  if (error) throw toRepoError(error)
  return ((data ?? []) as unknown as RawAgreement[]).map(normalizeAgreement)
}

export interface AgreementInput {
  contractorId: string
  objectId: string
  workName: string
  unit: string
  /** Dec satr, so'm. */
  rate: Dec
  plannedQty?: Dec | null
  estimateItemId?: string | null
  note?: string | null
}

function agreementRow(input: AgreementInput): Record<string, unknown> {
  return {
    contractor_id: input.contractorId,
    object_id: input.objectId,
    work_name: input.workName.trim().slice(0, WORK_NAME_MAX),
    unit: input.unit.trim().slice(0, WORK_UNIT_MAX),
    rate: input.rate,
    planned_qty: input.plannedQty || null,
    estimate_item_id: input.estimateItemId || null,
    note: clean(input.note),
  }
}

/** Admin, buxgalter. Smeta qatori boshqa obyektniki — `contractor_estimate_item_invalid`. */
export async function createAgreement(companyId: string, input: AgreementInput): Promise<ContractorAgreement> {
  const { data, error } = await getSupabase()
    .from('contractor_agreements')
    .insert({ company_id: companyId, ...agreementRow(input) })
    .select(AGREEMENT_SELECT)
    .single()
  if (error) throw toRepoError(error)
  return normalizeAgreement(data as unknown as RawAgreement)
}

/** Qabul / to'lovi bor kelishuvning ustasi va obyekti o'zgarmaydi (`contractor_in_use`). */
export function updateAgreement(id: string, input: AgreementInput): Promise<void> {
  return updateById('contractor_agreements', id, agreementRow(input))
}

/** Yopish (`yopilgan` — ish qabul qilinmaydi, to'lov mumkin) yoki qayta ochish. */
export function setAgreementStatus(id: string, status: AgreementStatus): Promise<void> {
  return updateById('contractor_agreements', id, { status })
}

// ----------------------------------------------------------------------------
// Balans (view)
// ----------------------------------------------------------------------------

/** Usta × obyekt balanslari. `objectId` — faqat shu obyekt qatorlari. */
export async function listContractorBalances(opts: { objectId?: string; contractorId?: string } = {}): Promise<ContractorBalanceRow[]> {
  let q = scopeCompany(getSupabase().from('contractor_balances').select(BALANCE_SELECT))
  if (opts.objectId) q = q.eq('object_id', opts.objectId)
  if (opts.contractorId) q = q.eq('contractor_id', opts.contractorId)
  const { data, error } = await q
  if (error) throw toRepoError(error)
  return ((data ?? []) as unknown as ContractorBalanceRow[]).map((r) => ({
    ...r,
    accepted_total: r.accepted_total ?? '0',
    paid_total: r.paid_total ?? '0',
    balance: r.balance ?? '0',
  }))
}

// ----------------------------------------------------------------------------
// Ish qabuli
// ----------------------------------------------------------------------------

type RawAcceptance = Omit<WorkAcceptance, 'contractor_name' | 'object_name' | 'work_name' | 'unit' | 'accepted_by_name'> & {
  contractor: { name: string } | null
  object: { name: string } | null
  agreement: { work_name: string; unit: string } | null
}

function normalizeAcceptance(raw: RawAcceptance): WorkAcceptance {
  const { contractor, object, agreement, ...rest } = raw
  return {
    ...rest,
    contractor_name: contractor?.name ?? null,
    object_name: object?.name ?? null,
    work_name: agreement?.work_name ?? null,
    unit: agreement?.unit ?? null,
    accepted_by_name: null,
  }
}

function finishAcceptances(raw: RawAcceptance[]): Promise<WorkAcceptance[]> {
  return attachNames(raw.map(normalizeAcceptance), [['accepted_by', 'accepted_by_name']])
}

export interface NewWorkAcceptance {
  /** Klientda yaratilgan id (qoralama) — qayta urinishda ikki marta yozilmaslik uchun. */
  id: string
  companyId: string
  agreementId: string
  /** Dec satr, kelishuv birligida. */
  qty: Dec
  /** ISO; berilmasa — server `now()`. */
  acceptedAt?: string | null
  /** Faqat admin boshqa prorab nomidan; boshqalar uchun server o'zini qo'yadi. */
  acceptedBy?: string | null
  photoPath?: string | null
  geo?: GeoFix | null
  note?: string | null
}

/**
 * Ishni qabul qilish. Summa, narx, usta va obyekt — server (kelishuvdan). Idempotent: shu `id` bilan
 * avval saqlangan bo'lsa — o'sha qator; boshqa kelishuv / hajm / sana / izoh bo'lsa — `draft_conflict`.
 * Yopilgan kelishuv — `contractor_agreement_closed`.
 */
export async function createWorkAcceptance(input: NewWorkAcceptance): Promise<WorkAcceptance> {
  const row: Record<string, unknown> = {
    id: input.id,
    company_id: input.companyId,
    agreement_id: input.agreementId,
    qty: input.qty,
    note: clean(input.note),
    photo_path: clean(input.photoPath, 1000),
  }
  if (input.acceptedAt) row.accepted_at = input.acceptedAt
  if (input.acceptedBy) row.accepted_by = input.acceptedBy
  Object.assign(row, geoColumns(input.geo))
  const { data, error } = await getSupabase().from('work_acceptances').insert(row).select(ACCEPTANCE_SELECT).single()
  if (error) {
    if (isPkeyConflict(error, 'work_acceptances_pkey')) {
      const existing = await getWorkAcceptanceById(input.id).catch(() => null)
      if (existing) {
        return ensureSameDraft(
          existing,
          existing.agreement_id === input.agreementId &&
            decEq(existing.qty, input.qty) &&
            sameInstant(existing.accepted_at, input.acceptedAt) &&
            sameOptional(existing.note, clean(input.note)),
        )
      }
    }
    throw toRepoError(error)
  }
  const [saved] = await finishAcceptances([data as unknown as RawAcceptance])
  return saved as WorkAcceptance
}

export async function getWorkAcceptanceById(id: string): Promise<WorkAcceptance> {
  const { data, error } = await getSupabase().from('work_acceptances').select(ACCEPTANCE_SELECT).eq('id', id).single()
  if (error) throw toRepoError(error)
  const [row] = await finishAcceptances([data as unknown as RawAcceptance])
  return row as WorkAcceptance
}

export interface ContractorEntryFilters {
  contractorId?: string
  objectId?: string
  agreementIds?: readonly string[]
  includeDeleted?: boolean
}

/** Qabullar (yangisi birinchi). `agreementIds` — bo'laklab (100 tadan). */
export async function listWorkAcceptances(filters: ContractorEntryFilters = {}): Promise<WorkAcceptance[]> {
  const load = async (ids: readonly string[] | null): Promise<RawAcceptance[]> => {
    let q = scopeCompany(getSupabase().from('work_acceptances').select(ACCEPTANCE_SELECT))
    if (!filters.includeDeleted) q = q.is('deleted_at', null)
    if (filters.contractorId) q = q.eq('contractor_id', filters.contractorId)
    if (filters.objectId) q = q.eq('object_id', filters.objectId)
    if (ids) q = q.in('agreement_id', ids)
    const { data, error } = await q.order('accepted_at', { ascending: false }).order('id')
    if (error) throw toRepoError(error)
    return (data ?? []) as unknown as RawAcceptance[]
  }
  if (filters.agreementIds) {
    if (filters.agreementIds.length === 0) return []
    return finishAcceptances(await inChunks([...filters.agreementIds], (chunk) => load(chunk)))
  }
  return finishAcceptances(await load(null))
}

/** Mening qabullarim (qabul qilgan yoki kiritgan — men), o'chirilganlari ham (RLS muallifga ko'rsatadi). */
export async function listMyWorkAcceptances(profileId: string, limit = MY_CONTRACTOR_LIMIT): Promise<WorkAcceptance[]> {
  const { data, error } = await getSupabase()
    .from('work_acceptances')
    .select(ACCEPTANCE_SELECT)
    .or(`accepted_by.eq.${profileId},created_by.eq.${profileId}`)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw toRepoError(error)
  return finishAcceptances((data ?? []) as unknown as RawAcceptance[])
}

/** Kelishuv bo'yicha qabul qilingan jami hajm (o'chirilganlarsiz) — reja chizig'i uchun. */
export function acceptedQtyByAgreement(rows: readonly Pick<WorkAcceptance, 'agreement_id' | 'qty' | 'deleted_at'>[]): Map<string, Dec> {
  const out = new Map<string, Dec>()
  for (const r of rows) {
    if (r.deleted_at) continue
    out.set(r.agreement_id, add(out.get(r.agreement_id) ?? '0', r.qty))
  }
  return out
}

export function softDeleteWorkAcceptance(id: string): Promise<void> {
  return softDeleteById('work_acceptances', id)
}

export function restoreWorkAcceptance(id: string): Promise<void> {
  return updateById('work_acceptances', id, { deleted_at: null })
}

// ----------------------------------------------------------------------------
// To'lovlar
// ----------------------------------------------------------------------------

type RawPayment = Omit<ContractorPayment, 'contractor_name' | 'object_name' | 'work_name' | 'payer_name'> & {
  contractor: { name: string } | null
  object: { name: string } | null
  agreement: { work_name: string } | null
}

function normalizePayment(raw: RawPayment): ContractorPayment {
  const { contractor, object, agreement, ...rest } = raw
  return {
    ...rest,
    contractor_name: contractor?.name ?? null,
    object_name: object?.name ?? null,
    work_name: agreement?.work_name ?? null,
    payer_name: null,
  }
}

function finishPayments(raw: RawPayment[]): Promise<ContractorPayment[]> {
  return attachNames(raw.map(normalizePayment), [['payer_id', 'payer_name']])
}

export interface NewContractorPayment {
  id: string
  companyId: string
  contractorId: string
  /** Kelishuv berilsa — obyekt server tomonidan kelishuvdan (UI ham kelishuv obyektini yuboradi). */
  agreementId?: string | null
  /** Majburiy: to'lov obyektga yoziladi; usta shu obyektda kelishuvga ega bo'lishi kerak (`contractor_not_on_object`). */
  objectId: string
  /** Dec satr, so'm. */
  amount: Dec
  paidAt?: string | null
  /** Berilmasa — o'zi. Admin boshqa xodim nomidan. */
  payerId?: string | null
  /** Faqat admin / buxgalter tanlaydi; null — server qoidasi. */
  paymentSource?: PaymentSource | null
  receiptPhotoPath?: string | null
  note?: string | null
}

/**
 * Ustaga pul berish (avans yoki to'lov). Idempotent (qoralama id'si). Yopilgan kelishuv / nofaol usta —
 * ruxsat (qarzni to'lash). To'lovchi rolga mos emas — `contractor_payer_invalid`; ustaning shu obyektda
 * kelishuvi yo'q — `contractor_not_on_object`.
 */
export async function createContractorPayment(input: NewContractorPayment): Promise<ContractorPayment> {
  const row: Record<string, unknown> = {
    id: input.id,
    company_id: input.companyId,
    contractor_id: input.contractorId,
    agreement_id: input.agreementId || null,
    object_id: input.objectId,
    amount: input.amount,
    note: clean(input.note),
    receipt_photo_path: clean(input.receiptPhotoPath, 1000),
  }
  if (input.paidAt) row.paid_at = input.paidAt
  if (input.payerId) row.payer_id = input.payerId
  if (input.paymentSource) row.payment_source = input.paymentSource
  const { data, error } = await getSupabase().from('contractor_payments').insert(row).select(PAYMENT_SELECT).single()
  if (error) {
    if (isPkeyConflict(error, 'contractor_payments_pkey')) {
      const existing = await getContractorPaymentById(input.id).catch(() => null)
      if (existing) {
        return ensureSameDraft(
          existing,
          existing.contractor_id === input.contractorId &&
            sameOptional(existing.agreement_id, input.agreementId) &&
            (input.agreementId ? true : sameOptional(existing.object_id, input.objectId)) &&
            decEq(existing.amount, input.amount) &&
            sameInstant(existing.paid_at, input.paidAt) &&
            sameOptional(existing.note, clean(input.note)),
        )
      }
    }
    throw toRepoError(error)
  }
  const [saved] = await finishPayments([data as unknown as RawPayment])
  return saved as ContractorPayment
}

export async function getContractorPaymentById(id: string): Promise<ContractorPayment> {
  const { data, error } = await getSupabase().from('contractor_payments').select(PAYMENT_SELECT).eq('id', id).single()
  if (error) throw toRepoError(error)
  const [row] = await finishPayments([data as unknown as RawPayment])
  return row as ContractorPayment
}

export async function listContractorPayments(filters: ContractorEntryFilters = {}): Promise<ContractorPayment[]> {
  let q = scopeCompany(getSupabase().from('contractor_payments').select(PAYMENT_SELECT))
  if (!filters.includeDeleted) q = q.is('deleted_at', null)
  if (filters.contractorId) q = q.eq('contractor_id', filters.contractorId)
  if (filters.objectId) q = q.eq('object_id', filters.objectId)
  if (filters.agreementIds) {
    if (filters.agreementIds.length === 0) return []
    q = q.in('agreement_id', [...filters.agreementIds])
  }
  const { data, error } = await q.order('paid_at', { ascending: false }).order('id')
  if (error) throw toRepoError(error)
  return finishPayments((data ?? []) as unknown as RawPayment[])
}

/** Mening to'lovlarim (to'lovchi yoki kiritgan — men), o'chirilganlari ham. */
export async function listMyContractorPayments(profileId: string, limit = MY_CONTRACTOR_LIMIT): Promise<ContractorPayment[]> {
  const { data, error } = await getSupabase()
    .from('contractor_payments')
    .select(PAYMENT_SELECT)
    .or(`payer_id.eq.${profileId},created_by.eq.${profileId}`)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw toRepoError(error)
  return finishPayments((data ?? []) as unknown as RawPayment[])
}

export function softDeleteContractorPayment(id: string): Promise<void> {
  return softDeleteById('contractor_payments', id)
}

export function restoreContractorPayment(id: string): Promise<void> {
  return updateById('contractor_payments', id, { deleted_at: null })
}

// ----------------------------------------------------------------------------
// Sozlama: ustaga ruxsat etilgan avans (companies.contractor_advance_limit)
// ----------------------------------------------------------------------------

/**
 * Alohida o'qiladi (CompanySettings ga qo'shilmagan) — ustalar migratsiyasi hali qo'llanmagan bazada
 * boshqa formalarning sozlamalari buzilmasin.
 */
export async function getContractorAdvanceLimit(companyId: string): Promise<Dec> {
  const { data, error } = await getSupabase().from('companies').select('contractor_advance_limit::text').eq('id', companyId).single()
  if (error) throw toRepoError(error)
  return (data as unknown as { contractor_advance_limit: string | null }).contractor_advance_limit ?? '0'
}

/** Faqat admin (companies_update RLS). O'zgarsa — `sozlama_ozgardi` (server). */
export function updateContractorAdvanceLimit(companyId: string, limit: Dec): Promise<void> {
  return updateById('companies', companyId, { contractor_advance_limit: limit })
}
