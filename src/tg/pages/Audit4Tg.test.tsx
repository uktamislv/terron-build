// Audit 4 (Mini App, kirim/chiqim): xarid bog'lanishi ro'yxat yuklanmasdan saqlanganda, javobsiz qolgan
// saqlash (vaqt tugadi) qayta urinishda, qoldiq yuklanmasdan chiqim, obyekt almashganda tasdiqlar.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import * as authRepo from '@/data/authRepo'
import { RepoError } from '@/data/errors'
import * as materialsRepo from '@/data/materialsRepo'
import * as movementsRepo from '@/data/movementsRepo'
import * as objectsRepo from '@/data/objectsRepo'
import * as openPurchasesRepo from '@/data/openPurchasesRepo'
import * as stockRepo from '@/data/stockRepo'
import type { Movement, OpenPurchase } from '@/data/types'
import { t } from '@/i18n'
import { routes } from '@/routes'
import { COMPANY_ID, makeMaterial, makeObject, makeProfile, makeUnit } from '@/test/fixtures'

const tg = vi.hoisted(() => ({
  app: null as null | { MainButton: Record<string, ReturnType<typeof vi.fn>>; BackButton: Record<string, unknown> },
  mainClick: null as null | (() => void),
}))

vi.mock('@/data/systemRepo', () => ({
  isConfigured: () => true,
  getSystemStatus: () => ({ supabaseConfigured: true }),
}))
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
  getWebApp: () => tg.app,
  getInitData: () => 'init',
  requestContact: vi.fn(),
  botLink: () => 'https://t.me/x',
  initTelegram: vi.fn(),
  stripLaunchParamsFromUrl: vi.fn(),
  haptic: { tap: vi.fn(), success: vi.fn(), error: vi.fn(), select: vi.fn() },
}))
vi.mock('@/data/objectsRepo', () => ({ listObjects: vi.fn() }))
vi.mock('@/data/materialsRepo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/materialsRepo')>()),
  listMaterials: vi.fn(),
}))
vi.mock('@/data/movementsRepo', () => ({
  createMovement: vi.fn(),
  getMovementById: vi.fn(),
  listMyMovements: vi.fn(async () => []),
  listMyMovementsSince: vi.fn(async () => []),
  MOVEMENTS_PAGE_SIZE: 50,
}))
vi.mock('@/data/openPurchasesRepo', () => ({ listOpenPurchases: vi.fn(async () => []), listMyOpenPurchases: vi.fn(async () => []) }))
vi.mock('@/data/stockRepo', () => ({ getStock: vi.fn(async () => '420'), listStock: vi.fn(async () => []) }))
vi.mock('@/data/usageRepo', () => ({ getMyMaterialUsage: vi.fn(async () => []) }))
vi.mock('@/data/transfersRepo', () => ({
  listMyTransfers: vi.fn(async () => []),
  listIncomingTransfers: vi.fn(async () => []),
  listTransferTargets: vi.fn(async () => []),
}))

const tm = t.tg.movement

const sement = makeMaterial('m-sem', 'Sement', 'kg', { units: [makeUnit('u-qop', 'm-sem', 'qop', '50.0000000000')] })
const objA = makeObject('o-a', 'Obyekt A')
const objB = makeObject('o-b', 'Obyekt B')

function savedMovement(overrides: Partial<Movement> = {}): Movement {
  return {
    id: 'mv1',
    company_id: COMPANY_ID,
    type: 'kirim',
    object_id: 'o-a',
    material_id: 'm-sem',
    unit_id: 'm-sem-base',
    qty_input: '100',
    unit_input: 'kg',
    unit_variant: null,
    qty_base: '100',
    purchase_id: null,
    photo_path: null,
    occurred_at: '2026-10-25T05:00:00Z',
    note: null,
    created_by: 'p-prorab',
    created_at: '2026-10-25T05:00:00Z',
    deleted_at: null,
    object_name: 'Obyekt A',
    material_name: 'Sement',
    base_unit: 'kg',
    created_by_name: null,
    ...overrides,
  }
}

function openRow(id: string, purchasedAt = '2026-10-24T05:00:00Z'): OpenPurchase {
  return {
    id,
    purchased_at: purchasedAt,
    buyer_id: 'p-h',
    buyer_name: null,
    qty_base: '100',
    received_qty_base: '0',
    remaining_qty_base: '100',
    unit_input: 'kg',
    unit_variant: null,
    qty_input: '100',
  }
}

function deferred<T>() {
  let resolve: (v: T) => void = () => undefined
  let reject: (e: unknown) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function telegramApp() {
  const main: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const m of ['setText', 'offClick', 'enable', 'disable', 'showProgress', 'hideProgress', 'show', 'hide', 'setParams']) {
    main[m] = vi.fn(() => main)
  }
  main.onClick = vi.fn((cb: () => void) => {
    tg.mainClick = cb
    return main
  })
  return { MainButton: main, BackButton: { show: vi.fn(), hide: vi.fn(), onClick: vi.fn(), offClick: vi.fn() } }
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  tg.app = telegramApp()
  tg.mainClick = null
  vi.mocked(authRepo.getMyProfile).mockResolvedValue(makeProfile('prorab'))
  vi.mocked(objectsRepo.listObjects).mockResolvedValue([objA])
  vi.mocked(materialsRepo.listMaterials).mockResolvedValue([sement])
  vi.mocked(stockRepo.getStock).mockResolvedValue('420')
  vi.mocked(movementsRepo.createMovement).mockResolvedValue(savedMovement())
  vi.mocked(openPurchasesRepo.listOpenPurchases).mockResolvedValue([])
  vi.mocked(openPurchasesRepo.listMyOpenPurchases).mockResolvedValue([])
})

function open(path: string | { pathname: string; state: unknown } = '/tg/movement') {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

async function pickMaterial(name: string) {
  const grid = await screen.findByRole('region', { name: tm.chooseMaterial })
  fireEvent.click(within(grid).getByRole('button', { name: new RegExp(name) }))
}

function typeQty(value: string) {
  fireEvent.change(screen.getByLabelText(tm.qty), { target: { value } })
}

const prefilled = {
  pathname: '/tg/movement',
  state: { movementPrefill: { type: 'kirim', objectId: 'o-a', materialId: 'm-sem', qtyBase: '100', purchaseId: 'pu7' } },
}

describe('1: kirim — xarid bog\'lanishi ochiq xaridlar yuklanmasdan', () => {
  it('ro\'yxat yuklanguncha MainButton jarayon holatida, bosish e\'tiborsiz; yuklangach — oldindan berilgan xarid yuboriladi', async () => {
    const list = deferred<OpenPurchase[]>()
    vi.mocked(openPurchasesRepo.listOpenPurchases).mockReturnValue(list.promise)
    open(prefilled)
    expect(await screen.findByLabelText(tm.qty)).toHaveValue('100')
    await waitFor(() => expect(tg.mainClick).not.toBeNull())
    expect(tg.app?.MainButton.showProgress).toHaveBeenCalled()
    act(() => tg.mainClick?.())
    expect(movementsRepo.createMovement).not.toHaveBeenCalled()

    await act(async () => list.resolve([openRow('pu8', '2026-10-20T05:00:00Z'), openRow('pu7')]))
    await waitFor(() => expect(tg.app?.MainButton.hideProgress).toHaveBeenCalled())
    act(() => tg.mainClick?.())
    await waitFor(() => expect(movementsRepo.createMovement).toHaveBeenCalledTimes(1))
    expect(vi.mocked(movementsRepo.createMovement).mock.calls[0]?.[0]).toMatchObject({ purchaseId: 'pu7' })
  })

  it('ro\'yxatni yuklab bo\'lmadi — oldindan berilgan xarid baribir to\'g\'ridan-to\'g\'ri yuboriladi (server tekshiradi)', async () => {
    vi.mocked(openPurchasesRepo.listOpenPurchases).mockRejectedValue(new RepoError('network'))
    open(prefilled)
    await screen.findByLabelText(tm.qty)
    await waitFor(() => expect(tg.mainClick).not.toBeNull())
    await waitFor(() => expect(tg.app?.MainButton.hideProgress).toHaveBeenCalled())
    act(() => tg.mainClick?.())
    await waitFor(() => expect(movementsRepo.createMovement).toHaveBeenCalledTimes(1))
    expect(vi.mocked(movementsRepo.createMovement).mock.calls[0]?.[0]).toMatchObject({ purchaseId: 'pu7' })
  })

  it('oldindan tanlanmagan, bitta ochiq xarid — yuklanmasdan bosilsa saqlanmaydi, yuklangach avtomatik bog\'lanadi', async () => {
    const list = deferred<OpenPurchase[]>()
    vi.mocked(openPurchasesRepo.listOpenPurchases).mockReturnValue(list.promise)
    open()
    await pickMaterial('Sement')
    typeQty('100')
    await waitFor(() => expect(tg.mainClick).not.toBeNull())
    act(() => tg.mainClick?.())
    expect(movementsRepo.createMovement).not.toHaveBeenCalled()
    await act(async () => list.resolve([openRow('pu9')]))
    act(() => tg.mainClick?.())
    await waitFor(() => expect(movementsRepo.createMovement).toHaveBeenCalledTimes(1))
    expect(vi.mocked(movementsRepo.createMovement).mock.calls[0]?.[0]).toMatchObject({ purchaseId: 'pu9' })
  })
})

describe('2: javobsiz qolgan saqlash (vaqt tugadi)', () => {
  it('tarmoq xatosidan keyin qayta bosilganda — avval shu id bo\'yicha qidiriladi; topilsa "saqlandi", ikkinchi yozuv yo\'q', async () => {
    vi.mocked(movementsRepo.createMovement).mockRejectedValueOnce(new RepoError('network'))
    vi.mocked(movementsRepo.getMovementById).mockResolvedValue(savedMovement({ id: 'lost' }))
    open()
    await pickMaterial('Sement')
    typeQty('100')
    await waitFor(() => expect(tg.mainClick).not.toBeNull())
    await waitFor(() => expect(tg.app?.MainButton.hideProgress).toHaveBeenCalled())
    act(() => tg.mainClick?.())
    await waitFor(() => expect(movementsRepo.createMovement).toHaveBeenCalledTimes(1))
    const sentId = vi.mocked(movementsRepo.createMovement).mock.calls[0]?.[0].id
    expect(await screen.findByText(t.errors.network)).toBeInTheDocument()

    act(() => tg.mainClick?.())
    expect(await screen.findByText(t.tg.auto.recoveredSave)).toBeInTheDocument()
    expect(movementsRepo.getMovementById).toHaveBeenCalledWith(sentId)
    expect(movementsRepo.createMovement).toHaveBeenCalledTimes(1)
    // Forma tozalandi — material to'ri
    expect(screen.getByRole('region', { name: tm.chooseMaterial })).toBeInTheDocument()
  })

  it('qidiruvda topilmadi (not_found) — oddiy saqlash davom etadi', async () => {
    vi.mocked(movementsRepo.createMovement).mockRejectedValueOnce(new RepoError('network'))
    vi.mocked(movementsRepo.getMovementById).mockRejectedValue(new RepoError('not_found'))
    open()
    await pickMaterial('Sement')
    typeQty('100')
    await waitFor(() => expect(tg.app?.MainButton.hideProgress).toHaveBeenCalled())
    act(() => tg.mainClick?.())
    expect(await screen.findByText(t.errors.network)).toBeInTheDocument()
    act(() => tg.mainClick?.())
    await waitFor(() => expect(movementsRepo.createMovement).toHaveBeenCalledTimes(2))
    expect(screen.queryByText(t.tg.auto.recoveredSave)).not.toBeInTheDocument()
  })
})

async function openChiqim() {
  open()
  await pickMaterial('Sement')
  fireEvent.click(screen.getByRole('button', { name: t.movements.types.chiqim }))
}

describe('4: chiqim — qoldiq yuklanmasdan manfiy qoldiq tasdig\'i o\'tkazib yuborilmaydi', () => {
  it('qoldiq yuklanguncha bosish e\'tiborsiz; yuklangach — "Baribir chiqim" tasdig\'i so\'raladi', async () => {
    const stock = deferred<string>()
    vi.mocked(stockRepo.getStock).mockReturnValue(stock.promise)
    await openChiqim()
    typeQty('1000')
    await waitFor(() => expect(tg.mainClick).not.toBeNull())
    act(() => tg.mainClick?.())
    expect(movementsRepo.createMovement).not.toHaveBeenCalled()
    expect(screen.queryByTestId('negative-warning')).not.toBeInTheDocument()

    await act(async () => stock.resolve('1'))
    act(() => tg.mainClick?.())
    expect(await screen.findByTestId('negative-warning')).toBeInTheDocument()
    expect(movementsRepo.createMovement).not.toHaveBeenCalled()
  })

  it('qoldiqni yuklab bo\'lmadi — neytral: saqlanadi', async () => {
    vi.mocked(stockRepo.getStock).mockRejectedValue(new RepoError('network'))
    await openChiqim()
    typeQty('1000')
    await waitFor(() => expect(tg.app?.MainButton.hideProgress).toHaveBeenCalled())
    act(() => tg.mainClick?.())
    await waitFor(() => expect(movementsRepo.createMovement).toHaveBeenCalledTimes(1))
  })
})

describe('7: obyekt almashganda manfiy qoldiq tasdig\'i bekor bo\'ladi', () => {
  it('"Baribir chiqim" so\'ralgan — boshqa obyekt tanlansa ogohlantirish yo\'qoladi', async () => {
    vi.mocked(objectsRepo.listObjects).mockResolvedValue([objA, objB])
    vi.mocked(stockRepo.getStock).mockResolvedValue('1')
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Obyekt A' }))
    await pickMaterial('Sement')
    fireEvent.click(screen.getByRole('button', { name: t.movements.types.chiqim }))
    typeQty('1000')
    await waitFor(() => expect(tg.app?.MainButton.hideProgress).toHaveBeenCalled())
    act(() => tg.mainClick?.())
    expect(await screen.findByTestId('negative-warning')).toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('button', { name: tm.change })[0]!)
    fireEvent.click(await screen.findByRole('button', { name: 'Obyekt B' }))
    await waitFor(() => expect(screen.queryByTestId('negative-warning')).not.toBeInTheDocument())
    expect(tg.app?.MainButton.setText).toHaveBeenLastCalledWith(tm.saveChiqim)
  })
})

describe('11: "Orqaga" — kiritilgan miqdor ham tozalanadi', () => {
  it('materialdan chiqib qayta kirilganda miqdor bo\'sh', async () => {
    open()
    await pickMaterial('Sement')
    typeQty('7')
    fireEvent.click(screen.getAllByRole('button', { name: tm.change }).at(-1)!)
    await pickMaterial('Sement')
    expect(screen.getByLabelText(tm.qty)).toHaveValue('')
  })
})
