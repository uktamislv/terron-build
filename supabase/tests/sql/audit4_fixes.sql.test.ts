// Audit tuzatishlari, 4-tur — 20261114000001_audit4_fixes.sql (shartnoma: docs/audit-fixes.md → "4-tur").
//   F1  profiles: telefon boshqa firmada — 23505 phone_in_other_company
//   F2  xarid xaridori almashsa — payment_source qayta aniqlanadi
//   F3  chek keshi: receipt_total / seller_tin faqat keshdan (null ham)
//   F4  open_purchases_for_my_objects(p_company_id)
//   F5  private.report_company(uuid) o'chirilgan
//   F6  purchase_* yordamchilari — firma xaridning o'zidan
//   F8  evaluate_due_purchases — oyna greatest(purchased_at, created_at)
//   F9  photos_insert — super_admin boshqa firma papkasiga
//   F10 auth.users — Telegram akkauntiga parol o'rnatib bo'lmaydi
//   F11 estimate_create_materials — faqat raqamli shifr bo'yicha moslamaydi
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asService, asUser, createDb, one, rows, scalar, type Db, type Queryable, type Row, type Tx, type UserRole } from './_harness'
import { res, sys, system } from './_tx'
import { buildTwoCompanies, type CompanyFixture } from './_fixtures'

let db: Db
let A: CompanyFixture
let B: CompanyFixture

beforeAll(async () => {
  db = await createDb()
  ;({ A, B } = await buildTwoCompanies(db))
})
afterAll(async () => {
  await db?.close()
})

const P = (role: UserRole, co: CompanyFixture = A): string => co.users[role].profileId
const as = <T>(role: UserRole, fn: (tx: Tx) => Promise<T>, co: CompanyFixture = A): Promise<T> =>
  asUser(db, co.users[role].authUid, fn)
const ago = (days: number): string => new Date(Date.now() - days * 86400e3).toISOString()

let seq = 0
const uniq = (p: string): string => `${p}${++seq}${randomUUID().replace(/-/g, '').slice(0, 8)}`
/** Test uchun noyob telefon (fixture: +99893…, harness: +99890…). */
const newPhone = (): string => `+99899${String(1_000_000 + ++seq).slice(-7)}`

async function newMat(q: Queryable, co: string): Promise<{ id: string; unit: string }> {
  const id = await scalar<string>(q, `insert into public.materials (company_id, name, base_unit) values ($1, $2, 'kg') returning id`, [
    co,
    uniq('F material '),
  ])
  const unit = await scalar<string>(q, `select id from public.material_units where material_id = $1 and factor = 1`, [id])
  return { id, unit }
}

async function purchase(
  q: Queryable,
  buyer: string,
  o: { obj: string; mat: { id: string; unit: string }; qty: string; total: string; at?: string; extra?: Row },
): Promise<string> {
  const extra = o.extra ?? {}
  const cols = Object.keys(extra)
  return scalar<string>(
    q,
    `insert into public.purchases (company_id, buyer_id, object_id, material_id, unit_id, qty_input, unit_input, qty_base,
        unit_price, price_per_base, total_amount, purchased_at${cols.map((c) => `, ${c}`).join('')})
     values ($1, $2, $3, $4, $5, $6, '-', 0, 0, 0, $7, coalesce($8::timestamptz, now())${cols.map((_, i) => `, $${i + 9}`).join('')})
     returning id`,
    [A.id, buyer, o.obj, o.mat.id, o.mat.unit, o.qty, o.total, o.at ?? null, ...Object.values(extra)],
  )
}

const insProfile = `insert into public.profiles (company_id, role, full_name, phone) values ($1, 'prorab', 'F1 xodim', $2)`

// ============================================================================
// F1 — telefon boshqa firmada
// ============================================================================
describe('F1: profiles — telefon boshqa firmada (veb panel bevosita yozuvi)', () => {
  it('B admini A ning bog`lanmagan / bog`langan xodimi raqamini qo`sha olmaydi (mahalliy formatsiz ham); o`z firmasida yangi raqam — OK', async () => {
    const r = await as(
      'admin',
      async (tx) => {
        const unlinked = newPhone()
        await sys(tx, () => tx.query(insProfile, [A.id, unlinked]))
        const linked = await sys(tx, () => scalar<string>(tx, `select phone from public.profiles where id = $1`, [P('prorab', A)]))
        return {
          unlinked: await res(tx, insProfile, [B.id, unlinked]),
          linked: await res(tx, insProfile, [B.id, linked]),
          fresh: await res(tx, insProfile, [B.id, newPhone()]),
        }
      },
      B,
    )
    expect(r).toEqual({ unlinked: '23505:phone_in_other_company', linked: '23505:phone_in_other_company', fresh: 'OK:1' })
  })

  it('UPDATE phone → boshqa firma raqami — rad; ism o`zgarishi (telefon o`zgarmagan) — tekshirilmaydi', async () => {
    const r = await as(
      'admin',
      async (tx) => {
        const aPhone = await sys(tx, () => scalar<string>(tx, `select phone from public.profiles where id = $1`, [P('omborchi', A)]))
        const toOther = await res(tx, `update public.profiles set phone = $2 where id = $1`, [P('prorab', B), aPhone])
        // Oldindan mavjud to'qnashuv (trigger chetlab yozilgan) — boshqa ustunni o'zgartirish bloklanmaydi
        const legacy = await sys(tx, async () => {
          await tx.exec('set local session_replication_role = replica')
          const id = await scalar<string>(tx, `${insProfile} returning id`, [B.id, aPhone])
          await tx.exec('set local session_replication_role = origin')
          return id
        })
        const rename = await res(tx, `update public.profiles set full_name = 'Yangi ism' where id = $1`, [legacy])
        return { toOther, rename }
      },
      B,
    )
    expect(r).toEqual({ toOther: '23505:phone_in_other_company', rename: 'OK:1' })
  })

  it('o`chirilgan, auth akkauntsiz profil — raqam bo`sh; auth bog`langan o`chirilgan — band; tiklash to`qnashsa — rad', async () => {
    const r = await asService(db, async (tx) => {
      const free = newPhone()
      const a1 = await scalar<string>(tx, `${insProfile} returning id`, [A.id, free])
      await tx.query(`update public.profiles set deleted_at = now() where id = $1`, [a1])
      const reuse = await res(tx, insProfile, [B.id, free])
      // A dagi o'chirilgan profilni tiklash — raqam endi B da tirik
      const restore = await res(tx, `update public.profiles set deleted_at = null where id = $1`, [a1])

      const busy = newPhone()
      const au = await scalar<string>(tx, `insert into auth.users (email) values ($1) returning id`, [`${uniq('f1')}@test.local`])
      const a2 = await scalar<string>(
        tx,
        `insert into public.profiles (company_id, role, full_name, phone, auth_user_id) values ($1, 'prorab', 'F1', $2, $3) returning id`,
        [A.id, busy, au],
      )
      await tx.query(`update public.profiles set deleted_at = now() where id = $1`, [a2])
      const linkedDeleted = await res(tx, insProfile, [B.id, busy])
      return { reuse, restore, linkedDeleted }
    })
    expect(r).toEqual({ reuse: 'OK:1', restore: '23505:phone_in_other_company', linkedDeleted: '23505:phone_in_other_company' })
  })

  it('service_role ham, create_company ham — bir xil qoida; funksiya telefon bo`yicha qulf oladi', async () => {
    const phone = await scalar<string>(db, `select phone from public.profiles where id = $1`, [P('haydovchi', A)])
    const r = await asService(db, async (tx) => ({
      svc: await res(tx, insProfile, [B.id, phone]),
      company: await res(tx, `select public.create_company('F1 firma', 'Ism', $1)`, [phone]),
    }))
    expect(r).toEqual({ svc: '23505:phone_in_other_company', company: '23505:phone_in_other_company' })
    const def = await scalar<string>(db, `select pg_get_functiondef('private.tg_profiles_phone_other_company()'::regprocedure)`)
    expect(def).toContain('pg_advisory_xact_lock')
    expect(def).toContain(`SET search_path TO ''`)
  })

  it('ruxsatsiz o`zgartirish avval profile_protected bilan rad etiladi (boshqa firma raqami oshkor bo`lmaydi)', async () => {
    const r = await as(
      'admin',
      async (tx) => {
        const aPhone = await sys(tx, () => scalar<string>(tx, `select phone from public.profiles where id = $1`, [P('prorab', A)]))
        return res(tx, `update public.profiles set phone = $2 where id = $1`, [P('direktor', B), aPhone])
      },
      B,
    )
    expect(r).toBe('42501:profile_protected')
  })
})

// ============================================================================
// F2 — xaridor almashsa payment_source
// ============================================================================
describe('F2: admin xaridorni almashtirsa — payment_source qayta aniqlanadi', () => {
  it('firma → podotchet (haydovchi balansi kamayadi) → firma; manba aniq berilsa — o`sha', async () => {
    const r = await as('admin', async (tx) => {
      const mat = await sys(tx, () => newMat(tx, A.id))
      const spent = (): Promise<string> =>
        scalar<string>(tx, `select coalesce((select spent_total::text from public.cash_balances where profile_id = $1), '0')`, [P('haydovchi')])
      const before = await spent()
      const p = await purchase(tx, P('taminotchi'), { obj: A.ids.obj1!, mat, qty: '1', total: '70000', extra: { payment_source: 'firma' } })
      const src = (): Promise<string> => scalar<string>(tx, `select payment_source::text from public.purchases where id = $1`, [p])
      const s0 = await src()
      await tx.query(`update public.purchases set buyer_id = $2 where id = $1`, [p, P('haydovchi')])
      const s1 = await src()
      const during = await spent()
      await tx.query(`update public.purchases set buyer_id = $2 where id = $1`, [p, P('taminotchi')])
      const s2 = await src()
      const after = await spent()
      // podotchet holatidan prorabga (unga ham pul berilgan) + manba aniq 'firma' — o'sha saqlanadi
      await tx.query(`update public.purchases set buyer_id = $2 where id = $1`, [p, P('haydovchi')])
      await tx.query(`update public.purchases set buyer_id = $2, payment_source = 'firma' where id = $1`, [p, P('prorab')])
      const s3 = await src()
      // boshqa ustun o'zgarsa (xaridor emas) — manba o'zgarmaydi
      await tx.query(`update public.purchases set note = 'izoh' where id = $1`, [p])
      const s4 = await src()
      return { srcs: [s0, s1, s2, s3, s4], delta: Number(during) - Number(before), back: Number(after) - Number(before) }
    })
    expect(r).toEqual({ srcs: ['firma', 'podotchet', 'firma', 'firma', 'firma'], delta: 70000, back: 0 })
  })
})

// ============================================================================
// F3 — chek keshi: total / STIR faqat keshdan
// ============================================================================
describe('F3: kesh qatorida total / seller_tin null — klient qiymati saqlanmaydi, rasm majburiyati ishlaydi', () => {
  it('xarid va xarajat', async () => {
    const r = await as('taminotchi', async (tx) => {
      const mat = await sys(tx, () => newMat(tx, A.id))
      const cache = async (): Promise<string> => {
        const fs = uniq('F3')
        await sys(tx, () =>
          tx.query(
            `insert into public.receipt_lookups (company_id, fiscal_sign, payload, total, seller_tin, receipt_at)
             values ($1, $2, '{"items":[{"sum":1000}]}', null, null, now())`,
            [A.id, fs],
          ),
        )
        return fs
      }
      const client = { receipt_total: 1000, seller_tin: '123456789' }
      const p = await purchase(tx, P('taminotchi'), { obj: A.ids.obj1!, mat, qty: '1', total: '1000', extra: { receipt_fiscal_sign: await cache(), ...client } })
      const e = await scalar<string>(
        tx,
        `insert into public.expenses (company_id, category_id, amount, payer_id, receipt_fiscal_sign, receipt_total, seller_tin)
         values ($1, $2, 1000, $3, $4, 1000, '123456789') returning id`,
        [A.id, A.ids.ec1, P('taminotchi'), await cache()],
      )
      const q = (t: string, id: string): Promise<Row> =>
        sys(tx, () => one(tx, `select receipt_total::text, seller_tin, receipt_verified from public.${t} where id = $1`, [id]))
      const stored = { p: await q('purchases', p), e: await q('expenses', e) }

      // Summa chegarasi 500: rasm yo'q — tasdiqlangan, lekin summasi noma'lum chek ozod qilmaydi
      await sys(tx, () => tx.query(`update public.companies set photo_required_amount = 500 where id = $1`, [A.id]))
      const pPhoto = await res(
        tx,
        `insert into public.purchases (company_id, buyer_id, object_id, material_id, unit_id, qty_input, unit_input, qty_base,
            unit_price, price_per_base, total_amount, receipt_fiscal_sign, receipt_total, seller_tin)
         values ($1, $2, $3, $4, $5, 1, '-', 0, 0, 0, 1000, $6, 1000, '123456789')`,
        [A.id, P('taminotchi'), A.ids.obj1, mat.id, mat.unit, await cache()],
      )
      const ePhoto = await res(
        tx,
        `insert into public.expenses (company_id, category_id, amount, payer_id, receipt_fiscal_sign, receipt_total, seller_tin)
         values ($1, $2, 1000, $3, $4, 1000, '123456789')`,
        [A.id, A.ids.ec1, P('taminotchi'), await cache()],
      )
      return { ...stored, pPhoto, ePhoto }
    })
    const want = { receipt_total: null, seller_tin: null, receipt_verified: true }
    expect(r).toEqual({ p: want, e: want, pPhoto: '23514:photo_required', ePhoto: '23514:photo_required' })
  })

  it('kesh qiymatlari bor — klient qiymati keshniki bilan almashtiriladi', async () => {
    const r = await as('taminotchi', async (tx) => {
      const mat = await sys(tx, () => newMat(tx, A.id))
      const fs = uniq('F3B')
      await sys(tx, () =>
        tx.query(
          `insert into public.receipt_lookups (company_id, fiscal_sign, payload, total, seller_tin, receipt_at) values ($1, $2, '{}', 1000, '305000111', now())`,
          [A.id, fs],
        ),
      )
      const p = await purchase(tx, P('taminotchi'), {
        obj: A.ids.obj1!,
        mat,
        qty: '1',
        total: '1000',
        extra: { receipt_fiscal_sign: fs, receipt_total: 5, seller_tin: '999999999' },
      })
      return sys(tx, () => one(tx, `select receipt_total::text, seller_tin, receipt_verified from public.purchases where id = $1`, [p]))
    })
    expect(r).toEqual({ receipt_total: '1000.00', seller_tin: '305000111', receipt_verified: true })
  })
})

// ============================================================================
// F4 — open_purchases_for_my_objects(p_company_id)
// ============================================================================
describe('F4: open_purchases_for_my_objects(p_company_id)', () => {
  const q = `select purchase_id from public.open_purchases_for_my_objects($1::uuid)`
  const fixture = (co: CompanyFixture): string[] => [co.ids.p_hay_obj2!, co.ids.p_tam_obj1!, co.ids.p_pro_obj1!].sort()
  const ids = async (tx: Tx, co: string | null, of: CompanyFixture): Promise<string[]> =>
    (await rows<{ purchase_id: string }>(tx, q, [co])).map((x) => x.purchase_id).filter((id) => fixture(of).includes(id)).sort()

  it('super_admin: B tanlansa — B xaridlari; null — o`z firmasi (A); admin uchun p_company_id e`tiborsiz', async () => {
    const sa = await as('super_admin', async (tx) => ({
      b: await ids(tx, B.id, B),
      bLeakA: await ids(tx, B.id, A),
      own: await ids(tx, null, A),
      noArg: (await rows<{ purchase_id: string }>(tx, `select purchase_id from public.open_purchases_for_my_objects()`))
        .map((x) => x.purchase_id)
        .filter((id) => fixture(A).includes(id)).length,
    }))
    expect(sa).toEqual({ b: fixture(B), bLeakA: [], own: fixture(A), noArg: 3 })
    const admin = await as('admin', async (tx) => ({ b: await ids(tx, B.id, B), a: await ids(tx, B.id, A) }))
    expect(admin).toEqual({ b: [], a: fixture(A) })
  })

  it('oyna: 70 kun orqa sana bilan bugun kiritilgan — ko`rinadi; 70 kun oldin kiritilgan — yo`q', async () => {
    const r = await as('admin', async (tx) => {
      const mat = await sys(tx, () => newMat(tx, A.id))
      const back = await purchase(tx, P('taminotchi'), { obj: A.ids.obj1!, mat, qty: '100', total: '1000', at: ago(70) })
      const old = await purchase(tx, P('taminotchi'), { obj: A.ids.obj1!, mat, qty: '100', total: '1000', at: ago(70) })
      await sys(tx, async () => {
        await tx.exec('set local session_replication_role = replica')
        await tx.query(`update public.purchases set created_at = purchased_at where id = $1`, [old])
        await tx.exec('set local session_replication_role = origin')
      })
      const list = (await rows<{ purchase_id: string }>(tx, q, [null])).map((x) => x.purchase_id)
      return { back: list.includes(back), old: list.includes(old) }
    })
    expect(r).toEqual({ back: true, old: false })
  })

  it('bitta imzo (uuid); anon — yo`q, authenticated — bor', async () => {
    const r = await one(
      db,
      `select (select count(*)::int from pg_proc where proname = 'open_purchases_for_my_objects') as n,
              to_regprocedure('public.open_purchases_for_my_objects()') is null as no_zero,
              has_function_privilege('anon', 'public.open_purchases_for_my_objects(uuid)', 'execute') as anon,
              has_function_privilege('authenticated', 'public.open_purchases_for_my_objects(uuid)', 'execute') as auth`,
    )
    expect(r).toEqual({ n: 1, no_zero: true, anon: false, auth: true })
  })
})

// ============================================================================
// F5 — report_company(uuid)
// ============================================================================
describe('F5: private.report_company(uuid) o`chirilgan', () => {
  it('eski variant yo`q; hech bir funksiya uni chaqirmaydi; hisobotlar ishlaydi', async () => {
    const r = await one(
      db,
      `select to_regprocedure('private.report_company(uuid)') is null as gone,
              to_regprocedure('private.report_company(uuid, uuid)') is not null as two_arg,
              (select count(*)::int from pg_proc where prosrc ~ 'report_company\\(\\s*p_object_id\\s*\\)') as callers`,
    )
    expect(r).toEqual({ gone: true, two_arg: true, callers: 0 })
    const s = await as('admin', (tx) => scalar<Row>(tx, `select public.dashboard_summary(current_date - 7, current_date)`))
    expect(s).toBeTypeOf('object')
  })
})

// ============================================================================
// F6 — xarid yordamchilari: firma xariddan
// ============================================================================
describe('F6: purchase_receipt_stats / purchase_has_receipt / purchase_unlinked_qty — firma xaridning o`zidan', () => {
  const stats = `select received_qty_base::text r, receipt_count::int c from private.purchase_receipt_stats($1, $2)`
  const has = `select private.purchase_has_receipt($1, $2) as r`
  const unl = `select private.purchase_unlinked_qty($1, $2)::text as r`

  it('super_admin: mos argument — haqiqiy qiymat; boshqa firma id si bilan — nol / null', async () => {
    const r = await as('super_admin', async (tx) => ({
      ok: await one(tx, stats, [B.id, B.ids.p_pro_obj1]),
      mismatch: await one(tx, stats, [A.id, B.ids.p_pro_obj1]),
      hasOk: await scalar(tx, has, [B.id, B.ids.p_pro_obj1]),
      hasMismatch: await scalar(tx, has, [A.id, B.ids.p_pro_obj1]),
      unlMismatch: await scalar(tx, unl, [A.id, B.ids.p_pro_obj1]),
    }))
    expect(r).toEqual({
      ok: { r: '100.000000', c: 1 },
      mismatch: { r: '0.000000', c: 0 },
      hasOk: true,
      hasMismatch: null,
      unlMismatch: '0.000000',
    })
  })

  it('A admini: B xaridi (B id si bilan ham) — nol / null; o`z xaridlari — haqiqiy', async () => {
    const r = await as('admin', async (tx) => ({
      foreign: await one(tx, stats, [B.id, B.ids.p_pro_obj1]),
      hasForeign: await scalar(tx, has, [B.id, B.ids.p_pro_obj1]),
      own: await one(tx, stats, [A.id, A.ids.p_pro_obj1]),
      hasOwn: await scalar(tx, has, [A.id, A.ids.p_pro_obj1]),
      hasNone: await scalar(tx, has, [A.id, A.ids.p_tam_obj1]),
    }))
    expect(r).toEqual({
      foreign: { r: '0.000000', c: 0 },
      hasForeign: null,
      own: { r: '100.000000', c: 1 },
      hasOwn: true,
      hasNone: false,
    })
  })

  it('purchase_receipts view — o`zgarmagan natija', async () => {
    const r = await as('admin', (tx) =>
      one(tx, `select received_qty_base::text, remaining_qty_base::text, receipt_count::int from public.purchase_receipts where purchase_id = $1`, [
        A.ids.p_pro_obj1,
      ]),
    )
    expect(r).toEqual({ received_qty_base: '100.000000', remaining_qty_base: '400.000000', receipt_count: 1 })
  })
})

// ============================================================================
// F8 — evaluate_due_purchases oynasi
// ============================================================================
describe('F8: evaluate_due_purchases — 60 kunlik oyna greatest(purchased_at, created_at) bo`yicha', () => {
  it('59,5 kun orqaga sanalab hozir kiritilgan xarid 25 soatdan keyin baholanadi; 61 kun oldin kiritilgani — yo`q', async () => {
    const r = await as('admin', (tx) =>
      system(tx, async () => {
        const mat = await newMat(tx, A.id)
        const back = await purchase(tx, P('haydovchi'), { obj: A.ids.obj3!, mat, qty: '100', total: '1000', at: ago(59.5) })
        const mat2 = await newMat(tx, A.id)
        const old = await purchase(tx, P('haydovchi'), { obj: A.ids.obj3!, mat: mat2, qty: '100', total: '1000', at: ago(61) })
        await tx.exec('set local session_replication_role = replica')
        await tx.query(`update public.purchases set created_at = purchased_at where id = $1`, [old])
        await tx.exec('set local session_replication_role = origin')
        await tx.query(`select private.evaluate_due_purchases(now() + interval '25 hours')`)
        const st = (p: string): Promise<string[]> =>
          rows<{ status: string }>(tx, `select status::text from public.alerts where purchase_id = $1 and type = 'xarid_qabul_farqi'`, [p]).then((x) =>
            x.map((y) => y.status),
          )
        return { back: await st(back), old: await st(old) }
      }),
    )
    expect(r).toEqual({ back: ['yangi'], old: [] })
  })
})

// ============================================================================
// F9 — photos_insert: super_admin boshqa firma papkasiga
// ============================================================================
describe('F9: storage photos_insert — super_admin faol firma papkasiga', () => {
  const path = (co: string, bug = false): string => `${co}/${bug ? 'bug/' : ''}2026/11/${randomUUID()}.jpg`
  const up = `insert into storage.objects (bucket_id, name, owner, owner_id) values ('photos', $1, auth.uid(), auth.uid()::text)`

  it('super_admin: B papkasi — OK (va ko`radi); yo`q / o`chirilgan firma, B ning bug/ papkasi, noto`g`ri format — rad', async () => {
    const r = await as('super_admin', async (tx) => {
      const name = path(B.id)
      const ok = await res(tx, up, [name])
      const seen = await scalar<number>(tx, `select count(*)::int from storage.objects where name = $1`, [name])
      const deletedCo = await sys(tx, async () => {
        const id = await scalar<string>(tx, `insert into public.companies (name) values ('F9 ochirilgan') returning id`)
        await tx.query(`update public.companies set deleted_at = now() where id = $1`, [id])
        return id
      })
      return {
        ok,
        seen,
        missing: await res(tx, up, [path(randomUUID())]),
        deleted: await res(tx, up, [path(deletedCo)]),
        bug: await res(tx, up, [path(B.id, true)]),
        flat: await res(tx, up, [`${B.id}/rasm.jpg`]),
        ownBug: await res(tx, up, [path(A.id, true)]),
      }
    })
    expect(r).toEqual({ ok: 'OK:1', seen: 1, missing: '42501:', deleted: '42501:', bug: '42501:', flat: '42501:', ownBug: 'OK:1' })
  })

  it('admin / prorab — boshqa firma papkasiga rad (o`zgarmagan)', async () => {
    expect(await as('admin', (tx) => res(tx, up, [path(B.id)]))).toBe('42501:')
    expect(await as('prorab', (tx) => res(tx, up, [path(B.id)]))).toBe('42501:')
    expect(await as('prorab', (tx) => res(tx, up, [path(A.id)]))).toBe('OK:1')
  })
})

// ============================================================================
// F10 — auth.users: Telegram akkauntiga parol yo'q
// ============================================================================
describe('F10: auth.users — kind = tg akkauntiga parol o`rnatib bo`lmaydi', () => {
  const inTx = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
    db.transaction(async (tx) => {
      const out = await fn(tx)
      await tx.rollback()
      return out
    })
  const mk = (tx: Tx, meta: Row, pw: string | null = 'hash-0'): Promise<string> =>
    scalar<string>(tx, `insert into auth.users (email, raw_app_meta_data, encrypted_password) values ($1, $2::jsonb, $3) returning id`, [
      `${uniq('f10')}@tg.terron-build.invalid`,
      JSON.stringify(meta),
      pw,
    ])
  const setPw = `update auth.users set encrypted_password = $2 where id = $1`

  it('tg: parol almashtirish — 42501 tg_password_forbidden; boshqa ustunlar, null parol, o`chirish — OK', async () => {
    const r = await inTx(async (tx) => {
      const id = await mk(tx, { kind: 'tg', tg_user_id: 777 })
      const legacy = await mk(tx, { tg_user_id: 778 })
      return {
        pw: await res(tx, setPw, [id, 'hash-1']),
        legacyPw: await res(tx, setPw, [legacy, 'hash-1']),
        signIn: await res(tx, `update auth.users set last_sign_in_at = now(), email_confirmed_at = now() where id = $1`, [id]),
        samePw: await res(tx, setPw, [id, 'hash-0']),
        clear: await res(tx, setPw, [id, null]),
        del: await res(tx, `delete from auth.users where id = $1`, [legacy]),
      }
    })
    expect(r).toEqual({
      pw: '42501:tg_password_forbidden',
      legacyPw: '42501:tg_password_forbidden',
      signIn: 'OK:1',
      samePw: 'OK:1',
      clear: 'OK:1',
      del: 'OK:1',
    })
  })

  it('set_login: avval kind = web (metadata), keyin parol — OK; bitta UPDATE da ikkalasi — OK; web foydalanuvchi — OK', async () => {
    const r = await inTx(async (tx) => {
      const twoStep = await mk(tx, { kind: 'tg', tg_user_id: 1 })
      await tx.query(`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"kind":"web","tg_user_id":null}' where id = $1`, [twoStep])
      const oneStep = await mk(tx, { kind: 'tg', tg_user_id: 2 })
      const web = await mk(tx, { kind: 'web' })
      const none = await mk(tx, {}, null)
      return {
        twoStep: await res(tx, setPw, [twoStep, 'hash-2']),
        oneStep: await res(tx, `update auth.users set raw_app_meta_data = '{"kind":"web"}', encrypted_password = 'hash-3' where id = $1`, [oneStep]),
        web: await res(tx, setPw, [web, 'hash-4']),
        none: await res(tx, setPw, [none, 'hash-5']),
      }
    })
    expect(r).toEqual({ twoStep: 'OK:1', oneStep: 'OK:1', web: 'OK:1', none: 'OK:1' })
  })

  it('trigger va funksiya: security definer, search_path bo`sh, faqat encrypted_password o`zgarganda', async () => {
    const r = await one(
      db,
      `select p.prosecdef as definer, p.proconfig as cfg,
              pg_get_triggerdef(t.oid) as def,
              has_function_privilege('authenticated', p.oid, 'execute') as auth_exec
         from pg_trigger t join pg_proc p on p.oid = t.tgfoid
        where t.tgname = 'terron_block_tg_password' and t.tgrelid = 'auth.users'::regclass`,
    )
    expect(r.definer).toBe(true)
    expect(r.cfg).toEqual(['search_path=""'])
    expect(String(r.def)).toMatch(/BEFORE UPDATE OF encrypted_password ON auth\.users/)
    expect(String(r.def).replace(/[()]|::text/g, '')).toContain('WHEN old.encrypted_password IS DISTINCT FROM new.encrypted_password')
    expect(r.auth_exec).toBe(false)
  })
})

describe('F11: estimate_create_materials — raqamli shifr', () => {
  const CREATE = `select public.estimate_create_materials($1::jsonb) as r`
  type Out = { key: string; material_id: string; created: boolean }[]

  it('raqamli shifr band bo`lsa — boshqa nom yangi material bo`ladi; nom mos — topiladi; harfli shifr — shifr bo`yicha', async () => {
    const r = await as('admin', async (tx) => {
      const digits = String(100_000 + (++seq % 900_000)).padStart(6, '0') + String(seq)
      const water = uniq('Suv F11 ')
      const [first] = await scalar<Out>(tx, CREATE, [JSON.stringify([{ key: '1', name: water, base_unit: 'm³', code: digits }])])
      const [other] = await scalar<Out>(tx, CREATE, [JSON.stringify([{ key: '2', name: uniq('Mix F11 '), base_unit: 'kg', code: ` ${digits} ` }])])
      const [same] = await scalar<Out>(tx, CREATE, [JSON.stringify([{ key: '3', name: water, base_unit: 'm³', code: digits }])])
      const lettered = uniq('Ш-') // harfli
      const [l1] = await scalar<Out>(tx, CREATE, [JSON.stringify([{ key: '4', name: uniq('Kabel F11 '), base_unit: 'm', code: lettered }])])
      const [l2] = await scalar<Out>(tx, CREATE, [JSON.stringify([{ key: '5', name: uniq('Boshqa F11 '), base_unit: 'm', code: lettered }])])
      const codeOwner = await scalar<string>(
        tx,
        `select material_id from public.material_aliases where lang = 'code' and alias = $1 and deleted_at is null`,
        [digits],
      )
      return { first: first!, other: other!, same: same!, l1: l1!, l2: l2!, codeOwner }
    })
    expect(r.first.created).toBe(true)
    expect(r.other.created).toBe(true)
    expect(r.other.material_id).not.toBe(r.first.material_id)
    // Shifr band — ikkinchi materialga yozilmaydi, birinchisida qoladi
    expect(r.codeOwner).toBe(r.first.material_id)
    expect(r.same).toMatchObject({ material_id: r.first.material_id, created: false })
    expect(r.l2).toMatchObject({ material_id: r.l1.material_id, created: false })
  })
})
