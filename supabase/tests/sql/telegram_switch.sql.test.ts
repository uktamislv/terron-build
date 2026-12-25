// Firma bo'yicha Telegram xabarlari o'chirgichi — 20261225000001_telegram_switch.sql.
// O'chiq firmaning navbatdagi xabarlari yuborilmaydi (skipped) va qayta yoqilganda ham chiqmaydi;
// boshqa firma ta'sirlanmaydi; o'chirgichni faqat admin o'zgartiradi.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asService, asUser, createDb, rows, scalar, type Db, type Tx } from './_harness'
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

/** Navbatga kunlik hisobot qatori (postgres sifatida — yozuvchi faqat tizim). */
async function enqueue(tx: Tx, companyId: string, date: string): Promise<string> {
  await tx.exec('reset role')
  const id = await scalar<string>(
    tx,
    `insert into public.notification_outbox (company_id, kind, report_date) values ($1, 'daily_report', $2) returning id`,
    [companyId, date],
  )
  await tx.exec('set local role service_role')
  return id
}

const claim = (tx: Tx): Promise<{ id: string }[]> => rows<{ id: string }>(tx, `select id from public.svc_claim_notifications(100)`)
const statusOf = (tx: Tx, id: string): Promise<string> =>
  scalar<string>(tx, `select status from public.notification_outbox where id = $1`, [id])

describe('companies.telegram_enabled', () => {
  it('standart — yoqilgan', async () => {
    expect(await scalar<boolean>(db, `select telegram_enabled from public.companies where id = $1`, [A.id])).toBe(true)
  })

  it('o`chiq firma: xabar olinmaydi va skipped; boshqa firma yuboriladi; qayta yoqilganda eski xabar chiqmaydi', async () => {
    const r = await asService(db, async (tx) => {
      await tx.query(`update public.companies set telegram_enabled = false where id = $1`, [A.id])
      const a = await enqueue(tx, A.id, '2026-12-01')
      const b = await enqueue(tx, B.id, '2026-12-01')
      const first = (await claim(tx)).map((c) => c.id)
      const afterOff = { a: await statusOf(tx, a), b: await statusOf(tx, b) }

      await tx.query(`update public.companies set telegram_enabled = true where id = $1`, [A.id])
      const a2 = await enqueue(tx, A.id, '2026-12-02')
      const second = (await claim(tx)).map((c) => c.id)
      return { a, b, a2, first, afterOff, second, aFinal: await statusOf(tx, a) }
    })
    expect(r.first).toContain(r.b)
    expect(r.first).not.toContain(r.a)
    expect(r.afterOff).toEqual({ a: 'skipped', b: 'sending' })
    // qayta yoqildi: yangi xabar yuboriladi, o'chiq paytdagisi — yo'q
    expect(r.second).toContain(r.a2)
    expect(r.second).not.toContain(r.a)
    expect(r.aFinal).toBe('skipped')
  })

  it('skipped — xato hisoblanmaydi (failed_7d_count)', async () => {
    const n = await asService(db, async (tx) => {
      await tx.query(`update public.companies set telegram_enabled = false where id = $1`, [A.id])
      await enqueue(tx, A.id, '2026-12-03')
      await claim(tx)
      await tx.exec('reset role')
      return scalar<number>(tx, `select private.outbox_failed_7d_count($1)`, [A.id])
    })
    expect(n).toBe(0)
  })

  it('admin o`zgartiradi (sozlama_ozgardi yoziladi); direktor va boshqa firma admini — yo`q', async () => {
    const set = (u: { authUid: string }, v: boolean) =>
      asUser(db, u.authUid, async (tx) => {
        const res = await tx.query(`update public.companies set telegram_enabled = $2 where id = $1`, [A.id, v])
        await tx.exec('reset role')
        return {
          affected: res.affectedRows,
          value: await scalar<boolean>(tx, `select telegram_enabled from public.companies where id = $1`, [A.id]),
          alert: await rows<{ details: { changes: { key: string; before: unknown; after: unknown }[] } }>(
            tx,
            `select details from public.alerts where company_id = $1 and type::text = 'sozlama_ozgardi'`,
            [A.id],
          ),
        }
      })
    const admin = await set(A.users.admin, false)
    expect(admin.value).toBe(false)
    expect(admin.alert.flatMap((a) => a.details.changes)).toContainEqual({ key: 'telegram_enabled', before: true, after: false })

    const direktor = await set(A.users.direktor, false)
    expect(direktor.value).toBe(true)
    const other = await set(B.users.admin, false)
    expect(other.value).toBe(true)
  })
})
