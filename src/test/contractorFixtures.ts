// Ustalar sinovlari uchun namunaviy qatorlar (veb va Telegram ilovasi testlari).
import type { Contractor, ContractorAgreement, ContractorBalanceRow, ContractorPayment, WorkAcceptance } from '@/data/types'
import { COMPANY_ID } from './fixtures'

export const CT_KARIM = '11111111-1111-4111-8111-111111111111'
export const CT_BRIGADA = '22222222-2222-4222-8222-222222222222'
export const AG_GISHT = '33333333-3333-4333-8333-333333333333'
export const AG_SUVOQ = '44444444-4444-4444-8444-444444444444'
export const AG_ELEKTR = '55555555-5555-4555-8555-555555555555'

export function makeContractor(id: string, name: string, extra: Partial<Contractor> = {}): Contractor {
  return {
    id,
    company_id: COMPANY_ID,
    name,
    kind: 'usta',
    phone: null,
    specialty: null,
    members_count: null,
    note: null,
    is_active: true,
    created_by: null,
    created_at: '2026-11-01T05:00:00Z',
    updated_at: '2026-11-01T05:00:00Z',
    deleted_at: null,
    ...extra,
  }
}

export function makeAgreement(id: string, contractorId: string, objectId: string, extra: Partial<ContractorAgreement> = {}): ContractorAgreement {
  return {
    id,
    company_id: COMPANY_ID,
    contractor_id: contractorId,
    object_id: objectId,
    work_name: 'G‘isht terish',
    unit: 'm³',
    rate: '85000.00',
    planned_qty: '100.000000',
    estimate_item_id: null,
    status: 'faol',
    note: null,
    created_by: null,
    created_at: '2026-11-01T05:00:00Z',
    updated_at: '2026-11-01T05:00:00Z',
    deleted_at: null,
    contractor_name: null,
    object_name: 'Obyekt A',
    ...extra,
  }
}

export function makeAcceptance(extra: Partial<WorkAcceptance> = {}): WorkAcceptance {
  return {
    id: 'w1',
    company_id: COMPANY_ID,
    agreement_id: AG_GISHT,
    contractor_id: CT_KARIM,
    object_id: 'o-a',
    qty: '12.000000',
    rate: '85000.00',
    amount: '1020000.00',
    accepted_at: '2026-11-05T05:00:00Z',
    accepted_by: 'p-prorab',
    photo_path: null,
    photo_sha256: null,
    note: null,
    created_by: 'p-prorab',
    created_at: new Date().toISOString(),
    deleted_at: null,
    contractor_name: 'Karim aka',
    object_name: 'Obyekt A',
    work_name: 'G‘isht terish',
    unit: 'm³',
    accepted_by_name: 'Test prorab',
    ...extra,
  }
}

export function makePayment(extra: Partial<ContractorPayment> = {}): ContractorPayment {
  return {
    id: 'u1',
    company_id: COMPANY_ID,
    contractor_id: CT_KARIM,
    agreement_id: AG_GISHT,
    object_id: 'o-a',
    amount: '500000.00',
    paid_at: '2026-11-05T06:00:00Z',
    payer_id: 'p-prorab',
    payment_source: 'podotchet',
    receipt_photo_path: null,
    receipt_photo_sha256: null,
    note: null,
    created_by: 'p-prorab',
    created_at: new Date().toISOString(),
    deleted_at: null,
    contractor_name: 'Karim aka',
    object_name: 'Obyekt A',
    work_name: 'G‘isht terish',
    payer_name: 'Test prorab',
    ...extra,
  }
}

export function makeBalance(contractorId: string, objectId: string | null, accepted: string, paid: string, balance: string): ContractorBalanceRow {
  return {
    company_id: COMPANY_ID,
    contractor_id: contractorId,
    object_id: objectId,
    accepted_total: accepted,
    paid_total: paid,
    balance,
    last_accepted_at: null,
    last_paid_at: null,
  }
}
