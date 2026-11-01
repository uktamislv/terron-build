// Audit 4 (veb panel): super_admin boshqa firmada — xaridor/to'lovchi majburiy, yetim sotuvchi yo'q; faol firma
// belgisi va yig'ilgan menyudagi tanlagich; firma almashganda URL id filtrlari; yangi firmaga ishonish;
// so'rovlar — smeta holati xatosi va bo'sh oxirgi sahifa.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import * as authRepo from '@/data/authRepo'
import * as companiesRepo from '@/data/companiesRepo'
import { getCompanyScope, setCompanyScope } from '@/data/companyScope'
import * as expenseCategoriesRepo from '@/data/expenseCategoriesRepo'
import * as expensesRepo from '@/data/expensesRepo'
import * as materialsRepo from '@/data/materialsRepo'
import * as normsRepo from '@/data/normsRepo'
import * as objectsRepo from '@/data/objectsRepo'
import * as purchasesRepo from '@/data/purchasesRepo'
import * as requestsRepo from '@/data/requestsRepo'
import * as suppliersRepo from '@/data/suppliersRepo'
import { toRepoError } from '@/data/errors'
import type { ExpenseCategory, MaterialRequest, NormUsage } from '@/data/types'
import type { Role } from '@/domain/roles'
import { t } from '@/i18n'
import { activeCompanyStorageKey } from '@/auth/activeCompany'
import { routes } from '@/routes'
import { COMPANY_ID, makeMaterial, makeObject, makeProfile, makeUnit } from '@/test/fixtures'

const OTHER_ID = '00000000-0000-0000-0000-00000000c002'

vi.mock('@/data/systemRepo', () => ({ isConfigured: () => true, getSystemStatus: () => ({ supabaseConfigured: true }) }))
vi.mock('@/data/authRepo', () => ({
  getSession: vi.fn(async () => ({ userId: 'u-admin', email: 'admin@firma.uz', mustChangePassword: false })),
  onAuthChange: vi.fn(() => () => undefined),
  getMyProfile: vi.fn(),
  signOut: vi.fn(async () => undefined),
  signInWithPassword: vi.fn(),
  telegramSignIn: vi.fn(),
  clearLocalSession: vi.fn(async () => undefined),
  changePassword: vi.fn(),
  MIN_PASSWORD_LENGTH: 8,
}))
vi.mock('@/data/companiesRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/companiesRepo')>()),
  listCompanies: vi.fn(),
  createCompany: vi.fn(),
  getCompanyName: vi.fn(async () => 'Firma A'),
  getCompanySettings: vi.fn(async () => (await import('@/data/companiesRepo')).DEFAULT_COMPANY_SETTINGS),
}))
vi.mock('@/data/objectsRepo', () => ({ listObjects: vi.fn() }))
vi.mock('@/data/materialsRepo', async (orig) => ({ ...(await orig<typeof import('@/data/materialsRepo')>()), listMaterials: vi.fn() }))
vi.mock('@/data/profilesRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/profilesRepo')>()),
  getProfile: vi.fn(),
  listProfiles: vi.fn(async () => []),
}))
vi.mock('@/data/profileDirectory', async (orig) => {
  const people = () => [makeProfile('haydovchi', { id: 'p-hay', full_name: 'Ali haydovchi', company_id: OTHER_ID })]
  return { ...(await orig<typeof import('@/data/profileDirectory')>()), listDirectory: vi.fn(async () => people()), listActiveDirectory: vi.fn(async () => people()) }
})
vi.mock('@/data/purchasesRepo', () => ({
  listPurchases: vi.fn(async () => ({ rows: [], total: 0 })),
  listAllPurchases: vi.fn(async () => []),
  listMyPurchases: vi.fn(async () => []),
  createPurchase: vi.fn(),
  checkPurchasePrice: vi.fn(async () => 'ok'),
  PURCHASES_PAGE_SIZE: 50,
}))
vi.mock('@/data/suppliersRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/suppliersRepo')>()),
  listSuppliers: vi.fn(async () => []),
  createSupplier: vi.fn(),
}))
vi.mock('@/data/expenseCategoriesRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/expenseCategoriesRepo')>()),
  listExpenseCategories: vi.fn(),
}))
vi.mock('@/data/expensesRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/expensesRepo')>()),
  listExpenses: vi.fn(async () => ({ rows: [], total: 0 })),
  listMyExpenses: vi.fn(async () => []),
  getMyExpenseCategoryUsage: vi.fn(async () => []),
  createExpense: vi.fn(),
}))
vi.mock('@/data/requestsRepo', () => ({
  REQUESTS_PAGE_SIZE: 2,
  DECISION_NOTE_MAX: 500,
  listRequests: vi.fn(),
  listAllRequests: vi.fn(async () => []),
  listApprovedRequests: vi.fn(async () => []),
  approveRequest: vi.fn(async () => undefined),
  rejectRequest: vi.fn(async () => undefined),
  markRequestPurchased: vi.fn(async () => undefined),
}))
vi.mock('@/data/normsRepo', () => ({ listNormUsage: vi.fn(async () => []), getNormUsage: vi.fn() }))
vi.mock('@/data/movementsRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/movementsRepo')>()),
  listMovements: vi.fn(async () => ({ rows: [], total: 0 })),
}))
vi.mock('@/data/stockRepo', () => ({ listStock: vi.fn(async () => []), listAllStock: vi.fn(async () => []), getStock: vi.fn() }))
vi.mock('@/data/alertsRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/alertsRepo')>()),
  listAlerts: vi.fn(async () => ({ rows: [], total: 0 })),
}))
vi.mock('@/data/photosRepo', async (orig) => ({ ...(await orig<typeof import('@/data/photosRepo')>()), signedPhotoUrl: vi.fn(), uploadPhoto: vi.fn() }))
vi.mock('@/data/functions', () => ({ requestPhotoHash: vi.fn(async () => null), invokeFunction: vi.fn() }))

const tc = t.companies
const ta = t.purchases.addForm
const te = t.expenses
const tp = t.requestsPage

const COMPANIES = [
  { id: COMPANY_ID, name: 'Firma A', is_active: true, created_at: '2026-10-01T00:00:00Z' },
  { id: OTHER_ID, name: 'Firma B', is_active: true, created_at: '2026-10-05T00:00:00Z' },
]

function open(role: Role, path: string) {
  vi.mocked(authRepo.getMyProfile).mockResolvedValue(makeProfile(role))
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

const otherObject = { ...makeObject('o-b', 'Obyekt B'), company_id: OTHER_ID }
const otherSement = { ...makeMaterial('m-sem', 'Sement', 'kg', { units: [makeUnit('u-qop', 'm-sem', 'qop', '50')] }), company_id: OTHER_ID }

function category(id: string, name: string): ExpenseCategory {
  return {
    id,
    company_id: OTHER_ID,
    name,
    monthly_limit: null,
    photo_required: false,
    is_active: true,
    sort_order: 1,
    created_by: null,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
  } as ExpenseCategory
}

function req(id: string, overrides: Partial<MaterialRequest> = {}): MaterialRequest {
  return {
    id,
    company_id: COMPANY_ID,
    object_id: 'o-a',
    material_id: 'm-sem',
    unit_id: 'm-sem-base',
    qty_input: '600',
    unit_input: 'kg',
    unit_variant: null,
    qty_base: '600',
    status: 'kutilmoqda',
    needed_by: null,
    decided_by: null,
    decided_at: null,
    decision_note: null,
    purchase_id: null,
    note: null,
    created_by: 'p-prorab',
    created_at: '2026-10-25T05:00:00Z',
    deleted_at: null,
    object_name: 'Obyekt A',
    material_name: 'Sement',
    base_unit: 'kg',
    created_by_name: 'Test prorab',
    decided_by_name: null,
    ...overrides,
  }
}

const norm: NormUsage = {
  company_id: COMPANY_ID,
  object_id: 'o-a',
  material_id: 'm-sem',
  estimate_id: 'e1',
  norm_qty_base: '1000',
  allowed_qty_base: '1050',
  consumed_qty_base: '250',
  delivered_qty_base: '0',
  requested_open_qty_base: '600',
  remaining_qty_base: '800',
  usage_pct: '23.8',
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  setCompanyScope(null)
  vi.mocked(companiesRepo.listCompanies).mockResolvedValue(COMPANIES)
  vi.mocked(objectsRepo.listObjects).mockImplementation(async () => [makeObject('o-a', 'Obyekt A'), otherObject])
  vi.mocked(materialsRepo.listMaterials).mockImplementation(async () => [makeMaterial('m-a', 'Material A', 'kg'), otherSement])
  vi.mocked(expenseCategoriesRepo.listExpenseCategories).mockResolvedValue([category('k-fuel', 'Yoqilg‘i')])
  vi.mocked(normsRepo.listNormUsage).mockResolvedValue([norm])
})

afterAll(() => setCompanyScope(null))

describe('W2 — super_admin boshqa firmada: xaridor / to‘lovchi majburiy', () => {
  it('xarid: "Men" yo‘q, xaridorsiz saqlanmaydi va yangi sotuvchi yaratilmaydi; tanlangach — sotuvchi, keyin xarid', async () => {
    window.localStorage.setItem('terron.activeCompany:p-super_admin', OTHER_ID)
    vi.mocked(suppliersRepo.createSupplier).mockResolvedValue({ id: 's-new', company_id: OTHER_ID, name: 'Yangi bozor', phone: null, note: null, created_at: '', deleted_at: null } as never)
    vi.mocked(purchasesRepo.createPurchase).mockResolvedValue({ id: 'pu-new', material_name: 'Sement' } as never)
    open('super_admin', '/purchases')
    fireEvent.click(await screen.findByRole('button', { name: t.purchases.add }))
    const dialog = within(await screen.findByRole('dialog', { name: ta.title }))
    await dialog.findByRole('group', { name: t.tg.movement.material })
    fireEvent.click(dialog.getByRole('button', { name: /Sement/ }))
    fireEvent.click(dialog.getByRole('button', { name: 'qop' }))
    fireEvent.change(dialog.getByLabelText(t.tg.movement.qty), { target: { value: '3' } })
    fireEvent.change(dialog.getByLabelText(t.tg.purchase.sum), { target: { value: '1250000' } })
    fireEvent.change(dialog.getByLabelText(ta.supplier), { target: { value: '__new' } })
    fireEvent.change(dialog.getByLabelText(t.tg.purchase.supplierName), { target: { value: 'Yangi bozor' } })

    const buyer = await dialog.findByLabelText(ta.buyer)
    expect(within(buyer).getByRole('option', { name: ta.buyerChoose })).toBeInTheDocument()
    expect(within(buyer).queryByRole('option', { name: ta.buyerMe })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: t.common.save }))
    expect(await dialog.findByText(ta.errors.buyer)).toBeInTheDocument()
    expect(suppliersRepo.createSupplier).not.toHaveBeenCalled()
    expect(purchasesRepo.createPurchase).not.toHaveBeenCalled()

    fireEvent.change(buyer, { target: { value: 'p-hay' } })
    expect(dialog.queryByText(ta.errors.buyer)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: t.common.save }))
    await waitFor(() => expect(purchasesRepo.createPurchase).toHaveBeenCalledTimes(1))
    expect(suppliersRepo.createSupplier).toHaveBeenCalledWith(expect.objectContaining({ companyId: OTHER_ID, name: 'Yangi bozor' }))
    expect(vi.mocked(purchasesRepo.createPurchase).mock.calls[0]?.[0]).toMatchObject({ companyId: OTHER_ID, buyerId: 'p-hay', supplierId: 's-new' })
  })

  it('xarid: 23503 (tashqi kalit) — tushunarli matn', async () => {
    window.localStorage.setItem('terron.activeCompany:p-super_admin', OTHER_ID)
    vi.mocked(purchasesRepo.createPurchase).mockRejectedValue(toRepoError({ code: '23503', message: 'violates foreign key constraint' }))
    open('super_admin', '/purchases')
    fireEvent.click(await screen.findByRole('button', { name: t.purchases.add }))
    const dialog = within(await screen.findByRole('dialog', { name: ta.title }))
    await dialog.findByRole('group', { name: t.tg.movement.material })
    fireEvent.click(dialog.getByRole('button', { name: /Sement/ }))
    fireEvent.click(dialog.getByRole('button', { name: 'qop' }))
    fireEvent.change(dialog.getByLabelText(t.tg.movement.qty), { target: { value: '3' } })
    fireEvent.change(dialog.getByLabelText(t.tg.purchase.sum), { target: { value: '1250000' } })
    fireEvent.change(await dialog.findByLabelText(ta.buyer), { target: { value: 'p-hay' } })
    fireEvent.click(screen.getByRole('button', { name: t.common.save }))
    expect(await dialog.findByText(t.errors.reference_invalid)).toBeInTheDocument()
  })

  it('xarajat: "Men" yo‘q, to‘lovchisiz saqlanmaydi', async () => {
    window.localStorage.setItem('terron.activeCompany:p-super_admin', OTHER_ID)
    vi.mocked(expensesRepo.createExpense).mockResolvedValue({ id: 'e1' } as never)
    open('super_admin', '/purchases?tab=expenses')
    fireEvent.click(await screen.findByRole('button', { name: te.add }))
    const dialog = await screen.findByRole('dialog', { name: te.addTitle })
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Yoqilg‘i' }))
    fireEvent.change(within(dialog).getByLabelText(te.amount), { target: { value: '30000' } })
    const payer = within(dialog).getByRole('combobox', { name: te.payer })
    expect(within(payer).getByRole('option', { name: te.payerChoose })).toBeInTheDocument()
    expect(within(payer).queryByRole('option', { name: te.payerMe })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    expect(await within(dialog).findByText(te.payerRequired)).toBeInTheDocument()
    expect(expensesRepo.createExpense).not.toHaveBeenCalled()
    fireEvent.change(payer, { target: { value: 'p-hay' } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    await waitFor(() => expect(expensesRepo.createExpense).toHaveBeenCalledTimes(1))
    expect(vi.mocked(expensesRepo.createExpense).mock.calls[0]?.[0]).toMatchObject({ companyId: OTHER_ID, payerId: 'p-hay' })
  })

  it('o‘z firmasi: "Men" bor (super_admin)', async () => {
    open('super_admin', '/purchases')
    fireEvent.click(await screen.findByRole('button', { name: t.purchases.add }))
    const dialog = within(await screen.findByRole('dialog', { name: ta.title }))
    const buyer = await dialog.findByLabelText(ta.buyer)
    expect(within(buyer).getByRole('option', { name: ta.buyerMe })).toBeInTheDocument()
  })
})

describe('W4/W5/W6 — faol firma (super_admin)', () => {
  it('kontent tepasida faol firma nomi; boshqa firmaga o‘tilsa — "Boshqa firma ko‘rilmoqda"', async () => {
    open('super_admin', '/materials')
    const bar = await screen.findByTestId('active-company-bar')
    await waitFor(() => expect(bar).toHaveTextContent('Firma A'))
    expect(bar).toHaveTextContent(tc.ownCompany)
    fireEvent.change(await screen.findByLabelText(tc.switcher), { target: { value: OTHER_ID } })
    await waitFor(() => expect(screen.getByTestId('active-company-bar')).toHaveTextContent(tc.otherCompany('Firma B')))
  })

  it('yig‘ilgan menyu (1024–1279): belgi tugma → ro‘yxat → firma tanlanadi', async () => {
    open('super_admin', '/materials')
    const trigger = await screen.findByRole('button', { name: tc.switcherOpen('Firma A') })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(trigger)
    const menu = await screen.findByRole('menu', { name: tc.switcher })
    expect(within(menu).getByRole('menuitemradio', { name: 'Firma A' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Firma B' }))
    await waitFor(() => expect(getCompanyScope()).toBe(OTHER_ID))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('admin: belgi ham, tanlagich ham yo‘q', async () => {
    open('admin', '/materials')
    await screen.findByRole('heading', { name: t.materials.title })
    expect(screen.queryByTestId('active-company-bar')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: tc.switcherOpen('Firma A') })).not.toBeInTheDocument()
  })

  it('firma almashganda URL’dagi id filtrlari (obyekt, material) olib tashlanadi, holat qoladi', async () => {
    vi.mocked(requestsRepo.listRequests).mockResolvedValue({ rows: [], total: 0 })
    const router = open('super_admin', `/requests?status=all&object=${'1'.repeat(8)}-1111-4111-8111-111111111111&material=m`)
    await screen.findByRole('heading', { name: tp.title })
    fireEvent.change(await screen.findByLabelText(tc.switcher), { target: { value: OTHER_ID } })
    await waitFor(() => expect(router.state.location.search).toBe('?status=all'))
    await waitFor(() => expect(requestsRepo.listRequests).toHaveBeenLastCalledWith(expect.objectContaining({ objectId: undefined }), 0))
    expect(getCompanyScope()).toBe(OTHER_ID)
  })

  it('yuklanishda saqlangan firma ro‘yxatda yo‘q → o‘z firmasi: havola parametrlari saqlanadi', async () => {
    vi.mocked(requestsRepo.listRequests).mockResolvedValue({ rows: [], total: 0 })
    window.localStorage.setItem(activeCompanyStorageKey('p-super_admin'), 'c-ochirilgan')
    const objectId = `${'1'.repeat(8)}-1111-4111-8111-111111111111`
    const materialId = `${'2'.repeat(8)}-2222-4222-8222-222222222222`
    const search = `?status=all&object=${objectId}&material=${materialId}`
    const router = open('super_admin', `/requests${search}`)
    await screen.findByRole('heading', { name: tp.title })
    // Ro'yxat yuklangach saqlangan id rad etiladi — o'z firmasi
    await waitFor(() => expect(getCompanyScope()).toBe(COMPANY_ID))
    await waitFor(() =>
      expect(requestsRepo.listRequests).toHaveBeenLastCalledWith(expect.objectContaining({ objectId, materialId }), 0),
    )
    expect(router.state.location.search).toBe(search)
  })

  it('yangi firma: ro‘yxat hali qayta yuklanmagan bo‘lsa ham "Firmaga o‘tish" o‘z firmasiga qaytmaydi', async () => {
    vi.mocked(companiesRepo.createCompany).mockResolvedValue({ companyId: 'c-new', adminProfileId: 'p-new' })
    const router = open('super_admin', '/companies')
    await screen.findAllByTestId('company-row')
    fireEvent.click(screen.getByRole('button', { name: tc.add }))
    const dialog = within(await screen.findByRole('dialog', { name: tc.addTitle }))
    fireEvent.change(dialog.getByLabelText(tc.name), { target: { value: 'Yangi qurilish' } })
    fireEvent.change(dialog.getByLabelText(tc.adminName), { target: { value: 'Yangi admin' } })
    fireEvent.change(dialog.getByLabelText(tc.adminPhone), { target: { value: '90 111 22 33' } })
    // Keyingi ro'yxat so'rovlari javob bermayapti (sekin tarmoq) — yangi firma ro'yxatda hali yo'q
    vi.mocked(companiesRepo.listCompanies).mockImplementation(() => new Promise(() => undefined))
    fireEvent.click(dialog.getByRole('button', { name: t.common.save }))
    const created = await screen.findByTestId('company-created')
    fireEvent.click(within(created).getByRole('button', { name: tc.openUsers }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/users'))
    await waitFor(() => expect(getCompanyScope()).toBe('c-new'))
    expect(screen.getByTestId('active-company-bar')).toHaveTextContent(tc.unknownCompany)
  })

  it('firmalar ro‘yxati yuklanmasa — xato va qayta urinish', async () => {
    vi.mocked(companiesRepo.listCompanies).mockRejectedValue(toRepoError({ code: '42501' }))
    open('super_admin', '/materials')
    const bar = await screen.findByTestId('active-company-bar')
    expect(await within(bar).findByText(tc.listError)).toBeInTheDocument()
    vi.mocked(companiesRepo.listCompanies).mockResolvedValue(COMPANIES)
    fireEvent.click(within(bar).getByRole('button', { name: t.common.retry }))
    await waitFor(() => expect(within(screen.getByTestId('active-company-bar')).queryByText(tc.listError)).not.toBeInTheDocument())
    expect(screen.getByTestId('active-company-bar')).toHaveTextContent('Firma A')
  })
})

describe('W3/W7/W8 — so‘rovlar sahifasi', () => {
  it('normalar — sahifadagi obyektlarning barcha qatorlari (material filtrisiz)', async () => {
    vi.mocked(requestsRepo.listRequests).mockResolvedValue({ rows: [req('r1'), req('r2', { material_id: 'm-qum' })], total: 2 })
    open('admin', '/requests')
    await screen.findAllByTestId('request-row')
    await waitFor(() => expect(normsRepo.listNormUsage).toHaveBeenCalledWith({ objectIds: ['o-a'] }))
  })

  it('obyekt smetasida so‘ralgan material yo‘q — "Smetada yo‘q" (joriy smeta yo‘q emas)', async () => {
    // Obyekt smetasida faqat sement bor; so'rov — qum
    vi.mocked(requestsRepo.listRequests).mockResolvedValue({ rows: [req('r1', { material_id: 'm-qum', material_name: 'Qum' })], total: 1 })
    open('admin', '/requests')
    const [row] = await screen.findAllByTestId('request-row')
    expect(await within(row as HTMLElement).findByText(tp.notInEstimate)).toBeInTheDocument()
    expect(within(row as HTMLElement).queryByText(tp.noEstimate)).not.toBeInTheDocument()
  })

  it('smeta holati xatosi — "—" va qayta urinish (ro‘yxat ko‘rsatiladi)', async () => {
    vi.mocked(requestsRepo.listRequests).mockResolvedValue({ rows: [req('r1')], total: 1 })
    vi.mocked(normsRepo.listNormUsage).mockRejectedValueOnce(toRepoError({ code: '42501' }))
    open('admin', '/requests')
    const [row] = await screen.findAllByTestId('request-row')
    await waitFor(() => expect(within(row as HTMLElement).getByTestId('norm-unavailable')).toHaveTextContent('—'))
    expect(screen.getByText(tp.normsError)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: t.common.retry }))
    await waitFor(() => expect(within(screen.getAllByTestId('request-row')[0] as HTMLElement).getByTestId('norm-left')).toBeInTheDocument())
    expect(screen.queryByText(tp.normsError)).not.toBeInTheDocument()
  })

  it('oxirgi sahifadagi oxirgi qator tasdiqlansa — oldingi sahifaga qaytadi (bo‘sh sahifa emas)', async () => {
    const page0 = { rows: [req('r1'), req('r2')], total: 3 }
    let page1 = { rows: [req('r3')], total: 3 }
    vi.mocked(requestsRepo.listRequests).mockImplementation(async (_f, page) => (page === 1 ? page1 : page0))
    open('admin', '/requests')
    await screen.findAllByTestId('request-row')
    fireEvent.click(screen.getByRole('button', { name: t.ombor.next }))
    await waitFor(() => expect(requestsRepo.listRequests).toHaveBeenLastCalledWith(expect.anything(), 1))
    const [last] = await screen.findAllByTestId('request-row')
    await waitFor(() => expect(within(last as HTMLElement).getByText('Sement')).toBeInTheDocument())
    page1 = { rows: [], total: 2 }
    vi.mocked(requestsRepo.approveRequest).mockImplementation(async () => {
      page0.total = 2
    })
    fireEvent.click(within(screen.getAllByTestId('request-row')[0] as HTMLElement).getByRole('button', { name: tp.approve }))
    await waitFor(() => expect(requestsRepo.approveRequest).toHaveBeenCalledWith('r3'))
    await waitFor(() => expect(requestsRepo.listRequests).toHaveBeenLastCalledWith(expect.anything(), 0))
    expect(await screen.findAllByTestId('request-row')).toHaveLength(2)
  })
})
