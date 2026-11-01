// Audit 4 — veb sof funksiyalari: super_admin boshqa firmada xaridor majburiy, yangi tanlangan firmaga
// ishonish, firma almashganda URL id filtrlarini tozalash.
import { resolveActiveCompany } from '@/auth/activeCompany'
import type { CompanyRow } from '@/data/companiesRepo'
import { emptyPurchaseForm, validateAddPurchase, type AddPurchaseForm } from './purchases/addPurchaseForm'
import { COMPANY_SCOPED_PARAMS, stripCompanyScopedParams } from './urlFilters'

const NOW = '2026-11-10T07:00:00Z'

function filled(extra: Partial<AddPurchaseForm> = {}): AddPurchaseForm {
  return { ...emptyPurchaseForm('2026-11-10'), objectId: 'o1', materialId: 'm1', unitId: 'u1', qty: '5', total: '100 000', ...extra }
}

describe('validateAddPurchase — xaridor (super_admin boshqa firmada)', () => {
  it('o‘z firmasi: xaridor bo‘sh — "Men", xato yo‘q', () => {
    expect(validateAddPurchase(filled(), { nowIso: NOW, isAdmin: true }).ok).toBe(true)
    expect(validateAddPurchase(filled(), { nowIso: NOW, isAdmin: true, buyerRequired: false }).ok).toBe(true)
  })

  it('boshqa firma: xaridor majburiy', () => {
    const r = validateAddPurchase(filled(), { nowIso: NOW, isAdmin: true, buyerRequired: true })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors).toEqual({ buyer: 'required' })
    expect(validateAddPurchase(filled({ buyerId: 'p2' }), { nowIso: NOW, isAdmin: true, buyerRequired: true }).ok).toBe(true)
  })

  it('xaridor xatosi boshqa xatolar bilan birga — yangi sotuvchi yaratilmaydi (tekshiruv avval)', () => {
    const r = validateAddPurchase(filled({ supplierMode: 'new', supplierName: 'Ali aka', total: '' }), {
      nowIso: NOW,
      isAdmin: true,
      buyerRequired: true,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors).toEqual({ total: 'required', buyer: 'required' })
  })
})

const company = (id: string): CompanyRow => ({ id, name: id, is_active: true }) as unknown as CompanyRow

describe('resolveActiveCompany — hozirgina tanlangan firma', () => {
  it('ro‘yxatda yo‘q, lekin hozirgina tanlangan (yangi firma) — ishoniladi', () => {
    expect(resolveActiveCompany('new', 'own', [company('own'), company('c2')], 'new')).toBe('new')
  })
  it('ishonch boshqa id uchun yoki yo‘q — ro‘yxatda yo‘q bo‘lsa o‘z firmasi', () => {
    expect(resolveActiveCompany('new', 'own', [company('own')], 'other')).toBe('own')
    expect(resolveActiveCompany('new', 'own', [company('own')], null)).toBe('own')
    expect(resolveActiveCompany('new', 'own', [company('own')])).toBe('own')
  })
  it('ro‘yxat yuklanmagan yoki firma bor — tanlangani', () => {
    expect(resolveActiveCompany('c2', 'own', null)).toBe('c2')
    expect(resolveActiveCompany('c2', 'own', [company('c2')], null)).toBe('c2')
    expect(resolveActiveCompany(null, 'own', [company('c2')], 'c2')).toBe('own')
  })
})

describe('stripCompanyScopedParams — firma almashganda', () => {
  it('id filtrlari olib tashlanadi, qolganlari (tab, sana, holat) qoladi', () => {
    const p = new URLSearchParams('tab=expenses&object=o1&material=m1&category=c1&expense=e1&from=2026-11-01&status=all')
    expect(stripCompanyScopedParams(p)?.toString()).toBe('tab=expenses&from=2026-11-01&status=all')
  })
  it('barcha firmaga bog‘liq kalitlar', () => {
    const p = new URLSearchParams(COMPANY_SCOPED_PARAMS.map((k) => `${k}=x`).join('&'))
    expect(stripCompanyScopedParams(p)?.toString()).toBe('')
    expect(COMPANY_SCOPED_PARAMS).toEqual(
      expect.arrayContaining(['object', 'material', 'category', 'record', 'expense', 'purchase']),
    )
  })
  it('tozalanadigan narsa yo‘q — null (URL o‘zgarmaydi); asl obyekt o‘zgarmaydi', () => {
    expect(stripCompanyScopedParams(new URLSearchParams('tab=suppliers&from=2026-11-01'))).toBeNull()
    const p = new URLSearchParams('object=o1')
    stripCompanyScopedParams(p)
    expect(p.get('object')).toBe('o1')
  })
})
