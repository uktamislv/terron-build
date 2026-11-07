import { cancelOwnEntry, correctEntry } from './correctionsRepo'
import {
  acceptedQtyByAgreement,
  createAgreement,
  createContractor,
  createContractorPayment,
  createWorkAcceptance,
  getContractorAdvanceLimit,
  listAgreements,
  listContractorBalances,
  listMyWorkAcceptances,
  setAgreementStatus,
  updateContractorAdvanceLimit,
} from './contractorsRepo'
import { setCompanyScope } from './companyScope'
import { toRepoError } from './errors'
import { normalizeSummary } from './reportsRepo'
import { errorText } from '@/i18n/errorText'

type Call = [string, ...unknown[]]

const fake = vi.hoisted(() => ({
  calls: [] as [string, ...unknown[]][],
  results: [] as unknown[],
  people: [] as { id: string; full_name: string; role: string }[],
}))

function fakeQuery(calls: Call[], result: () => unknown): unknown {
  const q: unknown = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'then') {
          return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject)
        }
        return (...args: unknown[]) => {
          calls.push([prop, ...args])
          return q
        }
      },
    },
  )
  return q
}

vi.mock('./supabaseClient', () => ({
  isSupabaseConfigured: () => true,
  getSupabase: () => ({
    from: (table: string) => {
      fake.calls.push(['from', table])
      if (table === 'profile_directory') return fakeQuery(fake.calls, () => ({ data: fake.people, error: null }))
      return fakeQuery(fake.calls, () => fake.results.shift() ?? { data: [], error: null })
    },
    rpc: (fn: string, args: unknown) => {
      fake.calls.push(['rpc', fn, args])
      return Promise.resolve(fake.results.shift() ?? { data: null, error: null })
    },
  }),
}))

beforeEach(() => {
  fake.calls.length = 0
  fake.results.length = 0
  fake.people.length = 0
  setCompanyScope(null)
})

const arg = (method: string) => fake.calls.find((c) => c[0] === method)?.[1]

const rawAcceptance = {
  id: 'w1',
  company_id: 'c',
  agreement_id: 'ag1',
  contractor_id: 'ct1',
  object_id: 'o1',
  qty: '12.500000',
  rate: '85000.00',
  amount: '1062500.00',
  accepted_at: '2026-11-05T05:00:00Z',
  accepted_by: 'p1',
  photo_path: null,
  photo_sha256: null,
  note: null,
  created_by: 'p1',
  created_at: '2026-11-05T05:00:00Z',
  deleted_at: null,
  contractor: { name: 'Karim aka' },
  object: { name: 'Obyekt A' },
  agreement: { work_name: 'G‘isht terish', unit: 'm³' },
}

const rawPayment = {
  id: 'u1',
  company_id: 'c',
  contractor_id: 'ct1',
  agreement_id: 'ag1',
  object_id: 'o1',
  amount: '500000.00',
  paid_at: '2026-11-05T06:00:00Z',
  payer_id: 'p1',
  payment_source: 'podotchet',
  receipt_photo_path: null,
  receipt_photo_sha256: null,
  note: null,
  created_by: 'p1',
  created_at: '2026-11-05T06:00:00Z',
  deleted_at: null,
  contractor: { name: 'Karim aka' },
  object: { name: 'Obyekt A' },
  agreement: { work_name: 'G‘isht terish' },
}

describe('contractorsRepo — ish qabuli', () => {
  it('createWorkAcceptance: faqat klient ustunlari (summa, narx, usta, obyekt — server); nomlar embed va directory dan', async () => {
    fake.people.push({ id: 'p1', full_name: 'Ali prorab', role: 'prorab' })
    fake.results.push({ data: rawAcceptance, error: null })
    const w = await createWorkAcceptance({
      id: 'w1',
      companyId: 'c',
      agreementId: 'ag1',
      qty: '12.5',
      note: '  2-qavat  ',
      geo: { status: 'ok', lat: '41.3', lng: '69.2', accuracyM: 12.4 },
    })
    expect(fake.calls).toContainEqual(['from', 'work_acceptances'])
    const row = arg('insert') as Record<string, unknown>
    expect(row).toMatchObject({ id: 'w1', company_id: 'c', agreement_id: 'ag1', qty: '12.5', note: '2-qavat', geo_status: 'ok', geo_accuracy_m: 12 })
    for (const k of ['amount', 'rate', 'contractor_id', 'object_id', 'photo_sha256', 'accepted_at', 'accepted_by']) expect(row).not.toHaveProperty(k)
    expect(w).toMatchObject({ contractor_name: 'Karim aka', object_name: 'Obyekt A', work_name: 'G‘isht terish', unit: 'm³', accepted_by_name: 'Ali prorab', amount: '1062500.00' })
  })

  it('qayta urinish (work_acceptances_pkey 23505, hint yo‘q) — saqlangan qator; boshqa hajm — draft_conflict', async () => {
    const dup = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "work_acceptances_pkey"' } }
    fake.results.push(dup, { data: rawAcceptance, error: null })
    expect((await createWorkAcceptance({ id: 'w1', companyId: 'c', agreementId: 'ag1', qty: '12.5' })).id).toBe('w1')
    fake.results.push(dup, { data: rawAcceptance, error: null })
    await expect(createWorkAcceptance({ id: 'w1', companyId: 'c', agreementId: 'ag1', qty: '13' })).rejects.toMatchObject({ code: 'draft_conflict' })
  })

  it('yopilgan kelishuv — contractor_agreement_closed (server hint)', async () => {
    fake.results.push({ data: null, error: { code: 'P0001', message: 'Kelishuv yopilgan', hint: 'contractor_agreement_closed' } })
    await expect(createWorkAcceptance({ id: 'w2', companyId: 'c', agreementId: 'ag1', qty: '1' })).rejects.toMatchObject({
      code: 'contractor_agreement_closed',
    })
  })

  it('listMyWorkAcceptances — qabul qilgan yoki kiritgan; acceptedQtyByAgreement o‘chirilganlarsiz yig‘adi', async () => {
    fake.results.push({ data: [rawAcceptance], error: null })
    const rows = await listMyWorkAcceptances('p1', 10)
    expect(fake.calls).toContainEqual(['or', 'accepted_by.eq.p1,created_by.eq.p1'])
    expect(fake.calls).toContainEqual(['limit', 10])
    const map = acceptedQtyByAgreement([...rows, { ...rows[0]!, qty: '2.5' }, { ...rows[0]!, qty: '100', deleted_at: '2026-11-06T00:00:00Z' }])
    expect(map.get('ag1')).toBe('15')
  })
})

describe('contractorsRepo — to‘lov', () => {
  it('kelishuv berilsa ham object_id (kelishuv obyekti) yuboriladi; to‘lovchi va pul manbai; izoh qirqiladi', async () => {
    fake.people.push({ id: 'p1', full_name: 'Ali', role: 'prorab' })
    fake.results.push({ data: rawPayment, error: null })
    const p = await createContractorPayment({
      id: 'u1',
      companyId: 'c',
      contractorId: 'ct1',
      agreementId: 'ag1',
      objectId: 'o1',
      amount: '500000',
      payerId: 'p1',
      paymentSource: 'firma',
      note: ' avans ',
    })
    const row = arg('insert') as Record<string, unknown>
    expect(row).toMatchObject({ id: 'u1', contractor_id: 'ct1', agreement_id: 'ag1', object_id: 'o1', amount: '500000', payer_id: 'p1', payment_source: 'firma', note: 'avans' })
    expect(row).not.toHaveProperty('receipt_photo_sha256')
    expect(p).toMatchObject({ contractor_name: 'Karim aka', payer_name: 'Ali', work_name: 'G‘isht terish' })
  })

  it('kelishuvsiz — object_id; qayta urinish bir xil bo‘lsa saqlangan qator, boshqa summa — draft_conflict', async () => {
    fake.results.push({ data: { ...rawPayment, agreement_id: null, agreement: null }, error: null })
    await createContractorPayment({ id: 'u2', companyId: 'c', contractorId: 'ct1', objectId: 'o1', amount: '500000' })
    expect(arg('insert')).toMatchObject({ agreement_id: null, object_id: 'o1' })
    const dup = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "contractor_payments_pkey"' } }
    fake.results.push(dup, { data: rawPayment, error: null })
    expect((await createContractorPayment({ id: 'u1', companyId: 'c', contractorId: 'ct1', agreementId: 'ag1', objectId: 'o1', amount: '500000.00' })).id).toBe('u1')
    fake.results.push(dup, { data: rawPayment, error: null })
    await expect(
      createContractorPayment({ id: 'u1', companyId: 'c', contractorId: 'ct1', agreementId: 'ag1', objectId: 'o1', amount: '600000' }),
    ).rejects.toMatchObject({ code: 'draft_conflict' })
    // Kelishuvsiz — boshqa obyekt: boshqa yozuv
    fake.results.push(dup, { data: { ...rawPayment, agreement_id: null, agreement: null }, error: null })
    await expect(createContractorPayment({ id: 'u1', companyId: 'c', contractorId: 'ct1', objectId: 'o2', amount: '500000' })).rejects.toMatchObject({
      code: 'draft_conflict',
    })
  })

  it('o‘tgan sana: javobi yo‘qolgan saqlash aynan o‘sha vaqt bilan qayta — saqlangan qator (ikkinchi yozuv yo‘q); boshqa vaqt — draft_conflict', async () => {
    const dup = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "contractor_payments_pkey"' } }
    const base = { id: 'u1', companyId: 'c', contractorId: 'ct1', agreementId: 'ag1', objectId: 'o1', amount: '500000' }
    fake.results.push(dup, { data: rawPayment, error: null })
    expect((await createContractorPayment({ ...base, paidAt: '2026-11-05T06:00:00.000Z' })).id).toBe('u1')
    fake.results.push(dup, { data: rawPayment, error: null })
    await expect(createContractorPayment({ ...base, paidAt: '2026-11-05T06:00:07.000Z' })).rejects.toMatchObject({ code: 'draft_conflict' })
  })

  it('to‘lovchi rolga mos emas — contractor_payer_invalid', () => {
    expect(toRepoError({ code: '23514', message: 'x', hint: 'contractor_payer_invalid' }).code).toBe('contractor_payer_invalid')
  })

  it('ustaning shu obyektda kelishuvi yo‘q — contractor_not_on_object (o‘zbekcha matn)', async () => {
    const err = toRepoError({ code: '23514', message: 'x', hint: 'contractor_not_on_object' })
    expect(err.code).toBe('contractor_not_on_object')
    expect(errorText(err)).toBe('Bu ustaning shu obyektda kelishuvi yo‘q.')
    expect(errorText(toRepoError({ code: '23502', message: 'x', hint: 'contractor_object_required' }))).toBe('To‘lov uchun obyektni tanlang.')
    fake.results.push({ data: null, error: { code: '23514', message: 'x', hint: 'contractor_not_on_object' } })
    await expect(createContractorPayment({ id: 'u3', companyId: 'c', contractorId: 'ct1', objectId: 'o9', amount: '1000' })).rejects.toMatchObject({
      code: 'contractor_not_on_object',
    })
  })
})

describe('contractorsRepo — ustalar, kelishuvlar, balans, sozlama', () => {
  it('createContractor — ustunlar tozalanadi; nom band — contractor_duplicate', async () => {
    fake.results.push({ data: { id: 'ct1' }, error: null })
    await createContractor('c', { name: '  Karim aka ', kind: 'brigada', phone: ' ', specialty: ' G‘isht teruvchi ', membersCount: 4 })
    expect(arg('insert')).toEqual({
      company_id: 'c',
      name: 'Karim aka',
      kind: 'brigada',
      phone: null,
      specialty: 'G‘isht teruvchi',
      members_count: 4,
      note: null,
    })
    fake.results.push({ data: null, error: { code: '23505', message: 'x', hint: 'contractor_duplicate' } })
    await expect(createContractor('c', { name: 'Karim aka', kind: 'usta' })).rejects.toMatchObject({ code: 'contractor_duplicate' })
  })

  it('createAgreement — narx va reja satr sifatida; smeta qatori ixtiyoriy; yopish — status', async () => {
    fake.results.push({ data: { id: 'ag1', contractor: { name: 'K' }, object: { name: 'A' } }, error: null })
    const a = await createAgreement('c', { contractorId: 'ct1', objectId: 'o1', workName: ' G‘isht terish ', unit: 'm³', rate: '85000', plannedQty: '120', estimateItemId: '' })
    expect(arg('insert')).toMatchObject({ contractor_id: 'ct1', object_id: 'o1', work_name: 'G‘isht terish', unit: 'm³', rate: '85000', planned_qty: '120', estimate_item_id: null })
    expect(a).toMatchObject({ contractor_name: 'K', object_name: 'A' })
    fake.calls.length = 0
    fake.results.push({ data: { id: 'ag1' }, error: null })
    await setAgreementStatus('ag1', 'yopilgan')
    expect(arg('update')).toEqual({ status: 'yopilgan' })
  })

  it('super_admin faol firma: kelishuvlar va balanslar company_id bo‘yicha filtrlanadi', async () => {
    setCompanyScope('c2')
    await listAgreements({ status: 'faol' })
    await listContractorBalances({ objectId: 'o1' })
    expect(fake.calls.filter((c) => c[0] === 'eq' && c[1] === 'company_id')).toHaveLength(2)
    expect(fake.calls).toContainEqual(['eq', 'status', 'faol'])
    expect(fake.calls).toContainEqual(['from', 'contractor_balances'])
  })

  it('listContractorBalances — null summalar 0 ga', async () => {
    fake.results.push({ data: [{ company_id: 'c', contractor_id: 'ct1', object_id: 'o1', accepted_total: null, paid_total: '100.00', balance: null }], error: null })
    expect(await listContractorBalances()).toEqual([
      expect.objectContaining({ object_id: 'o1', accepted_total: '0', paid_total: '100.00', balance: '0' }),
    ])
  })

  it('contractor_advance_limit — alohida o‘qiladi va yoziladi', async () => {
    fake.results.push({ data: { contractor_advance_limit: '250000.00' }, error: null })
    expect(await getContractorAdvanceLimit('c')).toBe('250000.00')
    fake.calls.length = 0
    fake.results.push({ data: { id: 'c' }, error: null })
    await updateContractorAdvanceLimit('c', '300000')
    expect(fake.calls).toContainEqual(['from', 'companies'])
    expect(arg('update')).toEqual({ contractor_advance_limit: '300000' })
  })
})

describe('tuzatish va bekor qilish — ustalar jadvallari', () => {
  it('qabul: faqat p_qty_input va izoh (summa, birlik, material, obyekt — null)', async () => {
    await correctEntry({ table: 'work_acceptances', id: 'w1', qtyInput: '10', unitId: 'u', totalAmount: '5', objectId: 'o', materialId: 'm', reason: 'xato' })
    expect(fake.calls).toContainEqual([
      'rpc',
      'correct_entry',
      expect.objectContaining({ p_table: 'work_acceptances', p_qty_input: '10', p_unit_id: null, p_total_amount: null, p_material_id: null, p_object_id: null }),
    ])
  })

  it('to‘lov: faqat p_total_amount va izoh; bekor qilish — cancel_own_entry', async () => {
    await correctEntry({ table: 'contractor_payments', id: 'u1', qtyInput: '3', unitId: null, totalAmount: '450000', reason: 'xato' })
    expect(fake.calls).toContainEqual([
      'rpc',
      'correct_entry',
      expect.objectContaining({ p_table: 'contractor_payments', p_qty_input: null, p_total_amount: '450000', p_object_id: null }),
    ])
    await cancelOwnEntry('contractor_payments', 'u1', ' adashdim ')
    expect(fake.calls).toContainEqual(['rpc', 'cancel_own_entry', { p_table: 'contractor_payments', p_id: 'u1', p_reason: 'adashdim' }])
  })
})

describe('dashboard_summary — ustalar kalitlari', () => {
  it('pul — satr, soni — son; yo‘q bo‘lsa 0', () => {
    const s = normalizeSummary({ contractor_debt: '1700000.00', contractor_overpaid: '300000.00', contractor_overpaid_count: 2, contractor_paid: '5' })
    expect(s).toMatchObject({ contractor_debt: '1700000.00', contractor_overpaid: '300000.00', contractor_overpaid_count: 2, contractor_paid: '5', contractor_accepted: '0' })
    expect(normalizeSummary({}).contractor_overpaid_count).toBe(0)
  })
})
