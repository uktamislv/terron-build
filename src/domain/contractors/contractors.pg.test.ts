// @vitest-environment node
// Ustalar formulalarini haqiqiy PostgreSQL `numeric` / `timestamptz` (PGlite) bilan solishtirish.
// SQL ifodalar — docs/contractors-design.md dagi (migratsiya 20261115000001_contractors.sql shunday yozilishi kerak).
// Umumiy vektorlar (parityVectors.ts) + deterministik tasodifiy holatlar.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cmp } from '../decimal'
import { overPlanPct, planProgress } from './overPlan'
import { OVER_PLAN_VECTORS, PROGRESS_VECTORS, SELF_ACCEPT_VECTORS, WORK_AMOUNT_VECTORS } from './parityVectors'
import { workAmount } from './workAmount'

let db: PGlite

beforeAll(async () => {
  db = await PGlite.create()
}, 120_000)

afterAll(async () => {
  await db?.close()
})

/** mulberry32 — deterministik PRNG */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randInt(rnd: () => number, min: number, max: number): number {
  return min + Math.floor(rnd() * (max - min + 1))
}

/** Musbat o'nlik: butun qism ≤ maxInt raqam, kasr ≤ maxFrac xona; ba'zan oxiri 5. */
function randDec(rnd: () => number, maxInt: number, maxFrac: number): string {
  for (;;) {
    let int = ''
    for (let i = randInt(rnd, 0, maxInt); i > 0; i--) int += String(randInt(rnd, 0, 9))
    let frac = ''
    for (let i = randInt(rnd, 0, maxFrac); i > 0; i--) frac += String(randInt(rnd, 0, 9))
    if (frac.length > 0 && rnd() < 0.3) frac = frac.slice(0, -1) + '5'
    const s = `${int.replace(/^0+/, '') || '0'}${frac ? `.${frac}` : ''}`
    if (!/^[0.]*$/.test(s)) return s
  }
}

const N = 300

const AMOUNT_SQL = `select round(q * r, 2)::numeric(18,2)::text as v from (select $1::numeric(20,6) as q, $2::numeric(18,2) as r) x`
const OVER_SQL = `select round((a - p) * 100 / p, 2)::text as v from (select $1::numeric(20,6) as p, $2::numeric(20,6) as a) x`
const PROGRESS_SQL = `select round(a * 100 / p, 2)::text as v from (select $1::numeric(20,6) as p, $2::numeric(20,6) as a) x`

async function sqlValue(sql: string, params: string[]): Promise<string | 'overflow'> {
  try {
    return (await db.query<{ v: string }>(sql, params)).rows[0]!.v
  } catch (e) {
    if (String(e).includes('overflow')) return 'overflow'
    throw e
  }
}

describe('ustalar formulalari = PostgreSQL (PGlite)', () => {
  it('workAmount vektorlari = round(qty * rate, 2)::numeric(18,2)', async () => {
    for (const v of WORK_AMOUNT_VECTORS) {
      const sql = await sqlValue(AMOUNT_SQL, [v.qty, v.rate])
      if (v.amount === 'overflow') expect(sql, v.name).toBe('overflow')
      else expect(sql !== 'overflow' && cmp(sql, v.amount) === 0, `${v.name}: ${sql}`).toBe(true)
    }
  })

  it(`workAmount — ${N} tasodifiy holat`, async () => {
    const rnd = prng(20261115)
    for (let i = 0; i < N; i++) {
      const qty = randDec(rnd, rnd() < 0.1 ? 14 : 5, 6)
      const rate = randDec(rnd, rnd() < 0.1 ? 16 : 8, 2)
      const sql = await sqlValue(AMOUNT_SQL, [qty, rate])
      if (sql === 'overflow') {
        expect(() => workAmount(qty, rate), `${qty} × ${rate}`).toThrow(/sig'maydi/)
      } else {
        expect(cmp(workAmount(qty, rate), sql), `${qty} × ${rate}`).toBe(0)
      }
    }
  })

  it('overPlanPct / planProgress vektorlari', async () => {
    for (const v of OVER_PLAN_VECTORS) {
      if (v.planned === null || v.expect === null) continue
      const sql = await sqlValue(OVER_SQL, [v.planned, v.accepted])
      expect(cmp(overPlanPct(v.planned, v.accepted), sql as string), v.name).toBe(0)
      expect(cmp(v.expect.overPct, sql as string), v.name).toBe(0)
    }
    for (const v of PROGRESS_VECTORS) {
      if (v.pct === null || v.planned === null) continue
      const sql = await sqlValue(PROGRESS_SQL, [v.planned, v.accepted])
      expect(cmp(v.pct, sql as string), `${v.accepted}/${v.planned}`).toBe(0)
    }
  })

  it(`overPlanPct / planProgress — ${N} tasodifiy holat`, async () => {
    const rnd = prng(20261116)
    for (let i = 0; i < N; i++) {
      const planned = randDec(rnd, rnd() < 0.1 ? 14 : 5, 6)
      const accepted =
        rnd() < 0.15 ? '0' : rnd() < 0.6 ? (Number(planned) * (0.8 + rnd() * 0.4)).toFixed(6) : randDec(rnd, rnd() < 0.1 ? 14 : 5, 6)
      const over = await sqlValue(OVER_SQL, [planned, accepted])
      const prog = await sqlValue(PROGRESS_SQL, [planned, accepted])
      expect(cmp(overPlanPct(planned, accepted), over as string), `over ${accepted}/${planned}`).toBe(0)
      expect(cmp(planProgress(planned, accepted)!, prog as string), `prog ${accepted}/${planned}`).toBe(0)
    }
  })

  it("usta_ozi_qabul vektorlari = paid_at between accepted_at ∓ interval 'N days'", async () => {
    for (const v of SELF_ACCEPT_VECTORS) {
      const by = v.acceptance.acceptedBy
      let flagged = false
      for (const p of v.payments) {
        const r = await db.query<{ m: boolean }>(
          `select coalesce($1::text = $2::text and $3::text = $4::text
                    and $5::timestamptz between $6::timestamptz - make_interval(days => $7::int)
                                            and $6::timestamptz + make_interval(days => $7::int), false) as m`,
          [by, p.payerId, v.acceptance.contractorId, p.contractorId, p.paidAt, v.acceptance.acceptedAt, v.windowDays],
        )
        flagged ||= r.rows[0]!.m
      }
      expect(flagged, v.name).toBe(v.flagged)
    }
  })
})
