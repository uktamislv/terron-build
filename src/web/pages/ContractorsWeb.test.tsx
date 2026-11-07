import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import * as authRepo from '@/data/authRepo'
import * as contractorsRepo from '@/data/contractorsRepo'
import type { Role } from '@/domain/roles'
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
import { makeObject, makeProfile } from '@/test/fixtures'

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
vi.mock('@/data/objectsRepo', () => ({ listObjects: vi.fn(async () => [makeObject('o-a', 'Obyekt A'), makeObject('o-b', 'Obyekt B')]) }))
vi.mock('@/data/profileDirectory', async (orig) => ({
  ...(await orig<typeof import('@/data/profileDirectory')>()),
  listDirectory: vi.fn(async () => []),
  listActiveDirectory: vi.fn(async () => [makeProfile('prorab', { full_name: 'Ali prorab' })]),
}))
vi.mock('@/data/estimatesRepo', async (orig) => ({ ...(await orig<typeof import('@/data/estimatesRepo')>()), listEstimates: vi.fn(async () => []), listEstimateItems: vi.fn(async () => []) }))
vi.mock('@/data/photosRepo', () => ({ signedPhotoUrl: vi.fn(), uploadPhoto: vi.fn() }))
vi.mock('@/data/functions', async (orig) => ({ ...(await orig<typeof import('@/data/functions')>()), requestPhotoHash: vi.fn(async () => null) }))
vi.mock('@/data/contractorsRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/contractorsRepo')>()),
  listContractors: vi.fn(),
  listAgreements: vi.fn(),
  listContractorBalances: vi.fn(),
  listWorkAcceptances: vi.fn(),
  listContractorPayments: vi.fn(),
  createContractor: vi.fn(async () => ({})),
  updateContractor: vi.fn(async () => undefined),
  setContractorActive: vi.fn(async () => undefined),
  createAgreement: vi.fn(async () => ({})),
  updateAgreement: vi.fn(async () => undefined),
  setAgreementStatus: vi.fn(async () => undefined),
  createContractorPayment: vi.fn(),
  createWorkAcceptance: vi.fn(),
  softDeleteWorkAcceptance: vi.fn(async () => undefined),
  softDeleteContractorPayment: vi.fn(async () => undefined),
  restoreWorkAcceptance: vi.fn(async () => undefined),
  restoreContractorPayment: vi.fn(async () => undefined),
}))

const tc = t.contractors
/** Matn tekshiruvi uchun: bo'linmas bo'shliqlar oddiy bo'shliqqa (toHaveTextContent normallashtiradi). */
const formatSum = (v: string) => fmtSum(v).replace(/\s/g, ' ')
const CT_ELEKTR = '66666666-6666-4666-8666-666666666666'

function open(role: Role, path = '/contractors') {
  vi.mocked(authRepo.getMyProfile).mockResolvedValue(makeProfile(role))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(contractorsRepo.listContractors).mockResolvedValue([
    makeContractor(CT_ELEKTR, 'Elektrik Sobir', { specialty: 'Elektrik' }),
    makeContractor(CT_KARIM, 'Karim aka', { specialty: 'G‘isht teruvchi', phone: '+998901112233' }),
    makeContractor(CT_BRIGADA, 'Suvoqchilar brigadasi', { kind: 'brigada', members_count: 4 }),
  ])
  vi.mocked(contractorsRepo.listAgreements).mockResolvedValue([
    makeAgreement(AG_GISHT, CT_KARIM, 'o-a', { contractor_name: 'Karim aka' }),
    makeAgreement(AG_SUVOQ, CT_BRIGADA, 'o-b', { work_name: 'Suvoq', unit: 'm²', rate: '30000.00', planned_qty: null, object_name: 'Obyekt B' }),
    makeAgreement(AG_ELEKTR, CT_ELEKTR, 'o-a', { work_name: 'Elektr montaj', unit: 'ish', rate: '2000000.00', planned_qty: null }),
  ])
  vi.mocked(contractorsRepo.listContractorBalances).mockResolvedValue([
    makeBalance(CT_KARIM, 'o-a', '1020000.00', '500000.00', '520000.00'),
    makeBalance(CT_BRIGADA, 'o-b', '300000.00', '300000.00', '0.00'),
    makeBalance(CT_ELEKTR, 'o-a', '0.00', '200000.00', '-200000.00'),
  ])
  vi.mocked(contractorsRepo.listWorkAcceptances).mockResolvedValue([makeAcceptance({ qty: '12.000000' })])
  vi.mocked(contractorsRepo.listContractorPayments).mockResolvedValue([makePayment()])
  vi.mocked(contractorsRepo.createContractorPayment).mockResolvedValue(makePayment({ id: 'u-new', amount: '300000.00' }))
  vi.mocked(contractorsRepo.createWorkAcceptance).mockResolvedValue(makeAcceptance({ id: 'w-new' }))
})

function row(name: string): HTMLElement {
  const r = screen.getAllByTestId('contractor-row').find((x) => x.textContent?.includes(name))
  if (!r) throw new Error(`qator topilmadi: ${name}`)
  return r
}

describe('/contractors — ro‘yxat, kartochkalar, balans belgilari', () => {
  it('direktor: menyuda "Ustalar", 3 kartochka, balans ranglari; faqat ko‘rish', async () => {
    open('direktor')
    await screen.findAllByTestId('contractor-row')
    expect(screen.getByRole('link', { name: t.web.nav.contractors })).toHaveAttribute('href', '/contractors')
    expect(screen.getByTestId('card-accepted')).toHaveTextContent(formatSum('1320000'))
    expect(screen.getByTestId('card-paid')).toHaveTextContent(formatSum('1000000'))
    const debt = screen.getByTestId('card-debt')
    expect(debt).toHaveTextContent(tc.cardDebt)
    expect(debt).toHaveTextContent(formatSum('520000'))
    expect(debt).toHaveTextContent(tc.cardDebtHint(formatSum('200000')))

    expect(within(row('Karim aka')).getByTestId('balance-pill')).toHaveAttribute('data-state', 'qarz')
    expect(within(row('Karim aka')).getByTestId('balance-pill')).toHaveTextContent(`${tc.balanceStates.qarz} · ${formatSum('520000')}`)
    expect(within(row('Suvoqchilar')).getByTestId('balance-pill')).toHaveAttribute('data-state', 'teng')
    expect(within(row('Elektrik')).getByTestId('balance-pill')).toHaveAttribute('data-state', 'avans_ortiq')
    expect(within(row('Karim aka')).getByTestId('balance-pill').querySelector('[data-tone]')).toHaveAttribute('data-tone', 'warn')
    expect(within(row('Elektrik')).getByTestId('balance-pill').querySelector('[data-tone]')).toHaveAttribute('data-tone', 'danger')

    expect(screen.getByText(tc.readOnly)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: tc.add })).not.toBeInTheDocument()
    fireEvent.click(within(row('Karim aka')).getByRole('button', { name: tc.open }))
    const detail = await screen.findByTestId('contractor-detail')
    expect(within(detail).getAllByTestId('agreement-row')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: tc.pay })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: tc.accept })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: tc.closeAgreement })).not.toBeInTheDocument()
  })

  it('obyekt filtri: kartochkalar va ro‘yxat shu obyekt bo‘yicha', async () => {
    open('admin')
    await screen.findAllByTestId('contractor-row')
    fireEvent.change(screen.getByRole('combobox', { name: tc.filterObject }), { target: { value: 'o-b' } })
    await waitFor(() => expect(screen.getAllByTestId('contractor-row')).toHaveLength(1))
    expect(row('Suvoqchilar')).toBeInTheDocument()
    expect(screen.getByTestId('card-accepted')).toHaveTextContent(formatSum('300000'))
    expect(screen.getByTestId('card-debt')).toHaveTextContent(tc.cardNoDebtHint)
  })

  it('kartochka: kelishuv reja chizig‘i (12 / 100 m³), tarix — qabul va to‘lov sana bo‘yicha', async () => {
    open('admin')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    const detail = await screen.findByTestId('contractor-detail')
    expect(await within(detail).findByTestId('history-payment')).toBeInTheDocument()
    const agreement = within(detail).getByTestId('agreement-row')
    expect(agreement).toHaveTextContent('12')
    expect(agreement).toHaveTextContent(tc.planPct('12'))
    expect(within(agreement).getByRole('meter')).toBeInTheDocument()
    const items = within(detail).getAllByTestId(/history-(acceptance|payment)/)
    // To'lov (06:00) qabuldan (05:00) keyin — yangisi birinchi
    expect(items[0]).toHaveAttribute('data-testid', 'history-payment')
    expect(contractorsRepo.listWorkAcceptances).toHaveBeenCalledWith({ contractorId: CT_KARIM, includeDeleted: true })
  })

  it('admin: "Pul berish" — bitta faol kelishuv avtomatik, summa, saqlash', async () => {
    open('admin')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    fireEvent.click(await screen.findByRole('button', { name: tc.pay }))
    const dialog = await screen.findByRole('dialog', { name: tc.payTitle('Karim aka') })
    expect(within(dialog).getByText(tc.balanceText.qarz(formatSum('520000')))).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    expect(await within(dialog).findByText(tc.errAmountRequired)).toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText(tc.amount), { target: { value: '300000' } })
    expect(within(dialog).getByLabelText(tc.amount)).toHaveValue('300 000')
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    await waitFor(() => expect(contractorsRepo.createContractorPayment).toHaveBeenCalledTimes(1))
    expect(vi.mocked(contractorsRepo.createContractorPayment).mock.calls[0]?.[0]).toMatchObject({
      contractorId: CT_KARIM,
      agreementId: AG_GISHT,
      objectId: null,
      amount: '300000',
      payerId: 'p-admin',
    })
    expect(await screen.findByText(tc.paySaved('Karim aka', formatSum('300000')))).toBeInTheDocument()
  })

  it('admin: "Ishni qabul qilish" — hajm, hisoblangan summa va reja qoldig‘i, saqlash', async () => {
    open('admin')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    await within(await screen.findByTestId('contractor-detail')).findByTestId('history-acceptance')
    fireEvent.click(screen.getByRole('button', { name: tc.accept }))
    const dialog = await screen.findByRole('dialog', { name: tc.acceptTitle('Karim aka') })
    fireEvent.change(within(dialog).getByLabelText(tc.qty), { target: { value: '10' } })
    const preview = within(dialog).getByTestId('accept-preview')
    expect(preview).toHaveTextContent('850 000')
    expect(preview).toHaveTextContent(tc.planRemaining('78 m³'))
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    await waitFor(() => expect(contractorsRepo.createWorkAcceptance).toHaveBeenCalledTimes(1))
    expect(vi.mocked(contractorsRepo.createWorkAcceptance).mock.calls[0]?.[0]).toMatchObject({ agreementId: AG_GISHT, qty: '10', acceptedBy: 'p-admin' })
  })

  it('buxgalter: usta qo‘shadi, pul beradi, kelishuvni yopadi — lekin ishni qabul qilmaydi', async () => {
    open('buxgalter')
    await screen.findAllByTestId('contractor-row')
    fireEvent.click(screen.getByRole('button', { name: tc.add }))
    const form = await screen.findByRole('dialog', { name: tc.addTitle })
    fireEvent.click(within(form).getByRole('button', { name: tc.kinds.brigada }))
    fireEvent.change(within(form).getByLabelText(tc.name), { target: { value: 'Yangi brigada' } })
    fireEvent.change(within(form).getByLabelText(tc.membersCount), { target: { value: '5' } })
    fireEvent.click(within(form).getByRole('button', { name: t.common.save }))
    await waitFor(() =>
      expect(contractorsRepo.createContractor).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ name: 'Yangi brigada', kind: 'brigada', membersCount: 5 })),
    )

    fireEvent.click(within(row('Karim aka')).getByRole('button', { name: tc.open }))
    await screen.findByTestId('contractor-detail')
    expect(screen.getByRole('button', { name: tc.pay })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: tc.accept })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: tc.closeAgreement }))
    const confirm = await screen.findByRole('dialog', { name: tc.closeAgreement })
    fireEvent.click(within(confirm).getByRole('button', { name: t.common.yes }))
    await waitFor(() => expect(contractorsRepo.setAgreementStatus).toHaveBeenCalledWith(AG_GISHT, 'yopilgan'))
  })

  it('havola ?contractor=<id> — kartochka ochiladi', async () => {
    open('admin', `/contractors?contractor=${CT_KARIM}&object=o-a`)
    expect(await screen.findByRole('dialog', { name: 'Karim aka' })).toBeInTheDocument()
    expect(screen.getByTestId('contractor-detail')).toHaveTextContent('G‘isht terish')
  })

  it('prorab va ta’minotchi — veb sahifa ruxsat etilmagan', async () => {
    open('prorab')
    expect(await screen.findByText(t.forbidden.title)).toBeInTheDocument()
    expect(contractorsRepo.listContractors).not.toHaveBeenCalled()
  })
})
