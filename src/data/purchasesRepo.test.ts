import { closeAlert } from './alertsRepo'
import { CASH_HISTORY_LIMIT, issueAdvance, listCashHistory } from './cashRepo'
import { createMovement } from './movementsRepo'
import { checkPurchasePrice, createPurchase, listAllPurchases, listMyPurchases, listPurchases } from './purchasesRepo'
import { createSupplier } from './suppliersRepo'

type Call = [string, ...unknown[]]

const fake = vi.hoisted(() => ({
  calls: [] as [string, ...unknown[]][],
  results: [] as unknown[],
  /** `profile_directory` qatorlari (ismlar ikkinchi so'rovda). */
  people: [] as { id: string; company_id?: string; full_name: string; role: string; is_active?: boolean }[],
}))

function fakeQuery(calls: Call[], result: () => unknown): unknown {
  const q: unknown = new Proxy(
    {},
    {
      get(_target, prop: string) {
        if (prop === 'then') {
          return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
            Promise.resolve(result()).then(resolve, reject)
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
      return fakeQuery(fake.calls, () => fake.results.shift())
    },
    rpc: (fn: string, args: unknown) => {
      fake.calls.push(['rpc', fn, args])
      return Promise.resolve(fake.results.shift())
    },
  }),
}))

beforeEach(() => {
  fake.calls.length = 0
  fake.results.length = 0
  fake.people.length = 0
})

const arg = (method: string) => fake.calls.find((c) => c[0] === method)?.[1]

const raw = {
  id: 'pu1',
  qty_input: '3',
  qty_base: '150',
  total_amount: '1250000',
  object: { name: 'Obyekt A' },
  material: { name: 'Sement', base_unit: 'kg' },
  buyer_id: 'p1',
  supplier: null,
}

const input = {
  id: 'd1',
  companyId: 'c',
  objectId: 'o',
  materialId: 'm',
  unitId: 'u',
  qtyInput: '3',
  totalAmount: '1250000',
  buyerId: 'p1',
}

describe('purchasesRepo', () => {
  it('createPurchase: summa va miqdor satr; narxlar yuborilmaydi', async () => {
    fake.results.push({ data: raw, error: null })
    fake.people.push({ id: 'p1', full_name: 'Ali', role: 'haydovchi' })
    const saved = await createPurchase({ ...input, note: ' ', receiptPhotoPath: '' })
    expect(arg('insert')).toEqual({
      id: 'd1',
      company_id: 'c',
      object_id: 'o',
      material_id: 'm',
      unit_id: 'u',
      qty_input: '3',
      total_amount: '1250000',
      supplier_id: null,
      receipt_photo_path: null,
      note: null,
      buyer_id: 'p1',
    })
    expect(String(arg('select'))).toContain('price_per_base::text')
    expect(saved).toMatchObject({ material_name: 'Sement', base_unit: 'kg', buyer_name: 'Ali', alert_types: [] })
  })

  it('createPurchase: purchases_pkey 23505 (hint\'siz) — saqlangan qator qaytadi', async () => {
    fake.results.push({ data: null, error: { code: '23505', message: 'violates "purchases_pkey"', hint: null } })
    fake.results.push({ data: { ...raw, object_id: 'o', material_id: 'm', unit_id: 'u' }, error: null })
    fake.results.push({ data: [{ purchase_id: 'pu1', received_qty_base: '100', remaining_qty_base: '50', receipt_count: 1 }], error: null })
    fake.results.push({ data: [], error: null })
    const saved = await createPurchase(input)
    expect(saved.id).toBe('pu1')
    expect(saved.receipt).toMatchObject({ received_qty_base: '100', remaining_qty_base: '50' })
  })

  it('createPurchase: 23505, saqlangan xarid boshqa summa bilan — draft_conflict', async () => {
    fake.results.push({ data: null, error: { code: '23505', message: 'violates "purchases_pkey"', hint: null } })
    fake.results.push({ data: { ...raw, object_id: 'o', material_id: 'm', unit_id: 'u', total_amount: '999' }, error: null })
    fake.results.push({ data: [], error: null })
    fake.results.push({ data: [], error: null })
    await expect(createPurchase(input)).rejects.toMatchObject({ code: 'draft_conflict' })
  })

  it('createPurchase: 23505, saqlangan xarid boshqa sotuvchi, chek yoki izoh bilan — draft_conflict (round 4)', async () => {
    for (const diff of [{ supplier_id: 's-other' }, { receipt_fiscal_sign: 'FS-1' }, { note: 'boshqa' }]) {
      fake.results.push({ data: null, error: { code: '23505', message: 'violates "purchases_pkey"', hint: null } })
      fake.results.push({ data: { ...raw, object_id: 'o', material_id: 'm', unit_id: 'u', ...diff }, error: null })
      fake.results.push({ data: [], error: null })
      fake.results.push({ data: [], error: null })
      await expect(createPurchase(input)).rejects.toMatchObject({ code: 'draft_conflict' })
    }
  })

  it('createPurchase: hint\'li 23505 — xato', async () => {
    fake.results.push({ data: null, error: { code: '23505', message: 'x', hint: 'ops_photo_reused' } })
    await expect(createPurchase(input)).rejects.toMatchObject({ code: 'ops_photo_reused' })
  })

  it('listPurchases: qabul holati va ochiq alert turlari qo‘shiladi', async () => {
    fake.results.push({ data: [raw], error: null, count: 1 })
    fake.results.push({ data: [{ purchase_id: 'pu1', received_qty_base: '160', remaining_qty_base: '-10', receipt_count: 2 }], error: null })
    fake.results.push({ data: [{ purchase_id: 'pu1', type: 'xarid_qabul_farqi' }], error: null })
    const page = await listPurchases({ buyerId: 'p1' }, 0)
    expect(page.rows[0]?.receipt?.received_qty_base).toBe('160')
    expect(page.rows[0]?.alert_types).toEqual(['xarid_qabul_farqi'])
    expect(fake.calls).toContainEqual(['in', 'status', ['yangi', 'korildi']])
    expect(fake.calls).toContainEqual(['eq', 'buyer_id', 'p1'])
  })
})

describe('boshqa repo idempotentligi', () => {
  it('createMovement: purchaseId faqat kirimda yuboriladi', async () => {
    fake.results.push({ data: { id: 'mv1' }, error: null })
    await createMovement({ id: 'd', companyId: 'c', type: 'kirim', objectId: 'o', materialId: 'm', unitId: 'u', qtyInput: '1', purchaseId: 'pu1' })
    expect((arg('insert') as Record<string, unknown>).purchase_id).toBe('pu1')
    fake.calls.length = 0
    fake.results.push({ data: { id: 'mv2' }, error: null })
    await createMovement({ id: 'd', companyId: 'c', type: 'chiqim', objectId: 'o', materialId: 'm', unitId: 'u', qtyInput: '1', purchaseId: 'pu1' })
    expect(arg('insert')).not.toHaveProperty('purchase_id')
  })

  it('issueAdvance: cash_advances_pkey 23505 — saqlangan qator', async () => {
    fake.results.push({ data: null, error: { code: '23505', message: 'violates "cash_advances_pkey"', hint: null } })
    fake.results.push({ data: { id: 'ca1', amount: '500000', recipient_id: 'p1', created_by: null }, error: null })
    fake.people.push({ id: 'p1', full_name: 'Ali', role: 'haydovchi' })
    const saved = await issueAdvance({ id: 'ca1', companyId: 'c', recipientId: 'p1', amount: '500000' })
    expect(saved).toMatchObject({ id: 'ca1', recipient_name: 'Ali' })
  })

  it('createSupplier: supplier_duplicate — shu nomli mavjud sotuvchi qaytadi', async () => {
    fake.results.push({ data: null, error: { code: '23505', message: 'x', hint: 'supplier_duplicate' } })
    fake.results.push({ data: null, error: null })
    fake.results.push({ data: [{ id: 's1', name: 'Chilonzor  Bozori' }], error: null })
    const s = await createSupplier({ id: 'new', companyId: 'c', name: ' chilonzor bozori ' })
    expect(s.id).toBe('s1')
    expect((arg('insert') as Record<string, unknown>).name).toBe('chilonzor bozori')
  })
})

describe('sharh tuzatishlari (repo)', () => {
  it('checkPurchasePrice: RPC check_purchase_price, narx satr; noma’lum javob → ok', async () => {
    fake.results.push({ data: 'high', error: null })
    expect(await checkPurchasePrice('m1', '8333.3333')).toBe('high')
    expect(fake.calls).toContainEqual(['rpc', 'check_purchase_price', { p_material_id: 'm1', p_price_per_base: '8333.3333' }])
    fake.results.push({ data: 'weird', error: null })
    expect(await checkPurchasePrice('m1', '1')).toBe('ok')
  })

  it('listMyPurchases: buyer_id yoki created_by = men', async () => {
    fake.results.push({ data: [], error: null })
    await listMyPurchases('p1', 50)
    expect(fake.calls).toContainEqual(['or', 'buyer_id.eq.p1,created_by.eq.p1'])
  })

  it('listCashHistory: ikki manba birlashtirilib sana bo‘yicha tartiblanadi va umumiy chegara bilan kesiladi', async () => {
    const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString()
    const issued = Array.from({ length: CASH_HISTORY_LIMIT }, (_, i) => ({ id: 'a' + i, recipient_id: 'p', amount: '1', issued_at: day(2 * i) }))
    const spent = Array.from({ length: CASH_HISTORY_LIMIT }, (_, i) => ({ id: 's' + i, buyer_id: 'p', total_amount: '1', purchased_at: day(2 * i + 1) }))
    fake.results.push({ data: issued, error: null }, { data: spent, error: null }, { data: [], error: null })
    const rows = await listCashHistory({ includeDeleted: true })
    expect(rows).toHaveLength(CASH_HISTORY_LIMIT)
    // eng yangisi — oxirgi xarid (2*199+1 soat)
    expect(rows[0]?.id).toBe('s' + (CASH_HISTORY_LIMIT - 1))
    expect(rows[1]?.id).toBe('a' + (CASH_HISTORY_LIMIT - 1))
    // includeDeleted — ikkala jadvalda ham deleted_at filtri yo'q
    expect(fake.calls.filter((c) => c[0] === 'is')).toEqual([])
  })

  it('listCashHistory: odatda o‘chirilganlar to‘rtala manbada ham chiqarilmaydi', async () => {
    fake.results.push({ data: [], error: null }, { data: [], error: null }, { data: [], error: null }, { data: [], error: null })
    await listCashHistory({})
    expect(fake.calls.filter((c) => c[0] === 'is')).toEqual([
      ['is', 'deleted_at', null],
      ['is', 'deleted_at', null],
      ['is', 'deleted_at', null],
      ['is', 'deleted_at', null],
    ])
  })

  it('listCashHistory: podotchet ustaga to‘lovlar "sarflandi" (source = contractor), usta nomi bilan', async () => {
    fake.people.push({ id: 'p', full_name: 'Ali', role: 'prorab' })
    fake.results.push(
      { data: [], error: null },
      { data: [], error: null },
      { data: [], error: null },
      {
        data: [{ id: 'u1', payer_id: 'p', amount: '500000', paid_at: '2026-11-03T05:00:00Z', note: null, deleted_at: null, contractor: { name: 'Karim aka' }, object: { name: 'Obyekt A' } }],
        error: null,
      },
    )
    const rows = await listCashHistory({ profileId: 'p' })
    expect(fake.calls).toContainEqual(['from', 'contractor_payments'])
    expect(rows[0]).toMatchObject({ kind: 'spent', source: 'contractor', id: 'u1', amount: '500000', materialName: 'Karim aka', objectName: 'Obyekt A', profileName: 'Ali' })
  })

  it('listCashHistory: podotchet xarajatlar "sarflandi" (source = expense), tur nomi va to‘lovchi bilan', async () => {
    fake.people.push({ id: 'p', full_name: 'Ali', role: 'haydovchi' })
    fake.results.push(
      { data: [], error: null },
      { data: [{ id: 's1', buyer_id: 'p', total_amount: '100', purchased_at: '2026-11-01T05:00:00Z', material: { name: 'Sement' }, object: null }], error: null },
      {
        data: [{ id: 'e1', payer_id: 'p', amount: '41000', spent_at: '2026-11-02T05:00:00Z', note: null, deleted_at: null, category: { name: 'Oziq-ovqat' }, object: null }],
        error: null,
      },
    )
    const rows = await listCashHistory({ profileId: 'p' })
    expect(fake.calls).toContainEqual(['from', 'expenses'])
    expect(fake.calls).toContainEqual(['eq', 'payer_id', 'p'])
    expect(fake.calls.filter((c) => c[0] === 'eq' && c[1] === 'payment_source')).toHaveLength(3)
    expect(rows[0]).toMatchObject({ kind: 'spent', source: 'expense', id: 'e1', amount: '41000', materialName: 'Oziq-ovqat', profileName: 'Ali' })
    expect(rows[1]).toMatchObject({ kind: 'spent', source: 'purchase', id: 's1' })
  })

  it('closeAlert: sabab qirqiladi (500); bo‘sh — so‘rovsiz alert_close_note_required; closed_by yuborilmaydi', async () => {
    fake.results.push({ data: { id: 'a1' }, error: null })
    await closeAlert('a1', '  ' + 'x'.repeat(600))
    const row = arg('update') as Record<string, unknown>
    expect(row.status).toBe('yopildi')
    expect(String(row.close_note)).toHaveLength(500)
    expect(row).not.toHaveProperty('closed_by')
    fake.calls.length = 0
    const err = await closeAlert('a1', '   ').catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('alert_close_note_required')
    expect(fake.calls).toEqual([])
  })
})

describe('listAllPurchases — .in() bo‘laklari', () => {
  it('1000 xarid → qabul holati va alertlar 100 tadan, 10+10 so‘rov; count faqat 1-bo‘lakda; created_at <= boshlanish', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}`, created_at: '2026-10-01T00:00:00Z' }))
    fake.results.push({ data: rows, error: null, count: 1000 })
    for (let i = 0; i < 20; i++) fake.results.push({ data: [], error: null })
    fake.results.push({ data: [], error: null, count: null })
    const all = await listAllPurchases({})
    expect(all).toHaveLength(1000)
    const fromCalls = fake.calls.filter((c) => c[0] === 'from').map((c) => c[1])
    expect(fromCalls.filter((t) => t === 'purchase_receipts')).toHaveLength(10)
    expect(fromCalls.filter((t) => t === 'alerts')).toHaveLength(10)
    const ins = fake.calls.filter((c) => c[0] === 'in' && (c[1] === 'purchase_id' || c[1] === 'id'))
    expect(ins.every((c) => (c[2] as string[]).length === 100)).toBe(true)
    const selects = fake.calls.filter((c) => c[0] === 'select' && String(c[1]).includes('qty_input'))
    expect(selects[0]?.[2]).toEqual({ count: 'exact' })
    expect(selects[1]?.[2]).toBeUndefined()
    expect(fake.calls.some((c) => c[0] === 'lte' && c[1] === 'created_at')).toBe(true)
  })
})
