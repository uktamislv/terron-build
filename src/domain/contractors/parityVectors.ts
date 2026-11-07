// Ustalar — umumiy parity vektorlari (TS ↔ SQL). Ikkala tomon ham shu ro'yxat bilan tekshiriladi:
//   - TS: src/domain/contractors/parityVectors.test.ts (sof funksiyalar);
//   - formula: src/domain/contractors/contractors.pg.test.ts (PGlite `numeric` ifodalari);
//   - baza: supabase/tests/sql/ts_parity.sql.test.ts ga qo'shiladigan blok — migratsiya
//     `20261115000001_contractors.sql` dagi trigger / view / `private.*` funksiyalarini shu vektorlar
//     bilan chaqiradi (work_acceptances.amount, contractor_balances, usta_avans_ortiq,
//     ish_rejadan_ortiq, usta_ozi_qabul).
// Qiymatlar kanonik o'nlik satrlar (cmp bilan solishtiriladi, "8" = "8.00"). Faqat test kodi import qiladi.

import type { Dec } from '../decimal'
import type { ContractorBalanceState } from './balance'
import type { OverPlanSeverity } from './overPlan'

/** `work_acceptances.amount = round(qty * rate, 2)`; `amount: 'overflow'` — numeric(18,2) ga sig'maydi. */
export interface WorkAmountVector {
  name: string
  qty: Dec
  rate: Dec
  amount: Dec | 'overflow'
}

export const WORK_AMOUNT_VECTORS: readonly WorkAmountVector[] = [
  { name: 'butun', qty: '1', rate: '1500000', amount: '1500000' },
  { name: 'kasr hajm', qty: '12.5', rate: '85000', amount: '1062500' },
  { name: 'uzun kasr', qty: '0.333333', rate: '100.01', amount: '33.34' },
  { name: 'aynan yarim (0.005 → 0.01)', qty: '0.005', rate: '1', amount: '0.01' },
  { name: 'aynan yarim, kichik hajm', qty: '0.000005', rate: '1000', amount: '0.01' },
  { name: 'yarimdan kam → 0', qty: '0.000001', rate: '0.01', amount: '0' },
  { name: '0.025 → 0.03', qty: '2.5', rate: '0.01', amount: '0.03' },
  { name: 'katta narx', qty: '1.234567', rate: '9999999.99', amount: '12345669.99' },
  { name: "ish (qty = 1)", qty: '1', rate: '45000000.5', amount: '45000000.5' },
  { name: 'numeric(18,2) chegarasida', qty: '99999999999999.999999', rate: '99', amount: '9900000000000000' },
  { name: 'numeric(18,2) dan oshadi', qty: '99999999999999.999999', rate: '100', amount: 'overflow' },
]

/** `contractor_balances`: balance = accepted − paid. */
export interface BalanceVector {
  name: string
  accepted: readonly Dec[]
  paid: readonly Dec[]
  expect: { accepted: Dec; paid: Dec; balance: Dec; state: ContractorBalanceState }
}

export const BALANCE_VECTORS: readonly BalanceVector[] = [
  { name: "bo'sh", accepted: [], paid: [], expect: { accepted: '0', paid: '0', balance: '0', state: 'teng' } },
  {
    name: 'qarz',
    accepted: ['1000000.5', '250000.25'],
    paid: ['500000'],
    expect: { accepted: '1250000.75', paid: '500000', balance: '750000.75', state: 'qarz' },
  },
  { name: 'teng', accepted: ['100'], paid: ['100'], expect: { accepted: '100', paid: '100', balance: '0', state: 'teng' } },
  {
    name: 'faqat avans',
    accepted: [],
    paid: ['300000'],
    expect: { accepted: '0', paid: '300000', balance: '-300000', state: 'avans_ortiq' },
  },
  {
    name: "0.1 + 0.2 = 0.3 (float xatosi yo'q)",
    accepted: ['0.1', '0.2'],
    paid: ['0.3'],
    expect: { accepted: '0.3', paid: '0.3', balance: '0', state: 'teng' },
  },
  {
    name: 'bir tiyin avans',
    accepted: ['999999.99'],
    paid: ['1000000'],
    expect: { accepted: '999999.99', paid: '1000000', balance: '-0.01', state: 'avans_ortiq' },
  },
]

/** Qoida 1 — `usta_avans_ortiq`: paid − accepted > limit; `over: null` — ogohlantirish yo'q / yopiladi. */
export interface AdvanceVector {
  name: string
  paid: Dec
  accepted: Dec
  limit: Dec
  over: Dec | null
}

export const ADVANCE_VECTORS: readonly AdvanceVector[] = [
  { name: "hech narsa yo'q", paid: '0', accepted: '0', limit: '0', over: null },
  { name: 'faqat avans, chegara 0', paid: '1000000', accepted: '0', limit: '0', over: '1000000' },
  { name: 'teng, chegara 0', paid: '500000', accepted: '500000', limit: '0', over: null },
  { name: 'bir tiyin ortiq, chegara 0', paid: '500000.01', accepted: '500000', limit: '0', over: '0.01' },
  { name: 'aynan chegarada', paid: '1500000', accepted: '1000000', limit: '500000', over: null },
  { name: 'chegaradan bir tiyin ortiq', paid: '1500000.01', accepted: '1000000', limit: '500000', over: '500000.01' },
  { name: 'qarz (avans emas)', paid: '100', accepted: '200', limit: '0', over: null },
]

/**
 * Qoida 2 — `ish_rejadan_ortiq`: over_pct = round((accepted − planned) × 100 / planned, 2);
 * exceeded ⇔ over_pct > threshold; jiddiy ⇔ threshold > 0 va over_pct ≥ 3 × threshold.
 * `planned: null` → qoida qo'llanmaydi (`expect: null`).
 */
export interface OverPlanVector {
  name: string
  planned: Dec | null
  accepted: Dec
  threshold: Dec
  expect: { overPct: Dec; exceeded: boolean; severity: OverPlanSeverity | null } | null
}

export const OVER_PLAN_VECTORS: readonly OverPlanVector[] = [
  { name: "reja yo'q", planned: null, accepted: '500', threshold: '8', expect: null },
  { name: 'aynan reja', planned: '100', accepted: '100', threshold: '8', expect: { overPct: '0', exceeded: false, severity: null } },
  { name: 'aynan chegarada', planned: '100', accepted: '108', threshold: '8', expect: { overPct: '8', exceeded: false, severity: null } },
  {
    name: 'chegaradan 0.01 ortiq',
    planned: '100',
    accepted: '108.01',
    threshold: '8',
    expect: { overPct: '8.01', exceeded: true, severity: 'ogohlantirish' },
  },
  {
    name: '3× dan biroz kam',
    planned: '100',
    accepted: '123.99',
    threshold: '8',
    expect: { overPct: '23.99', exceeded: true, severity: 'ogohlantirish' },
  },
  { name: 'aynan 3× — jiddiy', planned: '100', accepted: '124', threshold: '8', expect: { overPct: '24', exceeded: true, severity: 'jiddiy' } },
  { name: 'rejadan kam', planned: '100', accepted: '50', threshold: '8', expect: { overPct: '-50', exceeded: false, severity: null } },
  { name: 'hali qabul yo`q', planned: '100', accepted: '0', threshold: '8', expect: { overPct: '-100', exceeded: false, severity: null } },
  {
    name: 'chegara 0 — har qanday ortiq ogohlantirish',
    planned: '100',
    accepted: '100.01',
    threshold: '0',
    expect: { overPct: '0.01', exceeded: true, severity: 'ogohlantirish' },
  },
  {
    name: 'chegara 0 — juda katta ortiq ham jiddiy emas',
    planned: '1',
    accepted: '1000',
    threshold: '0',
    expect: { overPct: '99900', exceeded: true, severity: 'ogohlantirish' },
  },
  { name: 'chegara 0, aynan reja', planned: '100', accepted: '100', threshold: '0', expect: { overPct: '0', exceeded: false, severity: null } },
  {
    name: 'yaxlitlash: 0.005 → 0.01 (half away)',
    planned: '200',
    accepted: '200.01',
    threshold: '0',
    expect: { overPct: '0.01', exceeded: true, severity: 'ogohlantirish' },
  },
  {
    name: 'yaxlitlangan qiymat solishtiriladi: 0.003 → 0, chegara 0 — ortiq emas',
    planned: '300',
    accepted: '300.01',
    threshold: '0',
    expect: { overPct: '0', exceeded: false, severity: null },
  },
  {
    name: 'yaxlitlangan 0.01 = chegara 0.01 — ortiq emas',
    planned: '200',
    accepted: '200.01',
    threshold: '0.01',
    expect: { overPct: '0.01', exceeded: false, severity: null },
  },
  { name: "1/3: 3.33", planned: '3', accepted: '3.1', threshold: '0', expect: { overPct: '3.33', exceeded: true, severity: 'ogohlantirish' } },
  { name: 'aniq 10 %', planned: '7', accepted: '7.7', threshold: '10', expect: { overPct: '10', exceeded: false, severity: null } },
  {
    name: 'juda kichik reja',
    planned: '0.000001',
    accepted: '1',
    threshold: '8',
    expect: { overPct: '99999900', exceeded: true, severity: 'jiddiy' },
  },
  {
    name: 'kasr chegara',
    planned: '1000',
    accepted: '1082.5',
    threshold: '8.25',
    expect: { overPct: '8.25', exceeded: false, severity: null },
  },
]

/** planProgress: round(accepted × 100 / planned, 2); planned null yoki ≤ 0 → null. */
export interface ProgressVector {
  planned: Dec | null
  accepted: Dec
  pct: Dec | null
}

export const PROGRESS_VECTORS: readonly ProgressVector[] = [
  { planned: null, accepted: '10', pct: null },
  { planned: '0', accepted: '10', pct: null },
  { planned: '100', accepted: '0', pct: '0' },
  { planned: '100', accepted: '50', pct: '50' },
  { planned: '3', accepted: '1', pct: '33.33' },
  { planned: '3', accepted: '2', pct: '66.67' },
  { planned: '200', accepted: '0.01', pct: '0.01' },
  { planned: '100', accepted: '150', pct: '150' },
]

/** Qoida 4 — `usta_ozi_qabul`: shu usta, shu odam, |paid_at − accepted_at| ≤ window_days. */
export interface SelfAcceptVector {
  name: string
  acceptance: { contractorId: string; acceptedBy: string | null; acceptedAt: string }
  payments: readonly { contractorId: string; payerId: string | null; paidAt: string }[]
  windowDays: number
  flagged: boolean
}

const U1 = 'usta-1'
const U2 = 'usta-2'
const ALI = 'profil-ali'
const VALI = 'profil-vali'
const AT = '2026-11-01T10:00:00+05:00'

export const SELF_ACCEPT_VECTORS: readonly SelfAcceptVector[] = [
  { name: "to'lov yo'q", acceptance: { contractorId: U1, acceptedBy: ALI, acceptedAt: AT }, payments: [], windowDays: 30, flagged: false },
  {
    name: "aynan 30 kun oldin (UTC yozuvida) — mos",
    acceptance: { contractorId: U1, acceptedBy: ALI, acceptedAt: AT },
    payments: [{ contractorId: U1, payerId: ALI, paidAt: '2026-10-02T05:00:00Z' }],
    windowDays: 30,
    flagged: true,
  },
  {
    name: '30 kun + 1 soniya oldin — mos emas',
    acceptance: { contractorId: U1, acceptedBy: ALI, acceptedAt: AT },
    payments: [{ contractorId: U1, payerId: ALI, paidAt: '2026-10-02T09:59:59+05:00' }],
    windowDays: 30,
    flagged: false,
  },
  {
    name: "aynan 30 kun keyin (teskari yo'nalish) — mos",
    acceptance: { contractorId: U1, acceptedBy: ALI, acceptedAt: AT },
    payments: [{ contractorId: U1, payerId: ALI, paidAt: '2026-12-01T10:00:00+05:00' }],
    windowDays: 30,
    flagged: true,
  },
  {
    name: '30 kun + 1 soniya keyin — mos emas',
    acceptance: { contractorId: U1, acceptedBy: ALI, acceptedAt: AT },
    payments: [{ contractorId: U1, payerId: ALI, paidAt: '2026-12-01T10:00:01+05:00' }],
    windowDays: 30,
    flagged: false,
  },
  {
    name: 'boshqa odam bergan',
    acceptance: { contractorId: U1, acceptedBy: ALI, acceptedAt: AT },
    payments: [{ contractorId: U1, payerId: VALI, paidAt: AT }],
    windowDays: 30,
    flagged: false,
  },
  {
    name: 'boshqa ustaga bergan',
    acceptance: { contractorId: U1, acceptedBy: ALI, acceptedAt: AT },
    payments: [{ contractorId: U2, payerId: ALI, paidAt: AT }],
    windowDays: 30,
    flagged: false,
  },
  {
    name: "qabul qiluvchi noma'lum (null)",
    acceptance: { contractorId: U1, acceptedBy: null, acceptedAt: AT },
    payments: [{ contractorId: U1, payerId: null, paidAt: AT }],
    windowDays: 30,
    flagged: false,
  },
  {
    name: "aralash ro'yxat — bittasi mos",
    acceptance: { contractorId: U1, acceptedBy: ALI, acceptedAt: AT },
    payments: [
      { contractorId: U1, payerId: VALI, paidAt: AT },
      { contractorId: U2, payerId: ALI, paidAt: AT },
      { contractorId: U1, payerId: ALI, paidAt: '2026-10-20T08:00:00+05:00' },
    ],
    windowDays: 30,
    flagged: true,
  },
  {
    name: 'oyna 0 — aynan bir vaqt',
    acceptance: { contractorId: U1, acceptedBy: ALI, acceptedAt: AT },
    payments: [{ contractorId: U1, payerId: ALI, paidAt: '2026-11-01T05:00:00Z' }],
    windowDays: 0,
    flagged: true,
  },
  {
    name: 'oyna 0 — 1 soniya farq',
    acceptance: { contractorId: U1, acceptedBy: ALI, acceptedAt: AT },
    payments: [{ contractorId: U1, payerId: ALI, paidAt: '2026-11-01T05:00:01Z' }],
    windowDays: 0,
    flagged: false,
  },
]
