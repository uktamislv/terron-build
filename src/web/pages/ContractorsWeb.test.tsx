import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import * as authRepo from '@/data/authRepo'
import * as contractorsRepo from '@/data/contractorsRepo'
import * as correctionsRepo from '@/data/correctionsRepo'
import { RepoError } from '@/data/errors'
import * as objectMembersRepo from '@/data/objectMembersRepo'
import * as profileDirectory from '@/data/profileDirectory'
import { tashkentDateOf } from '@/domain/entryDate'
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
vi.mock('@/data/objectMembersRepo', () => ({ listObjectMembers: vi.fn(async () => []) }))
vi.mock('@/data/objectsRepo', () => ({ listObjects: vi.fn(async () => [makeObject('o-a', 'Obyekt A'), makeObject('o-b', 'Obyekt B')]) }))
vi.mock('@/data/profileDirectory', async (orig) => ({
  ...(await orig<typeof import('@/data/profileDirectory')>()),
  listDirectory: vi.fn(async () => []),
  listActiveDirectory: vi.fn(async () => [makeProfile('prorab', { full_name: 'Ali prorab' })]),
}))
vi.mock('@/data/estimatesRepo', async (orig) => ({ ...(await orig<typeof import('@/data/estimatesRepo')>()), listEstimates: vi.fn(async () => []), listEstimateItems: vi.fn(async () => []) }))
vi.mock('@/data/photosRepo', async (orig) => ({ ...(await orig<typeof import('@/data/photosRepo')>()), signedPhotoUrl: vi.fn(), uploadPhoto: vi.fn() }))
vi.mock('@/data/functions', async (orig) => ({ ...(await orig<typeof import('@/data/functions')>()), requestPhotoHash: vi.fn(async () => null) }))
vi.mock('@/data/correctionsRepo', async (orig) => ({
  ...(await orig<typeof import('@/data/correctionsRepo')>()),
  correctEntry: vi.fn(async () => undefined),
}))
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
      objectId: 'o-a',
      amount: '300000',
      payerId: 'p-admin',
    })
    expect(await screen.findByText(tc.paySaved('Karim aka', formatSum('300000')))).toBeInTheDocument()
  })

  it('admin: "Pul berish" — obyekt majburiy, faqat ustaning kelishuvi bor obyektlar ("Obyektsiz" yo‘q)', async () => {
    const AG_KARIM_B = '77777777-7777-4777-8777-777777777777'
    vi.mocked(contractorsRepo.listAgreements).mockResolvedValue([
      makeAgreement(AG_GISHT, CT_KARIM, 'o-a', { contractor_name: 'Karim aka' }),
      makeAgreement(AG_KARIM_B, CT_KARIM, 'o-b', { contractor_name: 'Karim aka', work_name: 'Pardevor', object_name: 'Obyekt B' }),
      makeAgreement(AG_SUVOQ, CT_BRIGADA, 'o-b', { work_name: 'Suvoq', object_name: 'Obyekt B' }),
    ])
    open('admin')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    fireEvent.click(await screen.findByRole('button', { name: tc.pay }))
    const dialog = await screen.findByRole('dialog', { name: tc.payTitle('Karim aka') })
    const objectSelect = within(dialog).getByLabelText(tc.object)
    expect(within(objectSelect).getAllByRole('option').map((o) => o.textContent)).toEqual([tc.payObjectChoose, 'Obyekt A', 'Obyekt B'])
    expect(within(dialog).queryByRole('option', { name: 'Obyektsiz' })).not.toBeInTheDocument()
    // Kelishuv — obyekt tanlanmaguncha yopiq
    expect(within(dialog).getByLabelText(tc.agreementChoose)).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText(tc.amount), { target: { value: '100000' } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    expect(await within(dialog).findByText(tc.errObjectRequired)).toBeInTheDocument()
    expect(contractorsRepo.createContractorPayment).not.toHaveBeenCalled()
    fireEvent.change(objectSelect, { target: { value: 'o-b' } })
    // Obyektdagi yagona faol kelishuv — avtomatik; ro'yxatda faqat shu obyekt kelishuvlari
    const agreementSelect = within(dialog).getByLabelText(tc.agreementChoose)
    expect(agreementSelect).toHaveValue(AG_KARIM_B)
    expect(within(agreementSelect).getAllByRole('option').map((o) => o.textContent)).toEqual([tc.agreementNone, 'Pardevor'])
    fireEvent.change(agreementSelect, { target: { value: '' } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    await waitFor(() => expect(contractorsRepo.createContractorPayment).toHaveBeenCalledTimes(1))
    expect(vi.mocked(contractorsRepo.createContractorPayment).mock.calls[0]?.[0]).toMatchObject({ agreementId: null, objectId: 'o-b', amount: '100000' })
  })

  it('admin: "Pul berish" — kelishuvsiz ustaga pul berilmaydi (ogohlantirish, saqlash yopiq)', async () => {
    const CT_NEW = '88888888-8888-4888-8888-888888888888'
    vi.mocked(contractorsRepo.listContractors).mockResolvedValue([makeContractor(CT_NEW, 'Yangi usta')])
    vi.mocked(contractorsRepo.listAgreements).mockResolvedValue([])
    vi.mocked(contractorsRepo.listContractorBalances).mockResolvedValue([])
    open('admin')
    fireEvent.click(within(await screen.findByTestId('contractor-row')).getByRole('button', { name: tc.open }))
    fireEvent.click(await screen.findByRole('button', { name: tc.pay }))
    const dialog = await screen.findByRole('dialog', { name: tc.payTitle('Yangi usta') })
    expect(within(dialog).getByText(tc.payNoAgreements)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: t.common.save })).toBeDisabled()
  })

  it('admin: "Pul berish" — draft_conflict yoki maydon o‘zgarsa yangi qoralama id; aynan qayta urinish — o‘sha id', async () => {
    const pay = vi.mocked(contractorsRepo.createContractorPayment)
    pay
      .mockRejectedValueOnce(new RepoError('network'))
      .mockRejectedValueOnce(new RepoError('network'))
      .mockRejectedValueOnce(new RepoError('draft_conflict'))
    open('admin')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    fireEvent.click(await screen.findByRole('button', { name: tc.pay }))
    const dialog = await screen.findByRole('dialog', { name: tc.payTitle('Karim aka') })
    const save = () => fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    fireEvent.change(within(dialog).getByLabelText(tc.amount), { target: { value: '300000' } })
    save()
    expect(await within(dialog).findByText(t.errors.network)).toBeInTheDocument()
    // Aynan shu yozuv qayta — o'sha id (ikki marta yozilmaydi)
    save()
    await waitFor(() => expect(pay).toHaveBeenCalledTimes(2))
    const id1 = pay.mock.calls[0]?.[0].id
    expect(pay.mock.calls[1]?.[0].id).toBe(id1)
    expect(await within(dialog).findByText(t.errors.network)).toBeInTheDocument()
    // Summa o'zgardi — boshqa yozuv: yangi id
    fireEvent.change(within(dialog).getByLabelText(tc.amount), { target: { value: '350000' } })
    save()
    await waitFor(() => expect(pay).toHaveBeenCalledTimes(3))
    const id3 = pay.mock.calls[2]?.[0].id
    expect(id3).not.toBe(id1)
    expect(await within(dialog).findByText(t.errors.draft_conflict)).toBeInTheDocument()
    // draft_conflict — o'zgarishsiz qayta bosishda ham yangi id; saqlanadi
    save()
    await waitFor(() => expect(pay).toHaveBeenCalledTimes(4))
    const id4 = pay.mock.calls[3]?.[0].id
    expect(id4).not.toBe(id3)
    expect(id4).not.toBe(id1)
    expect(await screen.findByText(tc.paySaved('Karim aka', formatSum('300000')))).toBeInTheDocument()
  })

  it('admin: "Ishni qabul qilish" — aynan qayta urinish o‘sha id, draft_conflict dan keyin yangi id bilan saqlanadi', async () => {
    const accept = vi.mocked(contractorsRepo.createWorkAcceptance)
    accept.mockRejectedValueOnce(new RepoError('network')).mockRejectedValueOnce(new RepoError('draft_conflict'))
    open('admin')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    await within(await screen.findByTestId('contractor-detail')).findByTestId('history-acceptance')
    fireEvent.click(screen.getByRole('button', { name: tc.accept }))
    const dialog = await screen.findByRole('dialog', { name: tc.acceptTitle('Karim aka') })
    const save = () => fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    fireEvent.change(within(dialog).getByLabelText(tc.qty), { target: { value: '10' } })
    save()
    expect(await within(dialog).findByText(t.errors.network)).toBeInTheDocument()
    save()
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(2))
    const id1 = accept.mock.calls[0]?.[0].id
    expect(accept.mock.calls[1]?.[0].id).toBe(id1)
    expect(await within(dialog).findByText(t.errors.draft_conflict)).toBeInTheDocument()
    save()
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(3))
    expect(accept.mock.calls[2]?.[0].id).not.toBe(id1)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: tc.acceptTitle('Karim aka') })).not.toBeInTheDocument())
  })

  it('admin: "Pul berish" — o‘tgan sana: javobi yo‘qolgan saqlash qayta yuborilsa aynan o‘sha id va vaqt', async () => {
    const pay = vi.mocked(contractorsRepo.createContractorPayment)
    pay.mockRejectedValueOnce(new RepoError('network'))
    open('admin')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    fireEvent.click(await screen.findByRole('button', { name: tc.pay }))
    const dialog = await screen.findByRole('dialog', { name: tc.payTitle('Karim aka') })
    fireEvent.change(within(dialog).getByLabelText(tc.amount), { target: { value: '300000' } })
    fireEvent.change(within(dialog).getByLabelText(tc.paidAt), { target: { value: tashkentDateOf(Date.now() - 86_400_000) } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    expect(await within(dialog).findByText(t.errors.network)).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 15))
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    await waitFor(() => expect(pay).toHaveBeenCalledTimes(2))
    const [first, second] = pay.mock.calls.map((c) => c[0])
    expect(first?.paidAt).toEqual(expect.any(String))
    expect(second?.id).toBe(first?.id)
    expect(second?.paidAt).toBe(first?.paidAt)
  })

  it('admin: tarixdagi to‘lovni tuzatish — summa va sabab (correct_entry)', async () => {
    open('admin')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    const row = await within(await screen.findByTestId('contractor-detail')).findByTestId('history-payment')
    fireEvent.click(within(row).getByRole('button', { name: t.correction.action }))
    const form = await screen.findByTestId('contractor-correction')
    fireEvent.change(within(form).getByLabelText(tc.amount), { target: { value: '450000' } })
    fireEvent.change(within(form).getByLabelText(t.correction.reason), { target: { value: 'tilxatda 450 ming' } })
    fireEvent.click(within(form).getByRole('button', { name: t.correction.save }))
    await waitFor(() =>
      expect(correctionsRepo.correctEntry).toHaveBeenCalledWith(
        expect.objectContaining({ table: 'contractor_payments', id: 'u1', totalAmount: '450000', qtyInput: null }),
      ),
    )
    expect(await screen.findByText(t.correction.saved)).toBeInTheDocument()
  })

  it('direktor: tarixda "Tuzatish" tugmasi yo‘q', async () => {
    open('direktor')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    const row = await within(await screen.findByTestId('contractor-detail')).findByTestId('history-payment')
    expect(within(row).queryByRole('button', { name: t.correction.action })).not.toBeInTheDocument()
  })

  it('admin: "Ishni qabul qilish" — o‘tgan sana: qayta urinishda aynan o‘sha id va vaqt', async () => {
    const accept = vi.mocked(contractorsRepo.createWorkAcceptance)
    accept.mockRejectedValueOnce(new RepoError('network'))
    open('admin')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    await within(await screen.findByTestId('contractor-detail')).findByTestId('history-acceptance')
    fireEvent.click(screen.getByRole('button', { name: tc.accept }))
    const dialog = await screen.findByRole('dialog', { name: tc.acceptTitle('Karim aka') })
    fireEvent.change(within(dialog).getByLabelText(tc.qty), { target: { value: '10' } })
    fireEvent.change(within(dialog).getByLabelText(tc.acceptedAt), { target: { value: tashkentDateOf(Date.now() - 86_400_000) } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    expect(await within(dialog).findByText(t.errors.network)).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 15))
    fireEvent.click(within(dialog).getByRole('button', { name: t.common.save }))
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(2))
    const [first, second] = accept.mock.calls.map((c) => c[0])
    expect(first?.acceptedAt).toEqual(expect.any(String))
    expect(second?.id).toBe(first?.id)
    expect(second?.acceptedAt).toBe(first?.acceptedAt)
  })

  it('admin: "Kim berdi" / "Qabul qilgan" — prorab faqat yozuv obyektiga biriktirilgan bo‘lsa', async () => {
    vi.mocked(profileDirectory.listActiveDirectory).mockResolvedValue([
      makeProfile('prorab', { id: 'p-on', full_name: 'Obyektdagi prorab' }),
      makeProfile('prorab', { id: 'p-off', full_name: 'Boshqa prorab' }),
      makeProfile('buxgalter', { id: 'p-bux', full_name: 'Buxgalter Lola' }),
      makeProfile('admin', { id: 'p-adm2', full_name: 'Ikkinchi admin' }),
    ])
    vi.mocked(objectMembersRepo.listObjectMembers).mockResolvedValue([
      { id: 'm1', company_id: 'c', object_id: 'o-a', profile_id: 'p-on', created_by: null, created_at: '', updated_at: '', deleted_at: null },
      { id: 'm2', company_id: 'c', object_id: 'o-b', profile_id: 'p-off', created_by: null, created_at: '', updated_at: '', deleted_at: null },
    ])
    open('admin')
    fireEvent.click(within((await screen.findAllByTestId('contractor-row')).find((x) => x.textContent?.includes('Karim')) as HTMLElement).getByRole('button', { name: tc.open }))
    fireEvent.click(await screen.findByRole('button', { name: tc.pay }))
    const payDialog = await screen.findByRole('dialog', { name: tc.payTitle('Karim aka') })
    const payer = within(payDialog).getByLabelText(tc.payer)
    await waitFor(() => expect(within(payer).getByRole('option', { name: /Obyektdagi prorab/ })).toBeInTheDocument())
    expect(within(payer).getByRole('option', { name: /Buxgalter Lola/ })).toBeInTheDocument()
    expect(within(payer).getByRole('option', { name: /Ikkinchi admin/ })).toBeInTheDocument()
    expect(within(payer).queryByRole('option', { name: /Boshqa prorab/ })).not.toBeInTheDocument()
    fireEvent.click(within(payDialog).getByRole('button', { name: t.common.cancel }))
    fireEvent.click(screen.getByRole('button', { name: tc.accept }))
    const acceptDialog = await screen.findByRole('dialog', { name: tc.acceptTitle('Karim aka') })
    const acceptor = within(acceptDialog).getByLabelText(tc.acceptedByField)
    await waitFor(() => expect(within(acceptor).getByRole('option', { name: /Obyektdagi prorab/ })).toBeInTheDocument())
    expect(within(acceptor).queryByRole('option', { name: /Boshqa prorab/ })).not.toBeInTheDocument()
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
