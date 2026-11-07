import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import * as authRepo from '@/data/authRepo'
import * as cashRepo from '@/data/cashRepo'
import * as companiesRepo from '@/data/companiesRepo'
import * as contractorsRepo from '@/data/contractorsRepo'
import * as correctionsRepo from '@/data/correctionsRepo'
import { RepoError } from '@/data/errors'
import * as functions from '@/data/functions'
import { t } from '@/i18n'
import { formatSum as fmtSum } from '@/lib/format'
import { routes } from '@/routes'
import {
  AG_ELEKTR,
  AG_GISHT,
  AG_SUVOQ,
  CT_BRIGADA,
  CT_KARIM,
  makeAcceptance,
  makeAgreement,
  makeBalance,
  makeContractor,
  makePayment,
} from '@/test/contractorFixtures'
import { COMPANY_ID, makeProfile } from '@/test/fixtures'

vi.mock('@/data/systemRepo', () => ({ isConfigured: () => true, getSystemStatus: () => ({ supabaseConfigured: true }) }))
vi.mock('@/data/authRepo', () => ({
  getSession: vi.fn(async () => ({ userId: 'u1', email: null, mustChangePassword: false })),
  onAuthChange: vi.fn(() => () => undefined),
  getMyProfile: vi.fn(),
  signOut: vi.fn(async () => undefined),
  signInWithPassword: vi.fn(),
  telegramSignIn: vi.fn(async () => 'ok'),
  clearLocalSession: vi.fn(async () => undefined),
}))
vi.mock('@/tg/telegram', () => ({
  isInsideTelegram: () => true,
  getWebApp: () => null,
  getInitData: () => 'init',
  requestContact: vi.fn(),
  botLink: () => 'https://t.me/x',
  initTelegram: vi.fn(),
  stripLaunchParamsFromUrl: vi.fn(),
  haptic: { tap: vi.fn(), success: vi.fn(), error: vi.fn(), select: vi.fn() },
}))
vi.mock('@/data/objectsRepo', () => ({ listObjects: vi.fn(async () => []) }))
vi.mock('@/data/materialsRepo', async (orig) => ({ ...(await orig<typeof import('@/data/materialsRepo')>()), listMaterials: vi.fn(async () => []) }))
vi.mock('@/data/usageRepo', () => ({ getMyMaterialUsage: vi.fn(async () => []) }))
vi.mock('@/data/companiesRepo', async (orig) => ({ ...(await orig<typeof import('@/data/companiesRepo')>()), getCompanySettings: vi.fn() }))
vi.mock('@/data/cashRepo', async (orig) => ({ ...(await orig<typeof import('@/data/cashRepo')>()), getMyBalance: vi.fn(), listMyAdvances: vi.fn(async () => []) }))
vi.mock('@/data/purchasesRepo', () => ({ listMyPurchases: vi.fn(async () => []) }))
vi.mock('@/data/expensesRepo', () => ({ listMyExpenses: vi.fn(async () => []) }))
vi.mock('@/data/requestsRepo', () => ({ listMyRequests: vi.fn(async () => []), countPendingRequests: vi.fn(async () => 0) }))
vi.mock('@/data/movementsRepo', () => ({ listMyMovements: vi.fn(async () => []), listMyMovementsSince: vi.fn(async () => []) }))
vi.mock('@/data/openPurchasesRepo', () => ({ listMyOpenPurchases: vi.fn(async () => []) }))
vi.mock('@/data/transfersRepo', async (orig) => ({ ...(await orig<typeof import('@/data/transfersRepo')>()), listMyTransfers: vi.fn(async () => []) }))
vi.mock('@/data/inventoryRepo', () => ({ listCounts: vi.fn(async () => ({ rows: [], total: 0 })) }))
vi.mock('@/data/bugReportsRepo', async (orig) => ({ ...(await orig<typeof import('@/data/bugReportsRepo')>()), listMyBugReports: vi.fn(async () => []) }))
vi.mock('@/data/alertsRepo', async (orig) => ({ ...(await orig<typeof import('@/data/alertsRepo')>()), listSiteAlerts: vi.fn(async () => []) }))
vi.mock('@/data/forecastRepo', () => ({ getStockForecast: vi.fn(async () => []) }))
vi.mock('@/data/profilesRepo', async (orig) => ({ ...(await orig<typeof import('@/data/profilesRepo')>()), setMyNotifyWorkflow: vi.fn(async () => undefined) }))
vi.mock('@/data/functions', async (orig) => ({ ...(await orig<typeof import('@/data/functions')>()), requestPhotoHash: vi.fn(async () => null) }))
vi.mock('@/data/correctionsRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/correctionsRepo')>()),
  correctEntry: vi.fn(async () => undefined),
  cancelOwnEntry: vi.fn(async () => undefined),
}))
vi.mock('@/data/contractorsRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/contractorsRepo')>()),
  listAgreements: vi.fn(),
  listContractors: vi.fn(),
  listContractorBalances: vi.fn(),
  listWorkAcceptances: vi.fn(),
  listMyWorkAcceptances: vi.fn(async () => []),
  listMyContractorPayments: vi.fn(async () => []),
  createWorkAcceptance: vi.fn(),
  getWorkAcceptanceById: vi.fn(),
  createContractorPayment: vi.fn(),
  getContractorPaymentById: vi.fn(),
}))

const tc = t.contractors
const formatSum = (v: string) => fmtSum(v).replace(/\s/g, ' ')

function open(path: string, role: 'prorab' | 'admin' = 'prorab') {
  vi.mocked(authRepo.getMyProfile).mockResolvedValue(makeProfile(role))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

function tile(name: string): HTMLElement {
  const el = screen.getAllByTestId('contractor-tile').find((x) => x.textContent?.includes(name))
  if (!el) throw new Error(`plitka topilmadi: ${name}`)
  return el
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  vi.mocked(companiesRepo.getCompanySettings).mockResolvedValue({ ...companiesRepo.DEFAULT_COMPANY_SETTINGS })
  vi.mocked(cashRepo.getMyBalance).mockResolvedValue({ ...cashRepo.emptyBalance(COMPANY_ID, 'p-prorab'), balance: '2000000' })
  vi.mocked(contractorsRepo.listContractors).mockResolvedValue([
    makeContractor(CT_KARIM, 'Karim aka'),
    makeContractor(CT_BRIGADA, 'Suvoqchilar brigadasi', { kind: 'brigada' }),
  ])
  vi.mocked(contractorsRepo.listAgreements).mockResolvedValue([
    makeAgreement(AG_GISHT, CT_KARIM, 'o-a', { contractor_name: 'Karim aka' }),
    makeAgreement(AG_SUVOQ, CT_BRIGADA, 'o-a', { work_name: 'Suvoq', unit: 'm²', rate: '30000.00', planned_qty: null }),
    makeAgreement(AG_ELEKTR, CT_BRIGADA, 'o-a', { work_name: 'Shpaklyovka', unit: 'm²', rate: '25000.00', planned_qty: null }),
  ])
  vi.mocked(contractorsRepo.listWorkAcceptances).mockResolvedValue([makeAcceptance({ qty: '12.000000', created_at: '2026-11-01T00:00:00Z' })])
  vi.mocked(contractorsRepo.listContractorBalances).mockResolvedValue([makeBalance(CT_KARIM, 'o-a', '1020000.00', '500000.00', '520000.00')])
  vi.mocked(contractorsRepo.createWorkAcceptance).mockImplementation(async (input) =>
    makeAcceptance({ id: input.id, qty: input.qty, amount: '850000.00' }),
  )
  vi.mocked(contractorsRepo.createContractorPayment).mockImplementation(async (input) => makePayment({ id: input.id, amount: input.amount }))
})

describe('/tg/work — "Ish qabul"', () => {
  it('usta → (bitta kelishuv avtomatik) → hajm → summa va reja qoldig‘i → Saqlash: 3 bosish', async () => {
    open('/tg/work')
    fireEvent.click(await waitFor(() => tile('Karim aka')))
    const qty = screen.getByLabelText(tc.qty)
    expect(qty).toHaveAttribute('inputmode', 'decimal')
    fireEvent.change(qty, { target: { value: '10' } })
    const preview = screen.getByTestId('work-preview')
    expect(preview).toHaveTextContent('850 000')
    // Reja 100, qabul qilingan 12, shu qabul 10 → 78 qoldi
    await waitFor(() => expect(screen.getByTestId('work-plan')).toHaveTextContent(tc.planRemaining('78 m³')))
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    await waitFor(() => expect(contractorsRepo.createWorkAcceptance).toHaveBeenCalledTimes(1))
    expect(vi.mocked(contractorsRepo.createWorkAcceptance).mock.calls[0]?.[0]).toMatchObject({
      companyId: COMPANY_ID,
      agreementId: AG_GISHT,
      qty: '10',
      acceptedAt: null,
      photoPath: null,
    })
    expect(await screen.findByRole('status')).toHaveTextContent(tc.acceptSaved('G‘isht terish'))
    expect(functions.requestPhotoHash).not.toHaveBeenCalled()
    // Forma tozalandi — yana usta tanlovi
    expect(screen.getAllByTestId('contractor-tile')).toHaveLength(2)
  })

  it('bir nechta kelishuv — tugmalar bilan tanlanadi; hajm bo‘sh — xato, saqlanmaydi', async () => {
    open('/tg/work')
    fireEvent.click(await waitFor(() => tile('Suvoqchilar')))
    const choices = screen.getAllByTestId('agreement-choice')
    expect(choices).toHaveLength(2)
    fireEvent.click(choices.find((c) => c.textContent?.includes('Shpaklyovka')) as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(tc.errQty.empty)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(tc.qty), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(tc.errQty.zero)).toBeInTheDocument()
    expect(contractorsRepo.createWorkAcceptance).not.toHaveBeenCalled()
  })

  it('kelishuv yopilgan (contractor_agreement_closed) — xato, ro‘yxat qayta yuklanadi, usta tanlovi', async () => {
    vi.mocked(contractorsRepo.createWorkAcceptance).mockRejectedValueOnce(new RepoError('contractor_agreement_closed'))
    open('/tg/work')
    fireEvent.click(await waitFor(() => tile('Karim aka')))
    fireEvent.change(screen.getByLabelText(tc.qty), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(t.errors.contractor_agreement_closed)).toBeInTheDocument()
    await waitFor(() => expect(contractorsRepo.listAgreements).toHaveBeenCalledTimes(2))
    expect(contractorsRepo.listAgreements).toHaveBeenCalledWith({ status: 'faol' })
    expect(await screen.findAllByTestId('contractor-tile')).toHaveLength(2)
  })

  it('tarmoq xatosidan keyin qayta urinish — o‘sha qoralama id, avval saqlanganmi tekshiriladi', async () => {
    vi.mocked(contractorsRepo.createWorkAcceptance).mockRejectedValueOnce(new RepoError('network'))
    vi.mocked(contractorsRepo.getWorkAcceptanceById).mockRejectedValue(new RepoError('not_found'))
    open('/tg/work')
    fireEvent.click(await waitFor(() => tile('Karim aka')))
    fireEvent.change(screen.getByLabelText(tc.qty), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(t.errors.network)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    await waitFor(() => expect(contractorsRepo.createWorkAcceptance).toHaveBeenCalledTimes(2))
    const [first, second] = vi.mocked(contractorsRepo.createWorkAcceptance).mock.calls.map((c) => c[0])
    expect(second?.id).toBe(first?.id)
    expect(contractorsRepo.getWorkAcceptanceById).toHaveBeenCalledWith(first?.id)
  })

  it('javobi yo‘qolgan saqlash aslida bo‘lgan — ikkinchi yozuv yaratilmaydi', async () => {
    vi.mocked(contractorsRepo.createWorkAcceptance).mockRejectedValueOnce(new RepoError('network'))
    vi.mocked(contractorsRepo.getWorkAcceptanceById).mockImplementation(async (id) => makeAcceptance({ id, qty: '7' }))
    open('/tg/work')
    fireEvent.click(await waitFor(() => tile('Karim aka')))
    fireEvent.change(screen.getByLabelText(tc.qty), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(t.errors.network)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(t.tg.auto.recoveredSave)).toBeInTheDocument()
    expect(contractorsRepo.createWorkAcceptance).toHaveBeenCalledTimes(1)
  })

  it('takroriy qabul (shu kelishuv, shu hajm, oyna ichida) — ogohlantirish, tasdiqlansa saqlanadi', async () => {
    vi.mocked(contractorsRepo.listMyWorkAcceptances).mockResolvedValue([
      makeAcceptance({ id: 'prev', qty: '10', created_by: 'p-prorab', created_at: new Date(Date.now() - 60_000).toISOString() }),
    ])
    open('/tg/work')
    await waitFor(() => expect(contractorsRepo.listMyWorkAcceptances).toHaveBeenCalled())
    fireEvent.click(await waitFor(() => tile('Karim aka')))
    fireEvent.change(screen.getByLabelText(tc.qty), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    const warning = await screen.findByTestId('duplicate-warning')
    expect(contractorsRepo.createWorkAcceptance).not.toHaveBeenCalled()
    fireEvent.click(within(warning).getByRole('button', { name: t.tg.auto.duplicateSave }))
    await waitFor(() => expect(contractorsRepo.createWorkAcceptance).toHaveBeenCalledTimes(1))
  })
})

describe('/tg/contractor-pay — "Ustaga pul"', () => {
  it('qo‘limdagi pul; usta (balans bilan) → summa → Saqlash; bitta kelishuv avtomatik', async () => {
    open('/tg/contractor-pay')
    expect(await screen.findByTestId('cash-balance')).toHaveTextContent('2 000 000')
    const karim = await waitFor(() => tile('Karim aka'))
    expect(karim).toHaveTextContent(tc.balanceText.qarz(formatSum('520000')))
    fireEvent.click(karim)
    expect(screen.getByTestId('pay-balance')).toHaveTextContent(tc.balanceText.qarz(formatSum('520000')))
    const amount = screen.getByLabelText(tc.amount)
    expect(amount).toHaveAttribute('inputmode', 'numeric')
    fireEvent.change(amount, { target: { value: '300000' } })
    expect(amount).toHaveValue('300 000')
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    await waitFor(() => expect(contractorsRepo.createContractorPayment).toHaveBeenCalledTimes(1))
    expect(vi.mocked(contractorsRepo.createContractorPayment).mock.calls[0]?.[0]).toMatchObject({
      companyId: COMPANY_ID,
      contractorId: CT_KARIM,
      agreementId: AG_GISHT,
      objectId: 'o-a',
      amount: '300000',
      payerId: 'p-prorab',
      receiptPhotoPath: null,
    })
    expect(vi.mocked(contractorsRepo.createContractorPayment).mock.calls[0]?.[0]).not.toHaveProperty('paymentSource')
    expect(await screen.findByRole('status')).toHaveTextContent(tc.paySaved('Karim aka', formatSum('300000')))
    // Qo'limdagi pul qayta o'qiladi
    await waitFor(() => expect(cashRepo.getMyBalance).toHaveBeenCalledTimes(2))
  })

  it('bir nechta kelishuv — "Kelishuvsiz" standart; summa noto‘g‘ri — xato', async () => {
    open('/tg/contractor-pay')
    fireEvent.click(await waitFor(() => tile('Suvoqchilar')))
    expect(screen.getByTestId('agreement-none')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(tc.errAmountRequired)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(tc.amount), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(tc.errAmountInvalid)).toBeInTheDocument()
    expect(contractorsRepo.createContractorPayment).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(tc.amount), { target: { value: '100000' } })
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    await waitFor(() => expect(contractorsRepo.createContractorPayment).toHaveBeenCalledTimes(1))
    expect(vi.mocked(contractorsRepo.createContractorPayment).mock.calls[0]?.[0]).toMatchObject({ contractorId: CT_BRIGADA, agreementId: null, objectId: 'o-a' })
  })

  it('tarmoq xatosidan keyin qayta urinish — o‘sha qoralama id', async () => {
    vi.mocked(contractorsRepo.createContractorPayment).mockRejectedValueOnce(new RepoError('network'))
    vi.mocked(contractorsRepo.getContractorPaymentById).mockRejectedValue(new RepoError('not_found'))
    open('/tg/contractor-pay')
    fireEvent.click(await waitFor(() => tile('Karim aka')))
    fireEvent.change(screen.getByLabelText(tc.amount), { target: { value: '150000' } })
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(t.errors.network)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    await waitFor(() => expect(contractorsRepo.createContractorPayment).toHaveBeenCalledTimes(2))
    const [first, second] = vi.mocked(contractorsRepo.createContractorPayment).mock.calls.map((c) => c[0])
    expect(second?.id).toBe(first?.id)
  })
})

describe('/tg/contractor-pay — obyekt majburiy, faqat shu obyektda kelishuvi bor ustalar', () => {
  it('obyekt tanlovi: ro‘yxatda faqat shu obyekt ustalari; to‘lov shu obyektga', async () => {
    vi.mocked(contractorsRepo.listAgreements).mockResolvedValue([
      makeAgreement(AG_GISHT, CT_KARIM, 'o-a', { contractor_name: 'Karim aka' }),
      makeAgreement(AG_SUVOQ, CT_BRIGADA, 'o-b', { work_name: 'Suvoq', object_name: 'Obyekt B' }),
    ])
    open('/tg/contractor-pay')
    await waitFor(() => expect(screen.getAllByTestId('contractor-object')).toHaveLength(2))
    // Birinchi obyekt (A) — faqat Karim aka
    expect(screen.getAllByTestId('contractor-tile').map((x) => x.textContent)).toEqual([expect.stringContaining('Karim aka')])
    const objB = screen.getAllByTestId('contractor-object').find((x) => x.textContent?.includes('Obyekt B')) as HTMLElement
    fireEvent.click(objB)
    const tiles = screen.getAllByTestId('contractor-tile')
    expect(tiles).toHaveLength(1)
    expect(tiles[0]).toHaveTextContent('Suvoqchilar brigadasi')
    expect(screen.queryByText('Karim aka')).not.toBeInTheDocument()
    fireEvent.click(tiles[0] as HTMLElement)
    fireEvent.change(screen.getByLabelText(tc.amount), { target: { value: '100000' } })
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    await waitFor(() => expect(contractorsRepo.createContractorPayment).toHaveBeenCalledTimes(1))
    expect(vi.mocked(contractorsRepo.createContractorPayment).mock.calls[0]?.[0]).toMatchObject({ contractorId: CT_BRIGADA, agreementId: AG_SUVOQ, objectId: 'o-b' })
  })

  it('server: ustaning shu obyektda kelishuvi yo‘q (contractor_not_on_object) — o‘zbekcha xato', async () => {
    vi.mocked(contractorsRepo.createContractorPayment).mockRejectedValueOnce(new RepoError('contractor_not_on_object'))
    open('/tg/contractor-pay')
    fireEvent.click(await waitFor(() => tile('Karim aka')))
    fireEvent.change(screen.getByLabelText(tc.amount), { target: { value: '100000' } })
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(t.errors.contractor_not_on_object)).toBeInTheDocument()
  })
})

async function pickYesterday() {
  const yesterday = screen.getByRole('button', { name: t.tg.date.yesterday })
  fireEvent.click(yesterday)
  await waitFor(() => expect(yesterday).toHaveAttribute('aria-pressed', 'true'))
}

describe('o‘tgan sana — javobi yo‘qolgan saqlash qayta yuborilsa aynan o‘sha id va vaqt', () => {
  it('Ish qabul: "Kecha" → tarmoq xatosi → qayta: o‘sha acceptedAt', async () => {
    vi.mocked(contractorsRepo.createWorkAcceptance).mockRejectedValueOnce(new RepoError('network'))
    vi.mocked(contractorsRepo.getWorkAcceptanceById).mockRejectedValue(new RepoError('not_found'))
    open('/tg/work')
    fireEvent.click(await waitFor(() => tile('Karim aka')))
    fireEvent.change(screen.getByLabelText(tc.qty), { target: { value: '7' } })
    await pickYesterday()
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(t.errors.network)).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 15))
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    await waitFor(() => expect(contractorsRepo.createWorkAcceptance).toHaveBeenCalledTimes(2))
    const [first, second] = vi.mocked(contractorsRepo.createWorkAcceptance).mock.calls.map((c) => c[0])
    expect(first?.acceptedAt).toEqual(expect.any(String))
    expect(second?.id).toBe(first?.id)
    expect(second?.acceptedAt).toBe(first?.acceptedAt)
  })

  it('Ustaga pul: "Kecha" → tarmoq xatosi → qayta: o‘sha paidAt', async () => {
    vi.mocked(contractorsRepo.createContractorPayment).mockRejectedValueOnce(new RepoError('network'))
    vi.mocked(contractorsRepo.getContractorPaymentById).mockRejectedValue(new RepoError('not_found'))
    open('/tg/contractor-pay')
    fireEvent.click(await waitFor(() => tile('Karim aka')))
    fireEvent.change(screen.getByLabelText(tc.amount), { target: { value: '150000' } })
    await pickYesterday()
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    expect(await screen.findByText(t.errors.network)).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 15))
    fireEvent.click(screen.getByRole('button', { name: tc.tg.save }))
    await waitFor(() => expect(contractorsRepo.createContractorPayment).toHaveBeenCalledTimes(2))
    const [first, second] = vi.mocked(contractorsRepo.createContractorPayment).mock.calls.map((c) => c[0])
    expect(first?.paidAt).toEqual(expect.any(String))
    expect(second?.id).toBe(first?.id)
    expect(second?.paidAt).toBe(first?.paidAt)
  })
})

describe('bosh ekran va "Yozuvlarim"', () => {
  it('prorab bosh ekrani: "Ish qabul" va "Ustaga pul" plitkalari (Bo‘limlarda takrorlanmaydi)', async () => {
    open('/tg')
    expect(await screen.findByTestId('home-work')).toHaveAttribute('href', '/tg/work')
    expect(screen.getByTestId('home-contractor_pay')).toHaveAttribute('href', '/tg/contractor-pay')
    expect(screen.queryByTestId('section-work')).not.toBeInTheDocument()
  })

  it('Yozuvlarim: qabul va to‘lov qatorlari; 30 daqiqa ichida hajmni tuzatish', async () => {
    vi.mocked(contractorsRepo.listMyWorkAcceptances).mockResolvedValue([makeAcceptance({ id: 'w-mine' })])
    vi.mocked(contractorsRepo.listMyContractorPayments).mockResolvedValue([makePayment({ id: 'u-mine', created_at: '2026-01-01T00:00:00Z' })])
    open('/tg/mine')
    const row = await screen.findByTestId('mine-acceptance')
    expect(row).toHaveTextContent('Karim aka')
    expect(screen.getByTestId('mine-contractor-payment')).toBeInTheDocument()

    fireEvent.click(row.querySelector('button') ?? row)
    const detail = await screen.findByTestId('mine-contractor-detail')
    fireEvent.click(within(detail).getByRole('button', { name: /Tuzatish/ }))
    const form = await screen.findByTestId('contractor-correction')
    fireEvent.change(within(form).getByLabelText(tc.qty), { target: { value: '11' } })
    fireEvent.change(within(form).getByLabelText(t.correction.reason), { target: { value: 'qayta o‘lchandi' } })
    fireEvent.click(within(form).getByRole('button', { name: t.correction.save }))
    await waitFor(() =>
      expect(correctionsRepo.correctEntry).toHaveBeenCalledWith(expect.objectContaining({ table: 'work_acceptances', id: 'w-mine', qtyInput: '11', totalAmount: null })),
    )
  })
})

describe('"Yozuvlarim" toifasi', () => {
  it('qabul va to‘lov — "Ustalar" toifasi', async () => {
    const { categoryOf, mergeEntries, presentCategories } = await import('@/tg/mine/mineEntries')
    const list = mergeEntries([], [], [], null, { acceptances: [makeAcceptance()], contractorPayments: [makePayment()] })
    expect(list.map(categoryOf)).toEqual(['contractor', 'contractor'])
    expect(presentCategories(list)).toEqual(['all', 'contractor'])
  })
})
