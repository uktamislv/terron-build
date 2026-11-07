// Ustalar (yollanma ishchilar) — 20261115000001_contractors.sql
// (shartnoma: docs/contractors-design.md; baza tomoni — docs/db-design.md → "Ustalar").
// RLS — har rol va firma izolyatsiyasi; guardlar (kelishuvdan nusxa, yopilgan kelishuv, nofaol usta);
// qoidalar (usta_avans_ortiq, ish_rejadan_ortiq, usta_ozi_qabul, takroriy, boshqa nomidan, yozuv_*);
// podotchet; correct_entry / cancel_own_entry; tiklash; audit; dashboard va kunlik hisobot.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asUser, createDb, one, rows, scalar, type Db, type Row, type Tx, type UserRole } from './_harness'
import { raw, res, switchUid, sys } from './_tx'
import { buildTwoCompanies, ROLES, type CompanyFixture } from './_fixtures'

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
const to = (tx: Tx, role: UserRole, co: CompanyFixture = A): Promise<void> => switchUid(tx, co.users[role].authUid)
const photoPath = (co = A.id): string => `${co}/2026/10/${randomUUID()}.jpg`
const sha = (c: string): string => c.repeat(64)

const cols = (row: Row): { names: string; ph: string; vals: unknown[] } => {
  const k = Object.keys(row)
  return { names: k.join(', '), ph: k.map((_, i) => `$${i + 1}`).join(', '), vals: Object.values(row) }
}
/** Joriy foydalanuvchi nomidan qator (RLS bilan); id qaytaradi. */
async function add(tx: Tx, table: string, row: Row): Promise<string> {
  const c = cols({ company_id: A.id, ...row })
  return scalar<string>(tx, `insert into public.${table} (${c.names}) values (${c.ph}) returning id`, c.vals)
}
function tryAdd(tx: Tx, table: string, row: Row): Promise<string> {
  const c = cols({ company_id: A.id, ...row })
  return res(tx, `insert into public.${table} (${c.names}) values (${c.ph})`, c.vals)
}
const accept = (tx: Tx, row: Row): Promise<string> => add(tx, 'work_acceptances', { qty: 1, ...row })
const pay = (tx: Tx, row: Row): Promise<string> => add(tx, 'contractor_payments', { amount: 1000, ...row })
/** Superuser sifatida storage obyekti (rasm yuklangan). */
async function upload(tx: Tx, path: string, ownerUid: string): Promise<void> {
  await sys(tx, async () => {
    await tx.query(`insert into storage.objects (bucket_id, name, owner_id) values ('photos', $1, $2)`, [path, ownerUid])
  })
}
const alertsOf = (tx: Tx, type: string, key?: [string, string]): Promise<Row[]> =>
  sys(tx, () =>
    rows(
      tx,
      `select id, type::text, severity::text, status::text, object_id, details
         from public.alerts
        where company_id = $1 and type::text = $2 and ($3::text is null or details ->> $3 = $4)
        order by created_at, status desc, id`,
      [A.id, type, key?.[0] ?? null, key?.[1] ?? null],
    ),
  )
/** Yangi usta + kelishuv (admin nomidan, shu tx ichida). */
async function newAgreement(tx: Tx, v: Row = {}): Promise<{ ct: string; ag: string }> {
  const ct = await sys(tx, () =>
    scalar<string>(tx, `insert into public.contractors (company_id, name) values ($1, $2) returning id`, [A.id, `U ${randomUUID()}`]),
  )
  const ag = await sys(tx, () => {
    const c = cols({
      company_id: A.id,
      contractor_id: ct,
      object_id: A.ids.obj1,
      work_name: 'Suvoq',
      unit: 'm²',
      rate: 10_000,
      ...v,
    })
    return scalar<string>(tx, `insert into public.contractor_agreements (${c.names}) values (${c.ph}) returning id`, c.vals)
  })
  return { ct, ag }
}

// ============================================================================
// Sxema
// ============================================================================
describe('sxema', () => {
  it('jadvallar: RLS enable + force, triggerlar, enum, numeric', async () => {
    for (const t of ['contractors', 'contractor_agreements', 'work_acceptances', 'contractor_payments']) {
      expect(await one(db, `select relrowsecurity, relforcerowsecurity from pg_class where oid = ('public.' || $1)::regclass`, [t])).toEqual({
        relrowsecurity: true,
        relforcerowsecurity: true,
      })
    }
    const tg = async (t: string): Promise<string[]> =>
      (await rows<{ tgname: string }>(db, `select tgname from pg_trigger where tgrelid = ('public.' || $1)::regclass and not tgisinternal order by 1`, [t])).map(
        (r) => r.tgname,
      )
    expect(await tg('work_acceptances')).toEqual([
      'a_before_insert', 'a_before_update', 'a_block_delete', 'a_block_truncate',
      'b_contractor_guard', 'b_op_date', 'b_photo_hash_client', 'b_photo_path',
      'z_audit', 'zz_contractor_rules_ins', 'zz_contractor_rules_upd', 'zz_deleted_alert',
      'zz_other_actor_ins', 'zz_other_actor_upd', 'zz_photo_hash_ins', 'zz_photo_hash_upd', 'zz_posted_change',
    ])
    expect(await tg('contractor_payments')).toEqual([
      'a_before_insert', 'a_before_update', 'a_block_delete', 'a_block_truncate',
      'b_contractor_guard', 'b_op_date', 'b_payer_guard', 'b_photo_hash_client', 'b_photo_path',
      'z_audit', 'zz_contractor_rules_ins', 'zz_contractor_rules_upd', 'zz_deleted_alert',
      'zz_other_actor_ins', 'zz_other_actor_upd', 'zz_photo_hash_ins', 'zz_photo_hash_upd', 'zz_posted_change',
    ])
    const types = await scalar<string[]>(db, `select enum_range(null::public.alert_type)::text[]`)
    for (const t of ['usta_avans_ortiq', 'ish_rejadan_ortiq', 'usta_ozi_qabul']) expect(types).toContain(t)
    expect(
      await rows(
        db,
        `select table_name, column_name from information_schema.columns
          where table_schema = 'public'
            and table_name in ('contractors', 'contractor_agreements', 'work_acceptances', 'contractor_payments',
                               'contractor_balances', 'contractor_totals')
            and data_type in ('real', 'double precision')`,
      ),
    ).toEqual([])
    expect(await scalar<string>(db, `select contractor_advance_limit::text from public.companies where id = $1`, [A.id])).toBe('0.00')
  })

  it('fixture: kelishuvdan nusxa — contractor_id, object_id, rate, amount', async () => {
    const r = await one(
      db,
      `select contractor_id, object_id, rate::text, amount::text from public.work_acceptances where id = $1`,
      [A.ids.wa_obj1],
    )
    expect(r).toEqual({ contractor_id: A.ids.ct1, object_id: A.ids.obj1, rate: '100000.00', amount: '1000000.00' })
    expect(await scalar(db, `select object_id from public.contractor_payments where id = $1`, [A.ids.cp_obj1])).toBe(A.ids.obj1)
  })
})

// ============================================================================
// RLS — har rol, firma izolyatsiyasi
// ============================================================================
describe('RLS', () => {
  it('ko`rish: har rol — 4 jadval va balans view; boshqa firma — hech narsa', async () => {
    const L = {
      contractors: ['ct1', 'ct2', 'ct3'],
      contractor_agreements: ['ag_obj1', 'ag_obj2', 'ag_obj3'],
      work_acceptances: ['wa_obj1', 'wa_obj2'],
      contractor_payments: ['cp_obj1', 'cp_obj2'],
    } as const
    const out: Record<string, Record<string, unknown>> = {}
    for (const role of ROLES) {
      out[role] = await as(role, async (tx) => {
        const r: Record<string, unknown> = {}
        for (const [t, labels] of Object.entries(L)) {
          const seen = new Set((await rows<{ id: string }>(tx, `select id from public.${t} where company_id = $1`, [A.id])).map((x) => x.id))
          r[t] = labels.filter((l) => seen.has(A.ids[l]!))
        }
        r.balances = await scalar<number>(tx, `select count(*)::int from public.contractor_balances where company_id = $1`, [A.id])
        let other = 0
        for (const t of [...Object.keys(L), 'contractor_balances', 'contractor_totals']) {
          other += await scalar<number>(tx, `select count(*)::int from public.${t} where company_id = $1`, [B.id])
        }
        r.otherCo = other
        return r
      })
    }
    const all = {
      contractors: [...L.contractors],
      contractor_agreements: [...L.contractor_agreements],
      work_acceptances: [...L.work_acceptances],
      contractor_payments: [...L.contractor_payments],
      balances: 2,
    }
    const none = { contractors: [], contractor_agreements: [], work_acceptances: [], contractor_payments: [], balances: 0, otherCo: 0 }
    expect(out).toEqual({
      super_admin: { ...all, otherCo: 3 + 3 + 2 + 2 + 2 + 2 },
      admin: { ...all, otherCo: 0 },
      direktor: { ...all, otherCo: 0 },
      buxgalter: { ...all, otherCo: 0 },
      // prorab — obj1 a'zosi: ct1 (obj1 kelishuvi), ag_obj1, wa_obj1, cp_obj1
      prorab: {
        contractors: ['ct1'],
        contractor_agreements: ['ag_obj1'],
        work_acceptances: ['wa_obj1'],
        contractor_payments: ['cp_obj1'],
        balances: 1,
        otherCo: 0,
      },
      taminotchi: none,
      omborchi: none,
      haydovchi: none,
      tekshiruvchi: none,
    })
  })

  it('qo`shish: usta / kelishuv — admin, buxgalter; qabul — admin, prorab (a`zo obyekt); to`lov — admin, buxgalter, prorab (o`z nomidan)', async () => {
    const out: Record<string, Record<string, string>> = {}
    for (const role of ROLES) {
      out[role] = await as(role, async (tx) => ({
        ct: await tryAdd(tx, 'contractors', { name: `Yangi ${role}`, created_by: P(role) }),
        ag: await tryAdd(tx, 'contractor_agreements', {
          contractor_id: A.ids.ct1, object_id: A.ids.obj2, work_name: 'Ish', unit: 'kun', rate: 1, created_by: P(role),
        }),
        wa1: await tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj1, qty: 1, created_by: P(role) }),
        wa2: await tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj2, qty: 1, created_by: P(role) }),
        cp1: await tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj1, amount: 1000, payer_id: P(role), created_by: P(role) }),
        cp2: await tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj2, amount: 1000, payer_id: P(role), created_by: P(role) }),
        // kelishuvsiz, obyekt bevosita (ct1 ning obj3 da kelishuvi bor)
        cpNone: await tryAdd(tx, 'contractor_payments', {
          contractor_id: A.ids.ct1, object_id: A.ids.obj3, amount: 1000, payer_id: P(role), created_by: P(role),
        }),
        cpOther: await tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj1, amount: 1000, payer_id: P('admin'), created_by: P(role) }),
        otherCo: await res(tx, `insert into public.contractors (company_id, name, created_by) values ($1, 'X', $2)`, [B.id, P(role)]),
      }))
    }
    const no = {
      ct: '42501:', ag: '42501:', wa1: '42501:', wa2: '42501:', cp1: '42501:', cp2: '42501:', cpNone: '42501:', cpOther: '42501:', otherCo: '42501:',
    }
    expect(out).toEqual({
      super_admin: { ct: 'OK:1', ag: 'OK:1', wa1: 'OK:1', wa2: 'OK:1', cp1: 'OK:1', cp2: 'OK:1', cpNone: 'OK:1', cpOther: 'OK:1', otherCo: 'OK:1' },
      admin: { ct: 'OK:1', ag: 'OK:1', wa1: 'OK:1', wa2: 'OK:1', cp1: 'OK:1', cp2: 'OK:1', cpNone: 'OK:1', cpOther: 'OK:1', otherCo: '42501:' },
      buxgalter: { ...no, ct: 'OK:1', ag: 'OK:1', cp1: 'OK:1', cp2: 'OK:1', cpNone: 'OK:1' },
      prorab: { ...no, wa1: 'OK:1', cp1: 'OK:1' },
      direktor: no,
      taminotchi: no,
      omborchi: no,
      haydovchi: no,
      tekshiruvchi: no,
    })
  })

  it('o`zgartirish: qabul / to`lov — faqat admin; usta / kelishuv — admin, buxgalter; boshqa firma — 0 qator', async () => {
    const out: Record<string, string[]> = {}
    for (const role of ROLES) {
      out[role] = await as(role, async (tx) => [
        await res(tx, `update public.contractors set note = 'x' where id = $1`, [A.ids.ct1]),
        await res(tx, `update public.contractor_agreements set note = 'x' where id = $1`, [A.ids.ag_obj1]),
        await res(tx, `update public.work_acceptances set note = 'x' where id = $1`, [A.ids.wa_obj1]),
        await res(tx, `update public.contractor_payments set note = 'x' where id = $1`, [A.ids.cp_obj1]),
        await res(tx, `update public.work_acceptances set note = 'x' where id = $1`, [B.ids.wa_obj1]),
      ])
    }
    for (const role of ROLES) {
      const admin = role === 'admin' || role === 'super_admin'
      const ed = admin || role === 'buxgalter'
      expect(out[role], role).toEqual([
        ed ? 'OK:1' : 'OK:0',
        ed ? 'OK:1' : 'OK:0',
        admin ? 'OK:1' : 'OK:0',
        admin ? 'OK:1' : 'OK:0',
        role === 'super_admin' ? 'OK:1' : 'OK:0',
      ])
    }
  })

  it('kompozit FK: boshqa firma kelishuvi / ustasi / obyekti — rad', async () => {
    const r = await as('admin', async (tx) => ({
      ag: await tryAdd(tx, 'contractor_agreements', {
        contractor_id: B.ids.ct1, object_id: A.ids.obj1, work_name: 'x', unit: 'kun', rate: 1, created_by: P('admin'),
      }),
      obj: await tryAdd(tx, 'contractor_agreements', {
        contractor_id: A.ids.ct1, object_id: B.ids.obj1, work_name: 'x', unit: 'kun', rate: 1, created_by: P('admin'),
      }),
      wa: await tryAdd(tx, 'work_acceptances', { agreement_id: B.ids.ag_obj1, qty: 1, created_by: P('admin') }),
      cp: await tryAdd(tx, 'contractor_payments', { contractor_id: B.ids.ct1, object_id: A.ids.obj1, amount: 1, created_by: P('admin') }),
    }))
    expect(r).toEqual({ ag: '23503:', obj: '23503:', wa: '23503:contractor_agreement_not_found', cp: '23503:' })
  })

  it('grantlar: DELETE yo`q; anon — hech narsa; view — authenticated select', async () => {
    for (const t of ['contractors', 'contractor_agreements', 'work_acceptances', 'contractor_payments']) {
      expect(await scalar<boolean>(db, `select has_table_privilege('authenticated', $1, 'delete')`, [`public.${t}`])).toBe(false)
      expect(await scalar<boolean>(db, `select has_table_privilege('anon', $1, 'select')`, [`public.${t}`])).toBe(false)
    }
    for (const v of ['contractor_balances', 'contractor_totals']) {
      expect(await scalar<boolean>(db, `select has_table_privilege('anon', $1, 'select')`, [`public.${v}`])).toBe(false)
      expect(await scalar<boolean>(db, `select has_table_privilege('authenticated', $1, 'select')`, [`public.${v}`])).toBe(true)
    }
  })
})

// ============================================================================
// Guardlar
// ============================================================================
describe('guardlar', () => {
  it('qabul: contractor_id / object_id / rate / amount — kelishuvdan; narx o`zgarsa eski qabul o`zgarmaydi', async () => {
    const r = await as('prorab', async (tx) => {
      const id = await accept(tx, {
        agreement_id: A.ids.ag_obj1,
        qty: 2.5,
        contractor_id: A.ids.ct2,
        object_id: A.ids.obj2,
        rate: 1,
        amount: 5,
        accepted_by: P('admin'),
        created_by: P('prorab'),
      })
      const row = (): Promise<Row> =>
        sys(tx, () =>
          one(tx, `select contractor_id, object_id, rate::text, amount::text, accepted_by from public.work_acceptances where id = $1`, [id]),
        )
      const r1 = await row()
      await to(tx, 'admin')
      await tx.query(`update public.contractor_agreements set rate = 200000 where id = $1`, [A.ids.ag_obj1])
      await tx.query(`update public.work_acceptances set amount = 1, rate = 1 where id = $1`, [id])
      const r2 = await row()
      await tx.query(`update public.work_acceptances set qty = 3 where id = $1`, [id])
      const r3 = await row()
      const fresh = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 1, created_by: P('admin') })
      const r4 = await sys(tx, () => one(tx, `select rate::text, amount::text, accepted_by from public.work_acceptances where id = $1`, [fresh]))
      const odd = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 0.333333, created_by: P('admin') })
      const r5 = await sys(tx, () => scalar<string>(tx, `select amount::text from public.work_acceptances where id = $1`, [odd]))
      return { r1, r2, r3, r4, r5 }
    })
    expect(r.r1).toEqual({ contractor_id: A.ids.ct1, object_id: A.ids.obj1, rate: '100000.00', amount: '250000.00', accepted_by: P('prorab') })
    expect(r.r2).toMatchObject({ rate: '100000.00', amount: '250000.00' })
    expect(r.r3).toMatchObject({ rate: '100000.00', amount: '300000.00' })
    expect(r.r4).toEqual({ rate: '200000.00', amount: '200000.00', accepted_by: P('admin') })
    // round(0.333333 × 200 000, 2)
    expect(r.r5).toBe('66666.60')
  })

  it('yopilgan kelishuv, nofaol / o`chirilgan usta, o`chirilgan kelishuv, ishlatilgan kelishuv', async () => {
    const r = await as('admin', async (tx) => {
      const { ct, ag } = await newAgreement(tx)
      const ok = await tryAdd(tx, 'work_acceptances', { agreement_id: ag, qty: 1, created_by: P('admin') })
      await tx.query(`update public.contractor_agreements set status = 'yopilgan' where id = $1`, [ag])
      const closed = await tryAdd(tx, 'work_acceptances', { agreement_id: ag, qty: 1, created_by: P('admin') })
      // yopilgan kelishuvga to'lov — ruxsat (qarzni uzish)
      const payClosed = await tryAdd(tx, 'contractor_payments', { agreement_id: ag, amount: 1000, created_by: P('admin') })
      await tx.query(`update public.contractor_agreements set status = 'faol' where id = $1`, [ag])
      await tx.query(`update public.contractors set is_active = false where id = $1`, [ct])
      const inactive = await tryAdd(tx, 'work_acceptances', { agreement_id: ag, qty: 1, created_by: P('admin') })
      const newAg = await tryAdd(tx, 'contractor_agreements', {
        contractor_id: ct, object_id: A.ids.obj1, work_name: 'x', unit: 'kun', rate: 1, created_by: P('admin'),
      })
      const payInactive = await tryAdd(tx, 'contractor_payments', { contractor_id: ct, object_id: A.ids.obj1, amount: 1000, created_by: P('admin') })
      const delCt = await res(tx, `update public.contractors set deleted_at = now() where id = $1`, [ct])
      const delAg = await res(tx, `update public.contractor_agreements set deleted_at = now() where id = $1`, [ag])
      const moveAg = await res(tx, `update public.contractor_agreements set object_id = $2 where id = $1`, [ag, A.ids.obj2])
      const free = await newAgreement(tx)
      const delFree = await res(tx, `update public.contractor_agreements set deleted_at = now() where id = $1`, [free.ag])
      const onDeleted = await tryAdd(tx, 'contractor_payments', { agreement_id: free.ag, amount: 1000, created_by: P('admin') })
      const accDeleted = await tryAdd(tx, 'work_acceptances', { agreement_id: free.ag, qty: 1, created_by: P('admin') })
      const delFreeCt = await res(tx, `update public.contractors set deleted_at = now() where id = $1`, [free.ct])
      const mismatch = await tryAdd(tx, 'contractor_payments', {
        agreement_id: A.ids.ag_obj1, contractor_id: A.ids.ct2, amount: 1000, created_by: P('admin'),
      })
      return { ok, closed, payClosed, inactive, newAg, payInactive, delCt, delAg, moveAg, delFree, onDeleted, accDeleted, delFreeCt, mismatch }
    })
    expect(r).toEqual({
      ok: 'OK:1',
      closed: 'P0001:contractor_agreement_closed',
      payClosed: 'OK:1',
      inactive: 'P0001:contractor_inactive',
      newAg: 'P0001:contractor_inactive',
      payInactive: 'OK:1',
      delCt: '55000:contractor_in_use',
      delAg: '55000:contractor_in_use',
      moveAg: '55000:contractor_in_use',
      delFree: 'OK:1',
      onDeleted: 'P0001:contractor_agreement_deleted',
      accDeleted: 'P0001:contractor_agreement_deleted',
      delFreeCt: 'OK:1',
      mismatch: '23514:contractor_agreement_mismatch',
    })
  })

  it('usta: nom takrori (norm_name), telefon E.164; kelishuv: smeta qatori shu obyekt va ish turi', async () => {
    const r = await as('buxgalter', async (tx) => {
      const dup = await tryAdd(tx, 'contractors', { name: '  a USTA karim ', created_by: P('buxgalter') })
      const badPhone = await tryAdd(tx, 'contractors', { name: 'Tel1', phone: '12345', created_by: P('buxgalter') })
      const id = await add(tx, 'contractors', { name: ' Tel2 ', phone: '90 123 45 67', specialty: '  ', created_by: P('buxgalter') })
      const row = await one(tx, `select name, phone, specialty from public.contractors where id = $1`, [id])
      const ish = randomUUID()
      await raw(
        tx,
        `insert into public.estimate_items (id, company_id, estimate_id, item_type, name, unit, qty)
         values ($3, $1, $2, 'ish', 'Suvoq', 'm²', 50)`,
        [A.id, A.ids.est_obj1, ish],
      )
      const base = { contractor_id: id, work_name: 'Suvoq', unit: 'm²', rate: 5000, created_by: P('buxgalter') }
      const agOk = await tryAdd(tx, 'contractor_agreements', { ...base, object_id: A.ids.obj1, estimate_item_id: ish, planned_qty: 50 })
      const agObj = await tryAdd(tx, 'contractor_agreements', { ...base, object_id: A.ids.obj2, estimate_item_id: ish })
      const agMat = await tryAdd(tx, 'contractor_agreements', { ...base, object_id: A.ids.obj1, estimate_item_id: A.ids.ei_obj1 })
      return { dup, badPhone, row, agOk, agObj, agMat }
    })
    expect(r).toEqual({
      dup: '23505:contractor_duplicate',
      badPhone: '23514:contractor_phone_invalid',
      row: { name: 'Tel2', phone: '+998901234567', specialty: null },
      agOk: 'OK:1',
      agObj: '23514:contractor_estimate_item_invalid',
      agMat: '23514:contractor_estimate_item_invalid',
    })
  })

  it('to`lov manbai, to`lovchi, qabul qiluvchi, orqa sana', async () => {
    const src = (tx: Tx, id: string): Promise<string> =>
      sys(tx, () => scalar<string>(tx, `select payment_source from public.contractor_payments where id = $1`, [id]))
    const ago = new Date(Date.now() - 5 * 86400_000).toISOString()
    const r = {
      // prorab — podotchet oluvchi (ca_prorab): klient 'firma' desa ham podotchet
      prorab: await as('prorab', async (tx) =>
        src(tx, await pay(tx, { agreement_id: A.ids.ag_obj1, payer_id: P('prorab'), payment_source: 'firma', created_by: P('prorab') })),
      ),
      buxDefault: await as('buxgalter', async (tx) =>
        src(tx, await pay(tx, { contractor_id: A.ids.ct1, object_id: A.ids.obj3, created_by: P('buxgalter') })),
      ),
      adminFor: await as('admin', async (tx) => src(tx, await pay(tx, { agreement_id: A.ids.ag_obj1, payer_id: P('prorab'), created_by: P('admin') }))),
      adminChoice: await as('admin', async (tx) =>
        src(tx, await pay(tx, { agreement_id: A.ids.ag_obj1, payer_id: P('prorab'), payment_source: 'firma', created_by: P('admin') })),
      ),
      badPayer: await as('admin', (tx) =>
        tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj1, amount: 1, payer_id: P('haydovchi'), created_by: P('admin') }),
      ),
      badAccepter: await as('admin', (tx) =>
        tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj1, qty: 1, accepted_by: P('omborchi'), created_by: P('admin') }),
      ),
      backdated: await as('prorab', (tx) =>
        tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj1, qty: 1, accepted_at: ago, created_by: P('prorab') }),
      ),
      backdatedPay: await as('prorab', (tx) =>
        tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj1, amount: 1, payer_id: P('prorab'), paid_at: ago, created_by: P('prorab') }),
      ),
      adminBackdated: await as('admin', (tx) =>
        tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj1, qty: 1, accepted_at: ago, created_by: P('admin') }),
      ),
      zero: await as('admin', (tx) => tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj1, amount: 0, created_by: P('admin') })),
      zeroQty: await as('admin', (tx) => tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj1, qty: 0, created_by: P('admin') })),
    }
    expect(r).toEqual({
      prorab: 'podotchet',
      buxDefault: 'firma',
      adminFor: 'podotchet',
      adminChoice: 'firma',
      badPayer: '23514:contractor_payer_invalid',
      badAccepter: '23514:contractor_accepted_by_invalid',
      backdated: '23514:ops_occurred_at_range',
      backdatedPay: '23514:ops_occurred_at_range',
      adminBackdated: 'OK:1',
      zero: '23514:',
      zeroQty: '23514:',
    })
  })

  it('rasm: format, boshqa yozuvda ishlatilgan; xeshni klient yozolmaydi; navbat; storage ko`rish', async () => {
    const r = await as('prorab', async (tx) => {
      const path = photoPath()
      await upload(tx, path, A.users.prorab.authUid)
      const id = await accept(tx, { agreement_id: A.ids.ag_obj1, photo_path: path, photo_sha256: sha('a'), created_by: P('prorab') })
      const stored = await sys(tx, () => one(tx, `select photo_path, photo_sha256 from public.work_acceptances where id = $1`, [id]))
      const queued = await sys(tx, () =>
        scalar<number>(tx, `select count(*)::int from private.photo_hash_queue where table_name = 'work_acceptances' and record_id = $1`, [id]),
      )
      const reuse = await tryAdd(tx, 'contractor_payments', {
        agreement_id: A.ids.ag_obj1, payer_id: P('prorab'), amount: 1, receipt_photo_path: path, created_by: P('prorab'),
      })
      const bad = await tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj1, qty: 1, photo_path: 'x.jpg', created_by: P('prorab') })
      await to(tx, 'direktor')
      const direktorSees = await scalar<number>(tx, `select count(*)::int from storage.objects where name = $1`, [path])
      await to(tx, 'haydovchi')
      const haydovchiSees = await scalar<number>(tx, `select count(*)::int from storage.objects where name = $1`, [path])
      const svc = await sys(tx, () => scalar<boolean>(tx, `select public.svc_set_photo_hash('work_acceptances', $1, $2)`, [id, sha('b')]))
      const after = await sys(tx, () => scalar<string>(tx, `select photo_sha256 from public.work_acceptances where id = $1`, [id]))
      return { stored, queued, reuse, bad, direktorSees, haydovchiSees, svc, after }
    })
    expect(r.stored).toMatchObject({ photo_sha256: null })
    expect(r).toMatchObject({
      queued: 1,
      reuse: '23505:ops_photo_reused',
      bad: '23514:ops_photo_path_format',
      direktorSees: 1,
      haydovchiSees: 0,
      svc: true,
      after: sha('b'),
    })
  })
})

// ============================================================================
// Nazorat qoidalari
// ============================================================================
describe('qoida 1 — usta_avans_ortiq', () => {
  it('ochiladi (paid − accepted > limit), qayta baholanadi, chegara / qabul / o`chirishda yopiladi', async () => {
    const r = await as('admin', async (tx) => {
      const key: [string, string] = ['contractor_id', A.ids.ct1!]
      const state = async (): Promise<Array<[string, string, number]>> =>
        (await alertsOf(tx, 'usta_avans_ortiq', key)).map((a) => [a.status as string, a.severity as string, (a.details as Row).over as number])
      // fixture: ct1/obj1 — qabul 1 000 000, to'lov 500 000
      const p1 = await pay(tx, { agreement_id: A.ids.ag_obj1, amount: 600_000, payment_source: 'firma', created_by: P('admin') })
      const s1 = await state()
      const det = (await alertsOf(tx, 'usta_avans_ortiq', key))[0]!
      await tx.query(`update public.companies set contractor_advance_limit = 150000 where id = $1`, [A.id])
      const s2 = await state()
      await tx.query(`update public.companies set contractor_advance_limit = 50000 where id = $1`, [A.id])
      const s3 = await state()
      const w = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 1, created_by: P('admin') })
      const s4 = await state()
      await tx.query(`update public.work_acceptances set deleted_at = now() where id = $1`, [w])
      const s5 = await state()
      await tx.query(`update public.contractor_payments set deleted_at = now() where id = $1`, [p1])
      const s6 = await state()
      // teng — alert yo'q (paid − accepted = limit)
      await tx.query(`update public.companies set contractor_advance_limit = 0 where id = $1`, [A.id])
      await pay(tx, { agreement_id: A.ids.ag_obj1, amount: 500_000, payment_source: 'firma', created_by: P('admin') })
      const s7 = await state()
      // boshqa obyekt (kelishuvsiz to'lov, obyekt bevosita) — alohida usta + obyekt juftligi
      await pay(tx, { contractor_id: A.ids.ct1, object_id: A.ids.obj3, amount: 1000, payment_source: 'firma', created_by: P('admin') })
      const none = (await alertsOf(tx, 'usta_avans_ortiq', ['object_id', A.ids.obj3!]))[0]!
      return { s1, det, s2, s3, s4, s5, s6, s7, none }
    })
    expect(r.s1).toEqual([['yangi', 'ogohlantirish', 100000]])
    expect(r.det.object_id).toBe(A.ids.obj1)
    expect(r.det.details).toMatchObject({
      contractor_id: A.ids.ct1, contractor_name: 'A usta Karim', object_id: A.ids.obj1, object_name: 'A obj1',
      paid: 1100000, accepted: 1000000, over: 100000, limit: 0, over_limit: 100000,
    })
    expect(r.s2).toEqual([['yopildi', 'ogohlantirish', 100000]])
    expect(r.s3.map((x) => x[0])).toEqual(['yopildi', 'yangi'])
    expect(r.s4.map((x) => x[0])).toEqual(['yopildi', 'yopildi'])
    expect(r.s5.map((x) => x[0])).toEqual(['yopildi', 'yopildi', 'yangi'])
    expect(r.s6.map((x) => x[0])).toEqual(['yopildi', 'yopildi', 'yopildi'])
    expect(r.s7).toEqual(r.s6)
    expect(r.none).toMatchObject({ status: 'yangi', object_id: A.ids.obj3 })
    expect(r.none.details).toMatchObject({ contractor_id: A.ids.ct1, object_id: A.ids.obj3, paid: 1000, accepted: 0, over: 1000 })
  })

  it('admin qo`lda yopgan alert — avans oshmasa qayta ochilmaydi', async () => {
    const r = await as('admin', async (tx) => {
      const key: [string, string] = ['contractor_id', A.ids.ct2!]
      // ct2/obj2: qabul 100 000, to'lov 50 000
      await pay(tx, { agreement_id: A.ids.ag_obj2, amount: 80_000, payment_source: 'firma', created_by: P('admin') })
      const a = (await alertsOf(tx, 'usta_avans_ortiq', key))[0]!
      await tx.query(`update public.alerts set status = 'yopildi', close_note = 'kelishilgan' where id = $1`, [a.id])
      await tx.query(`update public.contractor_payments set note = 'x' where agreement_id = $1`, [A.ids.ag_obj2])
      await accept(tx, { agreement_id: A.ids.ag_obj2, qty: 0.1, created_by: P('admin') })
      const after = (await alertsOf(tx, 'usta_avans_ortiq', key)).map((x) => x.status)
      await pay(tx, { agreement_id: A.ids.ag_obj2, amount: 10_000, payment_source: 'firma', created_by: P('admin') })
      const more = (await alertsOf(tx, 'usta_avans_ortiq', key)).map((x) => x.status)
      return { after, more }
    })
    expect(r.after).toEqual(['yopildi'])
    expect(r.more).toEqual(['yopildi', 'yangi'])
  })
})

describe('qoida 2 — ish_rejadan_ortiq', () => {
  it('reja + receipt_mismatch_pct; teng — yo`q; 3× — jiddiy; o`chirish va reja o`zgarishi qayta baholaydi', async () => {
    const r = await as('admin', async (tx) => {
      const key: [string, string] = ['agreement_id', A.ids.ag_obj1!]
      const state = async (): Promise<Array<[string, string, number]>> =>
        (await alertsOf(tx, 'ish_rejadan_ortiq', key)).map((a) => [a.status as string, a.severity as string, (a.details as Row).over_pct as number])
      // fixture: reja 100, qabul 10; farq chegarasi 2 %
      await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 92, created_by: P('admin') })
      const eq = await state()
      await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 1, created_by: P('admin') })
      const s1 = await state()
      const big = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 4, created_by: P('admin') })
      const s2 = await state()
      const det = (await alertsOf(tx, 'ish_rejadan_ortiq', key))[0]!
      await tx.query(`update public.work_acceptances set deleted_at = now() where id = $1`, [big])
      const s3 = await state()
      await tx.query(`update public.contractor_agreements set planned_qty = 200 where id = $1`, [A.ids.ag_obj1])
      const s4 = await state()
      await tx.query(`update public.contractor_agreements set planned_qty = null where id = $1`, [A.ids.ag_obj1])
      await tx.query(`update public.contractor_agreements set planned_qty = 50 where id = $1`, [A.ids.ag_obj1])
      const s5 = await state()
      await tx.query(`update public.companies set receipt_mismatch_pct = 50 where id = $1`, [A.id])
      const s6 = await state()
      return { eq, s1, s2, det, s3, s4, s5, s6 }
    })
    expect(r.eq).toEqual([])
    expect(r.s1).toEqual([['yangi', 'ogohlantirish', 3]])
    expect(r.s2).toEqual([['yangi', 'jiddiy', 7]])
    expect(r.det.object_id).toBe(A.ids.obj1)
    expect(r.det.details).toMatchObject({
      agreement_id: A.ids.ag_obj1, contractor_id: A.ids.ct1, object_id: A.ids.obj1, work_name: "G'isht terish", unit: 'm³',
      planned: 100, accepted: 107, over_qty: 7, over_pct: 7, threshold_pct: 2,
    })
    expect(r.s3).toEqual([['yangi', 'ogohlantirish', 3]])
    expect(r.s4).toEqual([['yopildi', 'ogohlantirish', -48.5]])
    // 103 / 50 → over_pct 106 ≥ 6 → jiddiy
    expect(r.s5).toEqual([['yopildi', 'ogohlantirish', -48.5], ['yangi', 'jiddiy', 106]])
    // chegara 50 % — 106 > 50, lekin 106 < 150 → ogohlantirish
    expect(r.s6).toEqual([['yopildi', 'ogohlantirish', -48.5], ['yangi', 'ogohlantirish', 106]])
  })
})

describe('qoida 4 — usta_ozi_qabul', () => {
  it('qabul qilgan odam o`sha ustaga 30 kun ichida pul bersa — belgi; to`lov bekor qilinsa yopiladi', async () => {
    const r = await as('prorab', async (tx) => {
      // fixture: wa_obj1 — prorab qabul qilgan
      const id = await pay(tx, { agreement_id: A.ids.ag_obj1, amount: 1000, payer_id: P('prorab'), created_by: P('prorab') })
      const a1 = await alertsOf(tx, 'usta_ozi_qabul', ['contractor_id', A.ids.ct1!])
      const cancel = await res(tx, `select public.cancel_own_entry('contractor_payments', $1, 'xato')`, [id])
      const a2 = await alertsOf(tx, 'usta_ozi_qabul', ['contractor_id', A.ids.ct1!])
      // 30 kundan uzoq — juft emas
      await to(tx, 'admin')
      await pay(tx, {
        agreement_id: A.ids.ag_obj1, amount: 1000, payer_id: P('prorab'), paid_at: new Date(Date.now() - 31 * 86400_000).toISOString(),
        created_by: P('admin'),
      })
      const a3 = await alertsOf(tx, 'usta_ozi_qabul', ['contractor_id', A.ids.ct1!])
      return { a1, cancel, a2, a3 }
    })
    expect(r.a1).toHaveLength(1)
    expect(r.a1[0]).toMatchObject({ severity: 'belgi', status: 'yangi', object_id: A.ids.obj1 })
    expect(r.a1[0]!.details).toMatchObject({
      contractor_id: A.ids.ct1, object_id: A.ids.obj1, profile_id: P('prorab'), profile_name: 'A prorab', pairs: 1,
      last_acceptance_id: A.ids.wa_obj1, window_days: 30,
    })
    expect(r.cancel).toBe('OK:1')
    expect(r.a2.map((a) => [a.status, (a.details as Row).closed_reason])).toEqual([['yopildi', 'not_applicable']])
    expect(r.a3).toHaveLength(1)
  })
})

describe('qoida 3 — takroriy qabul va rasm xeshi', () => {
  it('shu muallif, kelishuv, hajm — oyna ichida belgi; rasm xeshi — qabul ↔ to`lov', async () => {
    const r = await as('prorab', async (tx) => {
      const w1 = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 3, created_by: P('prorab') })
      const w2 = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 3, created_by: P('prorab') })
      await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 4, created_by: P('prorab') })
      const dup = await sys(tx, () =>
        rows(tx, `select details from public.alerts where type::text = 'takroriy_yozuv' and details ->> 'table' = 'work_acceptances' and details ->> 'kind' = 'record'`),
      )
      // tuzatish (hajm o'zgardi) — mos kelmaydi, yopiladi
      const corr = await res(tx, `select public.correct_entry('work_acceptances', $1, p_qty_input => 5)`, [w2])
      const dupAfter = await sys(tx, () =>
        rows(tx, `select status::text from public.alerts where type::text = 'takroriy_yozuv' and details ->> 'record_id' = $1`, [w2]),
      )
      const p1 = photoPath()
      const p2 = photoPath()
      await upload(tx, p1, A.users.prorab.authUid)
      await upload(tx, p2, A.users.prorab.authUid)
      const wp = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 9, photo_path: p1, created_by: P('prorab') })
      const cp = await pay(tx, { agreement_id: A.ids.ag_obj1, payer_id: P('prorab'), receipt_photo_path: p2, created_by: P('prorab') })
      await sys(tx, async () => {
        await tx.query(`select public.svc_set_photo_hash('work_acceptances', $1, $2)`, [wp, sha('c')])
        await tx.query(`select public.svc_set_photo_hash('contractor_payments', $1, $2)`, [cp, sha('c')])
      })
      const photo = await sys(tx, () =>
        rows(tx, `select severity::text, details from public.alerts where type::text = 'takroriy_yozuv' and details ->> 'kind' = 'photo' and details ->> 'record_id' = $1`, [cp]),
      )
      return { w1, w2, dup, corr, dupAfter, photo }
    })
    expect(r.dup).toHaveLength(1)
    expect(r.dup[0]!.details).toMatchObject({ table: 'work_acceptances', record_id: r.w2, first_id: r.w1, agreement_id: A.ids.ag_obj1, qty: 3 })
    expect(r.corr).toBe('OK:1')
    expect(r.dupAfter).toEqual([{ status: 'yopildi' }])
    expect(r.photo).toHaveLength(1)
    expect(r.photo[0]).toMatchObject({ severity: 'ogohlantirish' })
    expect(r.photo[0]!.details).toMatchObject({ table: 'contractor_payments', first_table: 'work_acceptances', sha256: sha('c') })
  })

  it('joylashuv: obyektdan uzoqda qabul — joylashuv_farqi (belgi)', async () => {
    const r = await as('prorab', async (tx) => {
      await raw(tx, `update public.objects set lat = 41.3, lng = 69.24, radius_m = 300 where id = $1`, [A.ids.obj1])
      const far = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 1, geo_lat: 41.4, geo_lng: 69.24, geo_accuracy_m: 20, geo_status: 'ok', created_by: P('prorab') })
      const near = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 2, geo_lat: 41.3005, geo_lng: 69.24, geo_status: 'ok', created_by: P('prorab') })
      const q = (id: string): Promise<Row[]> =>
        sys(tx, () => rows(tx, `select severity::text, details from public.alerts where type::text = 'joylashuv_farqi' and details ->> 'record_id' = $1`, [id]))
      return { far: await q(far), near: await q(near) }
    })
    expect(r.far).toHaveLength(1)
    expect(r.far[0]).toMatchObject({ severity: 'belgi' })
    expect(r.far[0]!.details).toMatchObject({ table: 'work_acceptances', radius_m: 300, contractor_id: A.ids.ct1 })
    expect((r.far[0]!.details as Row).distance_m as number).toBeGreaterThan(10_000)
    expect(r.near).toEqual([])
  })
})

describe('qoida 6 — boshqa nomidan', () => {
  it('admin to`lovchi / qabul qiluvchini boshqa odam qilsa — xarid_boshqa_nomidan + contractor_on_your_name', async () => {
    const r = await as('admin', async (tx) => {
      const cp = await pay(tx, { agreement_id: A.ids.ag_obj1, amount: 7000, payer_id: P('prorab'), created_by: P('admin') })
      const wa = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 2, accepted_by: P('prorab'), created_by: P('admin') })
      const self = await pay(tx, { agreement_id: A.ids.ag_obj1, amount: 1000, created_by: P('admin') })
      const q = (id: string): Promise<Row[]> =>
        sys(tx, () => rows(tx, `select object_id, details from public.alerts where type::text = 'xarid_boshqa_nomidan' and details ->> 'record_id' = $1`, [id]))
      const outbox = await sys(tx, () =>
        rows(tx, `select ref_id, profile_id, payload from public.notification_outbox where kind = 'contractor_on_your_name' order by created_at, ref_id`),
      )
      return { cp, wa, a1: await q(cp), a2: await q(wa), a3: await q(self), outbox }
    })
    expect(r.a1).toHaveLength(1)
    expect(r.a1[0]!.object_id).toBe(A.ids.obj1)
    expect(r.a1[0]!.details).toMatchObject({
      table: 'contractor_payments', record_id: r.cp, profile_id: P('prorab'), profile_name: 'A prorab', actor_name: 'A admin',
      contractor_name: 'A usta Karim', amount: 7000, payment_source: 'podotchet', via: 'insert',
    })
    expect(r.a2[0]!.details).toMatchObject({ table: 'work_acceptances', profile_id: P('prorab'), qty: 2, amount: 200000 })
    expect(r.a3).toEqual([])
    expect(r.outbox.map((o) => [o.ref_id, o.profile_id])).toEqual(
      expect.arrayContaining([[r.cp, P('prorab')], [r.wa, P('prorab')]]),
    )
    expect(r.outbox).toHaveLength(2)
  })
})

// ============================================================================
// O'zgartirish, tuzatish, bekor qilish, o'chirish, tiklash, audit
// ============================================================================
describe('yozuv_* va RPC', () => {
  it('admin to`g`ridan-to`g`ri — yozuv_ozgartirildi; muallif correct_entry — yozuv_tuzatildi; parametrlar va muddat', async () => {
    const r = await as('prorab', async (tx) => {
      const id = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 2, created_by: P('prorab') })
      const corr = await res(tx, `select public.correct_entry('work_acceptances', $1, p_qty_input => 2.5, p_note => 'aniq', p_reason => 'xato')`, [id])
      const row = await one(tx, `select qty::text, amount::text, note from public.work_acceptances where id = $1`, [id])
      const bad = {
        amount: await res(tx, `select public.correct_entry('work_acceptances', $1, p_total_amount => 5)`, [id]),
        obj: await res(tx, `select public.correct_entry('work_acceptances', $1, p_object_id => $2)`, [id, A.ids.obj2]),
        payQty: await res(tx, `select public.correct_entry('contractor_payments', $1, p_qty_input => 1)`, [A.ids.cp_obj1]),
      }
      const other = await res(tx, `select public.correct_entry('work_acceptances', $1, p_qty_input => 1)`, [A.ids.wa_obj2])
      await raw(tx, `update public.work_acceptances set created_at = now() - interval '31 minutes' where id = $1`, [id])
      const late = await res(tx, `select public.correct_entry('work_acceptances', $1, p_qty_input => 3)`, [id])
      const tuz = await sys(tx, () =>
        rows(tx, `select severity::text, details from public.alerts where type::text = 'yozuv_tuzatildi' and details ->> 'record_id' = $1`, [id]),
      )
      await to(tx, 'admin')
      await tx.query(`update public.contractor_payments set amount = 600000 where id = $1`, [A.ids.cp_obj1])
      const ozg = await sys(tx, () =>
        rows(tx, `select severity::text, details from public.alerts where type::text = 'yozuv_ozgartirildi' and details ->> 'record_id' = $1`, [A.ids.cp_obj1]),
      )
      return { corr, row, bad, other, late, tuz, ozg }
    })
    expect(r.corr).toBe('OK:1')
    expect(r.row).toEqual({ qty: '2.500000', amount: '250000.00', note: 'aniq' })
    expect(r.bad).toEqual({ amount: '22023:correct_invalid', obj: '22023:correct_invalid', payQty: '22023:correct_invalid' })
    expect(r.other).toBe('42501:correct_forbidden')
    expect(r.late).toBe('55000:correct_window_passed')
    expect(r.tuz).toHaveLength(1)
    expect(r.tuz[0]).toMatchObject({ severity: 'belgi' })
    expect(r.tuz[0]!.details).toMatchObject({
      table: 'work_acceptances', via: 'correct_entry', reason: 'xato', changed: ['amount', 'qty'],
      before: { qty: 2, amount: 200000 }, after: { qty: 2.5, amount: 250000 }, contractor_name: 'A usta Karim',
    })
    expect(r.ozg).toHaveLength(1)
    expect(r.ozg[0]).toMatchObject({ severity: 'ogohlantirish' })
    expect(r.ozg[0]!.details).toMatchObject({ table: 'contractor_payments', via: 'direct', changed: ['amount'], payer_name: 'A admin' })
  })

  it('to`lov: buxgalter correct_entry (summa) va cancel_own_entry; prorab — o`z obyekti', async () => {
    const r = await as('buxgalter', async (tx) => {
      const id = await pay(tx, { agreement_id: A.ids.ag_obj3, amount: 20_000, created_by: P('buxgalter') })
      const corr = await res(tx, `select public.correct_entry('contractor_payments', $1, p_total_amount => 25000)`, [id])
      const zero = await res(tx, `select public.correct_entry('contractor_payments', $1, p_total_amount => 0)`, [id])
      const amount = await scalar<string>(tx, `select amount::text from public.contractor_payments where id = $1`, [id])
      const noReason = await res(tx, `select public.cancel_own_entry('contractor_payments', $1, ' ')`, [id])
      const cancel = await res(tx, `select public.cancel_own_entry('contractor_payments', $1, 'ikki marta')`, [id])
      const ownDeleted = (await rows(tx, `select 1 from public.contractor_payments where id = $1 and deleted_at is not null`, [id])).length
      const tuz = await sys(tx, () =>
        rows(tx, `select details from public.alerts where type::text = 'yozuv_tuzatildi' and details ->> 'record_id' = $1 order by created_at, id`, [id]),
      )
      const och = await sys(tx, () =>
        scalar<number>(tx, `select count(*)::int from public.alerts where type::text = 'yozuv_ochirildi' and details ->> 'record_id' = $1`, [id]),
      )
      return { corr, zero, amount, noReason, cancel, ownDeleted, tuz, och }
    })
    expect(r).toMatchObject({
      corr: 'OK:1', zero: '22023:correct_invalid', amount: '25000.00', noReason: '22023:correct_invalid', cancel: 'OK:1', ownDeleted: 1, och: 0,
    })
    expect(r.tuz.map((a) => (a.details as Row).via).sort()).toEqual(['cancel_own_entry', 'correct_entry'])
    expect(r.tuz.find((a) => (a.details as Row).via === 'cancel_own_entry')!.details).toMatchObject({ table: 'contractor_payments', amount: 25000, reason: 'ikki marta', contractor_name: 'A usta Karim' })
  })

  it('soft delete → yozuv_ochirildi; restore_record → yozuv_tiklandi; deleted_records yorlig`i; audit (veb)', async () => {
    const r = await as('admin', async (tx) => {
      const id = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 4, created_by: P('admin') })
      await tx.query(`update public.work_acceptances set deleted_at = now() where id = $1`, [id])
      const och = await alertsOf(tx, 'yozuv_ochirildi', ['record_id', id])
      const today = await scalar<string>(tx, `select (now() at time zone 'Asia/Tashkent')::date::text`)
      const deleted = await rows(
        tx,
        `select table_name, record_label, deleted_by_name from public.deleted_records($1, $1, 'work_acceptances') where record_id = $2`,
        [today, id],
      )
      const seen: Record<string, number> = {}
      for (const role of ['direktor', 'buxgalter', 'prorab'] as const) {
        await to(tx, role)
        seen[role] = (await rows(tx, `select 1 from public.work_acceptances where id = $1`, [id])).length
      }
      const nonAdmin = await res(tx, `select public.restore_record('work_acceptances', $1)`, [id])
      await to(tx, 'admin')
      const restore = await res(tx, `select public.restore_record('work_acceptances', $1)`, [id])
      const tik = await alertsOf(tx, 'yozuv_tiklandi', ['record_id', id])
      const audit = await rows<{ action: string; device: string; actor_profile_id: string }>(
        tx,
        `select action, device, actor_profile_id from public.audit_log where table_name = 'work_acceptances' and record_id = $1 order by id`,
        [id],
      )
      const labels = await rows(
        tx,
        `select table_name, record_label from public.audit_feed($1, $1, null, 'INSERT', null, null, null, null, 200)
          where table_name in ('contractors', 'contractor_agreements', 'contractor_payments') and record_id = any($2::uuid[])
          order by table_name`,
        [today, [A.ids.ct1, A.ids.ag_obj1, A.ids.cp_obj2]],
      )
      return { och, deleted, seen, nonAdmin, restore, tik, audit, labels }
    })
    expect(r.och).toHaveLength(1)
    expect(r.och[0]!.details).toMatchObject({ table: 'work_acceptances', amount: 400000, qty: 4, contractor_name: 'A usta Karim' })
    expect(r.deleted).toEqual([{ table_name: 'work_acceptances', record_label: "A usta Karim · 4 m³ · 400 000 so'm", deleted_by_name: 'A admin' }])
    expect(r.seen).toEqual({ direktor: 1, buxgalter: 0, prorab: 0 })
    expect(r.nonAdmin).toBe('42501:restore_admin_only')
    expect(r.restore).toBe('OK:1')
    expect(r.tik).toHaveLength(1)
    expect(r.tik[0]!.details).toMatchObject({ table: 'work_acceptances', amount: 400000 })
    expect(r.audit.map((a) => [a.action, a.device, a.actor_profile_id])).toEqual([
      ['INSERT', 'veb', P('admin')],
      ['SOFT_DELETE', 'veb', P('admin')],
      ['RESTORE', 'veb', P('admin')],
    ])
    // fixture qatorlari tizim kontekstida yaratilgan (audit 'tizim') — yorliqlar
    expect(r.labels).toEqual([
      { table_name: 'contractor_agreements', record_label: "A usta Karim · G'isht terish · A obj1" },
      { table_name: 'contractor_payments', record_label: "A brigada · 50 000 so'm · A obj2" },
      { table_name: 'contractors', record_label: 'A usta Karim' },
    ])
  })

  it('mobil qurilma — audit_log.device = mobil', async () => {
    const r = await asUser(
      db,
      A.users.prorab.authUid,
      async (tx) => {
        const id = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 1, created_by: P('prorab') })
        return sys(tx, () => scalar<string>(tx, `select device from public.audit_log where table_name = 'work_acceptances' and record_id = $1`, [id]))
      },
      { device: 'mobil' },
    )
    expect(r).toBe('mobil')
  })
})

// ============================================================================
// Pul, balans, hisobotlar
// ============================================================================
describe('podotchet va balans', () => {
  it('podotchet to`lov qo`limdagi puldan ayiriladi (cash_balances, cash_position, kunlik hisobot); firma — yo`q; o`chirilsa qaytadi', async () => {
    const r = await as('prorab', async (tx) => {
      const bal = (): Promise<Row> => one(tx, `select spent_total::text, balance::text from public.cash_balances where profile_id = $1`, [P('prorab')])
      const b0 = await bal()
      const id = await pay(tx, { agreement_id: A.ids.ag_obj1, amount: 200_000, payer_id: P('prorab'), created_by: P('prorab') })
      const b1 = await bal()
      const p1 = await sys(tx, () => one(tx, `select spent_total::text, balance::text from private.cash_position($1, $2)`, [A.id, P('prorab')]))
      await to(tx, 'admin')
      await pay(tx, { agreement_id: A.ids.ag_obj1, amount: 77_000, payer_id: P('prorab'), payment_source: 'firma', created_by: P('admin') })
      const adminView = await one(tx, `select spent_total::text from public.cash_balances where profile_id = $1`, [P('prorab')])
      const daily = await sys(tx, () => scalar<Row>(tx, `select private.daily_report_stats($1, now() - interval '1 day', now() + interval '1 minute')`, [A.id]))
      await tx.query(`update public.contractor_payments set deleted_at = now() where id = $1`, [id])
      await to(tx, 'prorab')
      const b3 = await bal()
      return { b0, b1, p1, adminView, daily, b3 }
    })
    // fixture: 500 000 berilgan; p_pro_obj1 (600 000) — podotchet
    expect(r.b0).toEqual({ spent_total: '600000.00', balance: '-100000.00' })
    expect(r.b1).toEqual({ spent_total: '800000.00', balance: '-300000.00' })
    expect(r.p1).toEqual(r.b1)
    expect(r.adminView).toEqual({ spent_total: '800000.00' })
    expect(r.b3).toEqual(r.b0)
    expect(r.daily).toMatchObject({
      contractor_accepted_count: 2,
      contractor_accepted_sum: '1100000.00',
      contractor_paid_count: 4,
      contractor_paid_sum: '827000.00',
    })
  })

  it('contractor_balances / contractor_totals; o`chirilganlar hisobga olinmaydi', async () => {
    const r = await as('admin', async (tx) => {
      const q = (): Promise<Row[]> =>
        rows(tx, `select contractor_id, object_id, accepted_total::text, paid_total::text, balance::text from public.contractor_balances where company_id = $1 order by balance desc`, [A.id])
      const b0 = await q()
      await pay(tx, { contractor_id: A.ids.ct1, object_id: A.ids.obj3, amount: 30_000, payment_source: 'firma', created_by: P('admin') })
      const tot = await one(tx, `select accepted_total::text, paid_total::text, balance::text from public.contractor_totals where contractor_id = $1`, [A.ids.ct1])
      const nullRow = await one(tx, `select balance::text from public.contractor_balances where contractor_id = $1 and object_id = $2`, [A.ids.ct1, A.ids.obj3])
      const nulls = await scalar<number>(tx, `select count(*)::int from public.contractor_balances where object_id is null`)
      await tx.query(`update public.work_acceptances set deleted_at = now() where id = $1`, [A.ids.wa_obj2])
      const b2 = await one(tx, `select accepted_total::text, balance::text from public.contractor_balances where contractor_id = $1`, [A.ids.ct2])
      return { b0, tot, nullRow, nulls, b2 }
    })
    expect(r.b0).toEqual([
      { contractor_id: A.ids.ct1, object_id: A.ids.obj1, accepted_total: '1000000.00', paid_total: '500000.00', balance: '500000.00' },
      { contractor_id: A.ids.ct2, object_id: A.ids.obj2, accepted_total: '100000.00', paid_total: '50000.00', balance: '50000.00' },
    ])
    expect(r.tot).toEqual({ accepted_total: '1000000.00', paid_total: '530000.00', balance: '470000.00' })
    expect(r.nullRow).toEqual({ balance: '-30000.00' })
    expect(r.nulls).toBe(0)
    expect(r.b2).toEqual({ accepted_total: '0.00', balance: '-50000.00' })
  })

  it('dashboard_summary: contractor_paid / accepted (davr), debt / overpaid (joriy); obyekt filtri; prorab — o`z obyekti; tekshiruvchi — nol', async () => {
    const sum = (role: UserRole, obj: string | null = null): Promise<Row> =>
      as(role, async (tx) => {
        const today = await scalar<string>(tx, `select (now() at time zone 'Asia/Tashkent')::date::text`)
        const s = await scalar<Row>(tx, `select public.dashboard_summary($1, $1, $2)`, [today, obj])
        return {
          contractor_paid: s.contractor_paid,
          contractor_accepted: s.contractor_accepted,
          contractor_debt: s.contractor_debt,
          contractor_overpaid: s.contractor_overpaid,
          contractor_overpaid_count: s.contractor_overpaid_count,
        }
      })
    const over = await as('admin', async (tx) => {
      await pay(tx, { agreement_id: A.ids.ag_obj2, amount: 80_000, payment_source: 'firma', created_by: P('admin') })
      const today = await scalar<string>(tx, `select (now() at time zone 'Asia/Tashkent')::date::text`)
      return scalar<Row>(tx, `select public.dashboard_summary($1, $1) -> 'contractor_overpaid'`, [today])
    })
    expect(await sum('admin')).toEqual({
      contractor_paid: '550000.00', contractor_accepted: '1100000.00', contractor_debt: '550000.00', contractor_overpaid: '0.00', contractor_overpaid_count: 0,
    })
    expect(await sum('direktor', A.ids.obj2!)).toEqual({
      contractor_paid: '50000.00', contractor_accepted: '100000.00', contractor_debt: '50000.00', contractor_overpaid: '0.00', contractor_overpaid_count: 0,
    })
    expect(await sum('prorab')).toEqual({
      contractor_paid: '500000.00', contractor_accepted: '1000000.00', contractor_debt: '500000.00', contractor_overpaid: '0.00', contractor_overpaid_count: 0,
    })
    expect(await sum('tekshiruvchi')).toEqual({
      contractor_paid: '0.00', contractor_accepted: '0.00', contractor_debt: '0.00', contractor_overpaid: '0.00', contractor_overpaid_count: 0,
    })
    expect(over).toBe('30000.00')
  })

  it('kunlik hisobot: usta qabul / to`lov summalari, yangi usta alertlari; haftalik cash_statement — contractor_week', async () => {
    const r = await as('admin', async (tx) => {
      await pay(tx, { agreement_id: A.ids.ag_obj2, amount: 80_000, payment_source: 'firma', created_by: P('admin') })
      const daily = await sys(tx, () => scalar<Row>(tx, `select private.daily_report_stats($1, now() - interval '1 day', now() + interval '1 minute')`, [A.id]))
      await sys(tx, async () => {
        await tx.query(`update public.profiles set telegram_chat_id = 777001 where id = $1`, [P('prorab')])
        await tx.query(`insert into public.contractor_payments (company_id, agreement_id, amount, payer_id, payment_source, paid_at)
                        values ($1, $2, 12345, $3, 'podotchet', now() - interval '2 days')`, [A.id, A.ids.ag_obj1, P('prorab')])
        await tx.query(`select private.enqueue_cash_statements(((now() at time zone 'Asia/Tashkent')::date + 1))`)
      })
      const st = await sys(tx, () =>
        scalar<Row>(tx, `select payload from public.notification_outbox where kind = 'cash_statement' and profile_id = $1`, [P('prorab')]),
      )
      return { daily, st }
    })
    expect(r.daily).toMatchObject({
      contractor_accepted_count: 2, contractor_accepted_sum: '1100000.00', contractor_paid_count: 3, contractor_paid_sum: '630000.00',
      // ct2: avans ortiq + admin o'zi qabul qilgan (wa_obj2) va o'zi to'lagan — usta_ozi_qabul
      contractor_alerts: 2,
    })
    expect(r.st).toMatchObject({ contractor_week: '12345.00' })
  })
})

// ============================================================================
// Ko'rib chiqish tuzatishlari (M1–M3, L1, L2, L4)
// ============================================================================
describe('M1 — to`lovda obyekt majburiy', () => {
  it('obyekt yo`q — contractor_object_required; kelishuv bilan mos kelmaydi — mismatch; kelishuv almashsa obyekt ham', async () => {
    const r = await as('admin', async (tx) => {
      const none = await tryAdd(tx, 'contractor_payments', { contractor_id: A.ids.ct1, amount: 1000, created_by: P('admin') })
      const mismatch = await tryAdd(tx, 'contractor_payments', {
        agreement_id: A.ids.ag_obj1, object_id: A.ids.obj3, amount: 1000, created_by: P('admin'),
      })
      const match = await tryAdd(tx, 'contractor_payments', {
        agreement_id: A.ids.ag_obj1, object_id: A.ids.obj1, amount: 1000, created_by: P('admin'),
      })
      const id = await pay(tx, { agreement_id: A.ids.ag_obj1, payment_source: 'firma', created_by: P('admin') })
      // admin kelishuvni almashtiradi (obyektga tegmaydi) — obyekt kelishuvdan
      await tx.query(`update public.contractor_payments set agreement_id = $2 where id = $1`, [id, A.ids.ag_obj3])
      const moved = await scalar<string>(tx, `select object_id from public.contractor_payments where id = $1`, [id])
      const clear = await res(tx, `update public.contractor_payments set agreement_id = null, object_id = null where id = $1`, [id])
      const nullable = await scalar<string>(
        tx,
        `select is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'contractor_payments' and column_name = 'object_id'`,
      )
      return { none, mismatch, match, moved, clear, nullable }
    })
    expect(r).toEqual({
      none: '23502:contractor_object_required',
      mismatch: '23514:contractor_agreement_mismatch',
      match: 'OK:1',
      moved: A.ids.obj3,
      clear: '23502:contractor_object_required',
      nullable: 'NO',
    })
  })
})

describe('M2 — ustaning shu obyektda kelishuvi bo`lishi shart', () => {
  it('barcha rollar (admin ham); yopilgan kelishuv yetadi, o`chirilgani — yo`q; tayangan kelishuvni o`chirib bo`lmaydi', async () => {
    const r = await as('admin', async (tx) => {
      const admin = await tryAdd(tx, 'contractor_payments', { contractor_id: A.ids.ct3, object_id: A.ids.obj1, amount: 1000, created_by: P('admin') })
      const adminCt2 = await tryAdd(tx, 'contractor_payments', { contractor_id: A.ids.ct2, object_id: A.ids.obj1, amount: 1000, created_by: P('admin') })
      // admin mavjud to'lovni kelishuvsiz boshqa obyektga ko'chiradi
      const move = await res(tx, `update public.contractor_payments set agreement_id = null, object_id = $2 where id = $1`, [A.ids.cp_obj1, A.ids.obj2])
      const { ct, ag } = await newAgreement(tx)
      await tx.query(`update public.contractor_agreements set status = 'yopilgan' where id = $1`, [ag])
      const closedOk = await tryAdd(tx, 'contractor_payments', { contractor_id: ct, object_id: A.ids.obj1, amount: 1000, created_by: P('admin') })
      // yagona tirik kelishuvga kelishuvsiz to'lov tayanadi — o'chirib / ko'chirib bo'lmaydi
      const delAg = await res(tx, `update public.contractor_agreements set deleted_at = now() where id = $1`, [ag])
      const moveAg = await res(tx, `update public.contractor_agreements set object_id = $2 where id = $1`, [ag, A.ids.obj2])
      // ikkinchi kelishuv bo'lsa — birinchisini o'chirsa bo'ladi
      const ag2 = await sys(tx, () =>
        scalar<string>(
          tx,
          `insert into public.contractor_agreements (company_id, contractor_id, object_id, work_name, unit, rate) values ($1, $2, $3, 'Ikkinchi', 'kun', 1) returning id`,
          [A.id, ct, A.ids.obj1],
        ),
      )
      const delAgOk = await res(tx, `update public.contractor_agreements set deleted_at = now() where id = $1`, [ag])
      const delAg2 = await res(tx, `update public.contractor_agreements set deleted_at = now() where id = $1`, [ag2])
      // o'chirilgan kelishuv hisobga olinmaydi
      const free = await newAgreement(tx)
      await tx.query(`update public.contractor_agreements set deleted_at = now() where id = $1`, [free.ag])
      const onDeleted = await tryAdd(tx, 'contractor_payments', { contractor_id: free.ct, object_id: A.ids.obj1, amount: 1000, created_by: P('admin') })
      return { admin, adminCt2, move, closedOk, delAg, moveAg, delAgOk, delAg2, onDeleted }
    })
    expect(r).toEqual({
      admin: '23514:contractor_not_on_object',
      adminCt2: '23514:contractor_not_on_object',
      move: '23514:contractor_not_on_object',
      closedOk: 'OK:1',
      delAg: '55000:contractor_in_use',
      moveAg: '55000:contractor_in_use',
      delAgOk: 'OK:1',
      delAg2: '55000:contractor_in_use',
      onDeleted: '23514:contractor_not_on_object',
    })
    const other = {
      bux: await as('buxgalter', (tx) =>
        tryAdd(tx, 'contractor_payments', { contractor_id: A.ids.ct3, object_id: A.ids.obj2, amount: 1000, payer_id: P('buxgalter'), created_by: P('buxgalter') }),
      ),
      buxOk: await as('buxgalter', (tx) =>
        tryAdd(tx, 'contractor_payments', { contractor_id: A.ids.ct2, object_id: A.ids.obj2, amount: 1000, payer_id: P('buxgalter'), created_by: P('buxgalter') }),
      ),
      prorab: await as('prorab', (tx) =>
        tryAdd(tx, 'contractor_payments', { contractor_id: A.ids.ct2, object_id: A.ids.obj1, amount: 1000, payer_id: P('prorab'), created_by: P('prorab') }),
      ),
      prorabOk: await as('prorab', (tx) =>
        tryAdd(tx, 'contractor_payments', { contractor_id: A.ids.ct1, object_id: A.ids.obj1, amount: 1000, payer_id: P('prorab'), created_by: P('prorab') }),
      ),
    }
    expect(other).toEqual({
      bux: '23514:contractor_not_on_object',
      buxOk: 'OK:1',
      prorab: '23514:contractor_not_on_object',
      prorabOk: 'OK:1',
    })
  })

  it('tiklash: kelishuvi o`chirilgan to`lov — contractor_not_on_object', async () => {
    const r = await as('admin', async (tx) => {
      const { ct, ag } = await newAgreement(tx)
      const id = await pay(tx, { contractor_id: ct, object_id: A.ids.obj1, payment_source: 'firma', created_by: P('admin') })
      await tx.query(`update public.contractor_payments set deleted_at = now() where id = $1`, [id])
      await tx.query(`update public.contractor_agreements set deleted_at = now() where id = $1`, [ag])
      return res(tx, `select public.restore_record('contractor_payments', $1)`, [id])
    })
    expect(r).toBe('23514:contractor_not_on_object')
  })
})

describe('M3 — qabuli bor kelishuvda narx / reja o`zgarsa — yozuv_ozgartirildi', () => {
  it('rate, planned_qty; qabulsiz yoki boshqa ustun — alert yo`q; trigger', async () => {
    const r = await as('admin', async (tx) => {
      const q = (id: string): Promise<Row[]> =>
        sys(tx, () =>
          rows(
            tx,
            `select severity::text, object_id, details from public.alerts
              where type::text = 'yozuv_ozgartirildi' and details ->> 'table' = 'contractor_agreements' and details ->> 'record_id' = $1
              order by jsonb_array_length(details -> 'changed'), id`,
            [id],
          ),
        )
      await tx.query(`update public.contractor_agreements set rate = 120000 where id = $1`, [A.ids.ag_obj1])
      await to(tx, 'buxgalter')
      await tx.query(`update public.contractor_agreements set planned_qty = 150, rate = 130000 where id = $1`, [A.ids.ag_obj1])
      await tx.query(`update public.contractor_agreements set note = 'izoh', status = 'yopilgan' where id = $1`, [A.ids.ag_obj1])
      const ag1 = await q(A.ids.ag_obj1!)
      // qabulsiz kelishuv (ag_obj3)
      await tx.query(`update public.contractor_agreements set rate = 1 where id = $1`, [A.ids.ag_obj3])
      const ag3 = await q(A.ids.ag_obj3!)
      // qabuli o'chirilgan kelishuv
      await to(tx, 'admin')
      const { ag } = await newAgreement(tx)
      const w = await accept(tx, { agreement_id: ag, qty: 1, created_by: P('admin') })
      await tx.query(`update public.work_acceptances set deleted_at = now() where id = $1`, [w])
      await tx.query(`update public.contractor_agreements set rate = 99 where id = $1`, [ag])
      const dead = await q(ag)
      return { ag1, ag3, dead }
    })
    expect(r.ag1).toHaveLength(2)
    expect(r.ag1[0]).toMatchObject({ severity: 'ogohlantirish', object_id: A.ids.obj1 })
    expect(r.ag1[0]!.details).toMatchObject({
      table: 'contractor_agreements', record_id: A.ids.ag_obj1, agreement_id: A.ids.ag_obj1, changed: ['rate'],
      before: { rate: 100000 }, after: { rate: 120000 }, via: 'direct', actor_profile_id: P('admin'), actor_name: 'A admin',
      contractor_id: A.ids.ct1, contractor_name: 'A usta Karim', object_id: A.ids.obj1, object_name: 'A obj1',
      work_name: "G'isht terish", unit: 'm³', acceptances_count: 1, accepted_qty: 10,
    })
    expect(r.ag1[1]!.details).toMatchObject({
      changed: ['planned_qty', 'rate'], before: { planned_qty: 100, rate: 120000 }, after: { planned_qty: 150, rate: 130000 },
      actor_name: 'A buxgalter',
    })
    expect(r.ag3).toEqual([])
    expect(r.dead).toEqual([])
    expect(
      await scalar<number>(
        db,
        `select count(*)::int from pg_trigger where tgrelid = 'public.contractor_agreements'::regclass and tgname = 'zz_posted_change'`,
      ),
    ).toBe(1)
  })
})

describe('L1 — hajm oshirilsa kelishuv va usta faol bo`lishi shart', () => {
  it('yopilgan kelishuv / nofaol usta: oshirish — rad, kamaytirish va izoh — ruxsat', async () => {
    const r = await as('prorab', async (tx) => {
      const { ct, ag } = await newAgreement(tx)
      const id = await accept(tx, { agreement_id: ag, qty: 2, created_by: P('prorab') })
      await sys(tx, () => tx.query(`update public.contractor_agreements set status = 'yopilgan' where id = $1`, [ag]))
      const upClosed = await res(tx, `select public.correct_entry('work_acceptances', $1, p_qty_input => 3)`, [id])
      const down = await res(tx, `select public.correct_entry('work_acceptances', $1, p_qty_input => 1.5)`, [id])
      const note = await res(tx, `select public.correct_entry('work_acceptances', $1, p_note => 'izoh')`, [id])
      await sys(tx, async () => {
        await tx.query(`update public.contractor_agreements set status = 'faol' where id = $1`, [ag])
        await tx.query(`update public.contractors set is_active = false where id = $1`, [ct])
      })
      const upInactive = await res(tx, `select public.correct_entry('work_acceptances', $1, p_qty_input => 4)`, [id])
      await to(tx, 'admin')
      const adminUp = await res(tx, `update public.work_acceptances set qty = 5 where id = $1`, [id])
      const adminDown = await res(tx, `update public.work_acceptances set qty = 1 where id = $1`, [id])
      const qty = await scalar<string>(tx, `select qty::text from public.work_acceptances where id = $1`, [id])
      return { upClosed, down, note, upInactive, adminUp, adminDown, qty }
    })
    expect(r).toEqual({
      upClosed: 'P0001:contractor_agreement_closed',
      down: 'OK:1',
      note: 'OK:1',
      upInactive: 'P0001:contractor_inactive',
      adminUp: 'P0001:contractor_inactive',
      adminDown: 'OK:1',
      qty: '1.000000',
    })
  })
})

describe('L2 — qabul qiluvchi / to`lovchi prorab shu obyektga biriktirilgan bo`lishi shart', () => {
  it('admin boshqa odam nomidan: obyektga biriktirilmagan prorab, noto`g`ri rol — rad', async () => {
    const r = await as('admin', async (tx) => {
      const out = {
        accObj1: await tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj1, qty: 1, accepted_by: P('prorab'), created_by: P('admin') }),
        accObj2: await tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj2, qty: 1, accepted_by: P('prorab'), created_by: P('admin') }),
        accBux: await tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj1, qty: 1, accepted_by: P('buxgalter'), created_by: P('admin') }),
        accUpd: await res(tx, `update public.work_acceptances set accepted_by = $2 where id = $1`, [A.ids.wa_obj2, P('prorab')]),
        payObj1: await tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj1, amount: 1, payer_id: P('prorab'), created_by: P('admin') }),
        payObj2: await tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj2, amount: 1, payer_id: P('prorab'), created_by: P('admin') }),
        payBuxObj2: await tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj2, amount: 1, payer_id: P('buxgalter'), created_by: P('admin') }),
        payDir: await tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj1, amount: 1, payer_id: P('direktor'), created_by: P('admin') }),
      }
      // prorab to'lagan to'lovni admin biriktirilmagan obyektga (boshqa kelishuv) ko'chiradi
      const id = await pay(tx, { agreement_id: A.ids.ag_obj1, amount: 1, payer_id: P('prorab'), created_by: P('admin') })
      const payMove = await res(tx, `update public.contractor_payments set agreement_id = $2 where id = $1`, [id, A.ids.ag_obj3])
      // obyektdan chiqarilgan prorab
      await raw(tx, `update public.object_members set deleted_at = now() where id = $1`, [A.ids.mem_prorab])
      const accRemoved = await tryAdd(tx, 'work_acceptances', { agreement_id: A.ids.ag_obj1, qty: 1, accepted_by: P('prorab'), created_by: P('admin') })
      const payRemoved = await tryAdd(tx, 'contractor_payments', { agreement_id: A.ids.ag_obj1, amount: 1, payer_id: P('prorab'), created_by: P('admin') })
      return { ...out, payMove, accRemoved, payRemoved }
    })
    expect(r).toEqual({
      accObj1: 'OK:1',
      accObj2: '23514:contractor_accepted_by_invalid',
      accBux: '23514:contractor_accepted_by_invalid',
      accUpd: '23514:contractor_accepted_by_invalid',
      payObj1: 'OK:1',
      payObj2: '23514:contractor_payer_invalid',
      payBuxObj2: 'OK:1',
      payDir: '23514:contractor_payer_invalid',
      payMove: '23514:contractor_payer_invalid',
      accRemoved: '23514:contractor_accepted_by_invalid',
      payRemoved: '23514:contractor_payer_invalid',
    })
  })
})

describe('L4 — ustalar rasmi: firma bo`yicha ko`ruvchi faqat ustalar bo`limini ko`ra olsa', () => {
  it('taminotchi — ish qabuli va tilxat rasmini ko`rmaydi (o`chirilgan ham); boshqa rasmlar — o`zgarishsiz; prorab — o`z obyekti', async () => {
    const r = await as('admin', async (tx) => {
      const accPath = photoPath()
      const payPath = photoPath()
      const obj2Path = photoPath()
      const loose = photoPath()
      for (const p of [accPath, payPath, obj2Path, loose]) await upload(tx, p, A.users.admin.authUid)
      const w = await accept(tx, { agreement_id: A.ids.ag_obj1, qty: 1, photo_path: accPath, created_by: P('admin') })
      await pay(tx, { agreement_id: A.ids.ag_obj2, receipt_photo_path: payPath, created_by: P('admin') })
      await accept(tx, { agreement_id: A.ids.ag_obj2, qty: 1, photo_path: obj2Path, created_by: P('admin') })
      const seen = async (): Promise<Record<string, number[]>> => {
        const out: Record<string, number[]> = {}
        for (const role of ['admin', 'direktor', 'buxgalter', 'taminotchi', 'prorab', 'haydovchi'] as const) {
          await to(tx, role)
          const counts: number[] = []
          for (const p of [accPath, payPath, obj2Path, loose]) {
            counts.push(await scalar<number>(tx, `select count(*)::int from storage.objects where name = $1`, [p]))
          }
          out[role] = counts
        }
        await to(tx, 'admin')
        return out
      }
      const before = await seen()
      await tx.query(`update public.work_acceptances set deleted_at = now() where id = $1`, [w])
      const afterDelete = await seen()
      return { before, afterDelete }
    })
    // [ish qabuli obj1, tilxat obj2, ish qabuli obj2, biriktirilmagan]
    expect(r.before).toEqual({
      admin: [1, 1, 1, 1],
      direktor: [1, 1, 1, 1],
      buxgalter: [1, 1, 1, 1],
      taminotchi: [0, 0, 0, 1],
      prorab: [1, 0, 0, 0],
      haydovchi: [0, 0, 0, 0],
    })
    expect(r.afterDelete.taminotchi).toEqual([0, 0, 0, 1])
    expect(r.afterDelete.direktor).toEqual([1, 1, 1, 1])
    // o'chirilgan qabul — prorab RLS bo'yicha ko'rmaydi
    expect(r.afterDelete.prorab).toEqual([0, 0, 0, 0])
  })
})
