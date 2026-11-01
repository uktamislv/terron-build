import { saveCountItem } from './inventoryRepo'

type Call = [string, ...unknown[]]

const fake = vi.hoisted(() => ({
  calls: [] as [string, ...unknown[]][],
  results: [] as unknown[],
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
      return fakeQuery(fake.calls, () => fake.results.shift())
    },
  }),
}))

beforeEach(() => {
  fake.calls.length = 0
  fake.results.length = 0
})

const rawItem = {
  id: 'it-old',
  inventory_count_id: 'ic1',
  material_id: 'm-sem',
  qty_counted: '100',
  qty_input: '2',
  unit_id: 'u-qop',
  updated_at: '2026-10-25T05:00:00Z',
  material: { name: 'Sement', base_unit: 'kg' },
}

const input = { id: 'it-new', exists: false, companyId: 'c', countId: 'ic1', materialId: 'm-sem', unitId: 'u-qop', qtyInput: '2' }

describe('inventoryRepo.saveCountItem (round 4)', () => {
  it('shu material uchun boshqa id bilan qator bor (count_material_key) — o‘sha qator yangilanadi', async () => {
    fake.results.push({
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint "inventory_count_items_count_material_key"', hint: null },
    })
    fake.results.push({ data: { id: 'it-old' }, error: null })
    fake.results.push({ data: rawItem, error: null })
    const saved = await saveCountItem(input)
    expect(saved.id).toBe('it-old')
    expect(fake.calls).toContainEqual(['eq', 'inventory_count_id', 'ic1'])
    expect(fake.calls).toContainEqual(['eq', 'material_id', 'm-sem'])
    expect(fake.calls).toContainEqual(['update', { unit_id: 'u-qop', qty_input: '2' }])
    expect(fake.calls).toContainEqual(['eq', 'id', 'it-old'])
  })

  it('qator topilmasa — duplicate xatosi', async () => {
    fake.results.push({
      data: null,
      error: { code: '23505', message: 'violates "inventory_count_items_count_material_key"', hint: null },
    })
    fake.results.push({ data: null, error: null })
    await expect(saveCountItem(input)).rejects.toMatchObject({ code: 'duplicate' })
  })
})
