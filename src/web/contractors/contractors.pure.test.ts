import { acceptancePreview } from '@/components/contractorPreview'
import { balanceSentence } from '@/components/contractorBalance'
import type { Alert } from '@/data/types'
import { t } from '@/i18n'
import { formatSum } from '@/lib/format'
import { CT_BRIGADA, CT_KARIM, makeAcceptance, makeAgreement, makeBalance, makeContractor, makePayment } from '@/test/contractorFixtures'
import { alertDetailText, contractorAlertHref } from '../alerts/alertDetails'
import { contractorsSheet } from '../exports'
import { mergeHistory, summarize, totals } from './summary'

const tc = t.contractors
const norm = (s: string) => s.replace(/\s/g, ' ')

const balances = [
  makeBalance(CT_KARIM, 'o-a', '1000.00', '400.00', '600.00'),
  makeBalance(CT_KARIM, 'o-b', '0.00', '250.00', '-250.00'),
  makeBalance(CT_BRIGADA, 'o-b', '300.00', '300.00', '0.00'),
]
const contractors = [makeContractor(CT_KARIM, 'Karim aka'), makeContractor(CT_BRIGADA, 'Brigada')]
const agreements = [makeAgreement('a1', CT_KARIM, 'o-a'), makeAgreement('a2', CT_BRIGADA, 'o-b', { object_name: 'Obyekt B' })]

describe('summary — usta bo‘yicha jami va kartochkalar', () => {
  it('filtrsiz: usta bo‘yicha balans (obyektlar yig‘indisi); kartochkalarda qarz va avans usta × obyekt bo‘yicha', () => {
    const rows = summarize(contractors, agreements, balances, null)
    expect(rows.map((r) => [r.contractor.name, r.accepted, r.paid, r.balance, r.state])).toEqual([
      ['Karim aka', '1000', '650', '350', 'qarz'],
      ['Brigada', '300', '300', '0', 'teng'],
    ])
    // Bir obyektdagi avans boshqasidagi qarzni yopmaydi
    expect(totals(balances, null)).toEqual({ accepted: '1300', paid: '950', debt: '600', overpaid: '250', overpaidCount: 1 })
  })

  it('obyekt filtri: faqat shu obyekt qatorlari; kelishuvi ham balansi ham yo‘q usta chiqmaydi', () => {
    const rows = summarize(contractors, agreements, balances, 'o-b')
    expect(rows.map((r) => [r.contractor.name, r.balance, r.state, r.agreements.length])).toEqual([
      ['Karim aka', '-250', 'avans_ortiq', 0],
      ['Brigada', '0', 'teng', 1],
    ])
    expect(summarize(contractors, agreements, balances, 'o-x')).toEqual([])
  })

  it('tarix: qabul va to‘lov sana bo‘yicha (yangisi birinchi)', () => {
    const h = mergeHistory(
      [makeAcceptance({ id: 'w1', accepted_at: '2026-11-05T05:00:00Z' })],
      [makePayment({ id: 'u1', paid_at: '2026-11-06T05:00:00Z' }), makePayment({ id: 'u0', paid_at: '2026-11-04T05:00:00Z' })],
    )
    expect(h.map((x) => x.key)).toEqual(['p:u1', 'w:w1', 'p:u0'])
  })

  it('Excel: summalar raqam, holat va ish turlari', () => {
    const sheet = contractorsSheet(summarize(contractors, agreements, balances, null))
    expect(sheet.sheetName).toBe(tc.exportSheet)
    expect(sheet.rows[0]).toMatchObject({ name: 'Karim aka', accepted: '1000', balance: '350', state: tc.balanceStates.qarz, works: 'G‘isht terish (Obyekt A)' })
  })

  it('balans matni: qarz / teng / avans ortiq (modul)', () => {
    expect(norm(balanceSentence('600'))).toBe(norm(tc.balanceText.qarz(formatSum('600'))))
    expect(balanceSentence('0')).toBe(tc.balanceText.teng)
    expect(norm(balanceSentence('-250'))).toBe(norm(tc.balanceText.avans_ortiq(formatSum('250'))))
  })
})

describe('acceptancePreview — summa (workAmount) va reja qoldig‘i', () => {
  const ag = makeAgreement('a1', CT_KARIM, 'o-a', { rate: '85000.00', planned_qty: '100.000000', unit: 'm³' })
  it('hajm to‘g‘ri — summa, qoldiq; rejadan oshsa — "ortiq"', () => {
    const p = acceptancePreview(ag, '12', '10,5')
    expect(p).toMatchObject({ qty: { ok: true, value: '10.5' }, amount: '892500', over: false })
    expect(norm(p.planText ?? '')).toBe(norm(tc.planRemaining('77,5 m³')))
    const over = acceptancePreview(ag, '95', '10')
    expect(over.over).toBe(true)
    expect(norm(over.planText ?? '')).toBe(norm(tc.planOver('5 m³')))
  })
  it('hajm noto‘g‘ri — summa 0, sabab; reja yo‘q — matn yo‘q', () => {
    expect(acceptancePreview(ag, '0', '')).toMatchObject({ qty: { ok: false, reason: 'empty' }, amount: '0' })
    expect(acceptancePreview({ ...ag, planned_qty: null }, '0', '3').planText).toBeNull()
  })
})

describe('ogohlantirishlar — ustalar turlari', () => {
  const alert = (type: Alert['type'], details: Record<string, unknown>) => ({ type, details, base_unit: null, object_name: 'Obyekt A' })

  it('usta_avans_ortiq: to‘langan, qilingan, ortiqcha, ruxsat', () => {
    const text = alertDetailText(
      alert('usta_avans_ortiq', { contractor_id: CT_KARIM, contractor_name: 'Karim aka', object_id: 'o-a', paid: '700000', accepted: '400000', over: '300000', limit: '100000' }),
    )
    expect(norm(text)).toBe(norm(tc.alertAdvance('Karim aka', formatSum('700000'), formatSum('400000'), formatSum('300000'), formatSum('100000'))))
  })

  it('ish_rejadan_ortiq: hajm birlik bilan va foiz', () => {
    const text = alertDetailText(
      alert('ish_rejadan_ortiq', { contractor_name: 'Karim aka', work_name: 'G‘isht terish', unit: 'm³', planned: '100', accepted: '112.5', over_pct: '12.50' }),
    )
    expect(norm(text)).toBe(norm(tc.alertOverPlan('Karim aka', 'G‘isht terish', '112,5 m³', '100 m³', '12,5')))
  })

  it('usta_ozi_qabul: kim, qaysi usta, necha kun', () => {
    expect(alertDetailText(alert('usta_ozi_qabul', { profile_name: 'Ali', contractor_name: 'Karim aka', window_days: 30 }))).toBe(
      tc.alertSelfPaid('Ali', 'Karim aka', '30'),
    )
  })

  it('yozuvga bog‘langan (takroriy qabul, boshqa nomidan) — usta qatori + izoh; havola /contractors', () => {
    const dup = alertDetailText(
      alert('takroriy_yozuv', { table: 'work_acceptances', contractor_name: 'Karim aka', work_name: 'G‘isht terish', amount: '850000', window_minutes: 10 }),
    )
    expect(norm(dup)).toContain(norm(tc.alertLine('Karim aka', 'G‘isht terish', formatSum('850000'))))
    expect(dup).toContain(t.alertsPage.details.duplicateKinds.work_acceptances)
    const behalf = alertDetailText(alert('xarid_boshqa_nomidan', { table: 'contractor_payments', contractor_name: 'Karim aka', actor_name: 'Admin', payer_name: 'Ali', amount: '1' }))
    expect(behalf).toContain(tc.alertOnBehalf('Admin', 'Ali'))
    expect(contractorAlertHref({ type: 'usta_avans_ortiq', details: { contractor_id: CT_KARIM, object_id: '77777777-7777-4777-8777-777777777777' } })).toBe(
      `/contractors?contractor=${CT_KARIM}&object=77777777-7777-4777-8777-777777777777`,
    )
    expect(contractorAlertHref({ type: 'narx_ogishi', details: { contractor_id: CT_KARIM } })).toBeNull()
  })

  it('kelishuv o‘zgartirildi (table = contractor_agreements): usta · ish · obyekt; narx va reja o‘zgarishi; havola', () => {
    const d = {
      table: 'contractor_agreements',
      record_id: 'ag1',
      contractor_id: CT_KARIM,
      contractor_name: 'Karim aka',
      object_id: '77777777-7777-4777-8777-777777777777',
      object_name: 'Obyekt A',
      work_name: 'G‘isht terish',
      unit: 'm³',
      changed: ['rate', 'planned_qty'],
      before: { rate: '85000.00', planned_qty: '100.000000' },
      after: { rate: '90000.00', planned_qty: '120.000000' },
      actor_name: 'Admin',
    }
    const text = norm(alertDetailText(alert('yozuv_ozgartirildi', d)))
    expect(text).toContain(norm(tc.alertLine('Karim aka', 'G‘isht terish', 'Obyekt A')))
    expect(text).toContain(t.alertsPage.details.deletedKinds.contractor_agreements)
    expect(text).toContain(norm(`${formatSum('85000')} → ${formatSum('90000')}`))
    expect(text).toContain(t.alertsPage.details.changeFields.planned_qty)
    expect(text).toContain('100 m³ → 120 m³')
    expect(text).toContain('(Admin)')
    expect(contractorAlertHref(alert('yozuv_ozgartirildi', d))).toBe(`/contractors?contractor=${CT_KARIM}&object=77777777-7777-4777-8777-777777777777`)
    // Tekis old_/new_ kalitlari ham
    const flat = norm(
      alertDetailText(
        alert('yozuv_ozgartirildi', { table: 'contractor_agreements', contractor_name: 'Karim aka', work_name: 'G‘isht terish', unit: 'm³', old_rate: '85000', new_rate: '90000', old_planned_qty: '100', new_planned_qty: '100' }),
      ),
    )
    expect(flat).toContain(norm(`${formatSum('85000')} → ${formatSum('90000')}`))
    expect(flat).not.toContain(t.alertsPage.details.changeFields.planned_qty)
  })
})
