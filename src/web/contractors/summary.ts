// Ustalar sahifasi uchun sof yig'ish: usta bo'yicha qilingan ish, to'langan, balans (obyekt filtri bilan),
// kartochkalar jami va tarix (qabul + to'lov, sana bo'yicha). Balans formulasi va holati — domain
// (src/domain/contractors: contractorBalance, balanceState); bu yerda faqat guruhlash.
import type { Contractor, ContractorAgreement, ContractorBalanceRow, ContractorPayment, WorkAcceptance } from '@/data/types'
import { balanceState, contractorBalance, type ContractorBalanceState } from '@/domain/contractors'
import { add, isNegative, sub, type Dec } from '@/domain/decimal'

export interface ContractorSummary {
  contractor: Contractor
  /** Ko'rinadigan (filtr bo'yicha) kelishuvlar. */
  agreements: ContractorAgreement[]
  accepted: Dec
  paid: Dec
  balance: Dec
  state: ContractorBalanceState
}

export interface SummaryTotals {
  accepted: Dec
  paid: Dec
  /** Musbat balanslar yig'indisi (usta × obyekt) — firma qarzi. */
  debt: Dec
  /** Manfiy balanslar moduli — ortiqcha avans. */
  overpaid: Dec
  overpaidCount: number
}

/**
 * Usta bo'yicha jami. `objectId` berilsa — faqat shu obyekt balans qatorlari va kelishuvlari; shu obyektda
 * kelishuvi ham, balansi ham yo'q ustalar ro'yxatga kirmaydi. Filtrsiz — barcha ustalar.
 */
export function summarize(
  contractors: readonly Contractor[],
  agreements: readonly ContractorAgreement[],
  balances: readonly ContractorBalanceRow[],
  objectId: string | null,
): ContractorSummary[] {
  const rows = objectId ? balances.filter((b) => b.object_id === objectId) : balances
  const ags = objectId ? agreements.filter((a) => a.object_id === objectId) : agreements
  const out: ContractorSummary[] = []
  for (const c of contractors) {
    const mine = rows.filter((b) => b.contractor_id === c.id)
    const myAgreements = ags.filter((a) => a.contractor_id === c.id)
    if (objectId && mine.length === 0 && myAgreements.length === 0) continue
    const b = contractorBalance({ accepted: mine.map((r) => r.accepted_total), paid: mine.map((r) => r.paid_total) })
    out.push({ contractor: c, agreements: myAgreements, accepted: b.accepted, paid: b.paid, balance: b.balance, state: b.state })
  }
  return out
}

/** Kartochkalar: qarz va ortiqcha avans usta × obyekt qatorlari bo'yicha (bir obyektdagi avans boshqasini yopmaydi). */
export function totals(balances: readonly ContractorBalanceRow[], objectId: string | null): SummaryTotals {
  const rows = objectId ? balances.filter((b) => b.object_id === objectId) : balances
  let accepted: Dec = '0'
  let paid: Dec = '0'
  let debt: Dec = '0'
  let overpaid: Dec = '0'
  let overpaidCount = 0
  for (const r of rows) {
    accepted = add(accepted, r.accepted_total)
    paid = add(paid, r.paid_total)
    const state = balanceState(r.balance)
    if (state === 'qarz') debt = add(debt, r.balance)
    if (state === 'avans_ortiq') {
      overpaid = add(overpaid, sub('0', r.balance))
      overpaidCount++
    }
  }
  return { accepted, paid, debt, overpaid, overpaidCount }
}

/** Balans moduli (pill matni uchun). */
export function absDec(v: Dec): Dec {
  return isNegative(v) ? sub('0', v) : v
}

export type HistoryItem =
  | { kind: 'acceptance'; key: string; at: string; row: WorkAcceptance }
  | { kind: 'payment'; key: string; at: string; row: ContractorPayment }

/** Qabul va to'lovlar bitta ro'yxatda, sana bo'yicha (yangisi birinchi). */
export function mergeHistory(acceptances: readonly WorkAcceptance[], payments: readonly ContractorPayment[]): HistoryItem[] {
  return [
    ...acceptances.map((row): HistoryItem => ({ kind: 'acceptance', key: `w:${row.id}`, at: row.accepted_at, row })),
    ...payments.map((row): HistoryItem => ({ kind: 'payment', key: `p:${row.id}`, at: row.paid_at, row })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.key.localeCompare(b.key))
}
