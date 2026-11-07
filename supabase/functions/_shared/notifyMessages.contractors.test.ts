// @vitest-environment node
// Ustalar (20261115): usta_avans_ortiq, ish_rejadan_ortiq, usta_ozi_qabul, contractor_on_your_name,
// mavjud alertlar (details.table = work_acceptances / contractor_payments), kunlik hisobot va haftalik podotchet.
import { describe, expect, it } from 'vitest'
import {
  type AlertPayload,
  type CashStatementPayload,
  type ContractorOnYourNamePayload,
  type DailyReportPayload,
  formatAlertDigest,
  formatAlertMessage,
  formatCashStatement,
  formatContractorOnYourName,
  formatDailyReport,
} from './notifyMessages.ts'

const SOM = 'so‘m'
const WHEN = '29.10.2026 14:32'
const T = '2026-10-29T09:32:00Z'

/** private.contractor_alert_extra natijasi (+ table). */
const ACC = {
  table: 'work_acceptances', record_id: 'w1', acceptance_id: 'w1', contractor_id: 'c1', contractor_name: 'Anvar brigadasi',
  agreement_id: 'g1', work_name: "G'isht terish", unit: 'm³', amount: '14400000.00', qty: '120.000000', rate: '120000.00',
  accepted_at: '2026-10-29T05:00:00Z', accepted_by: 'p1', accepted_by_name: 'Ali',
}
const PAY = {
  table: 'contractor_payments', record_id: 'cp1', payment_id: 'cp1', contractor_id: 'c1', contractor_name: 'Anvar brigadasi',
  agreement_id: null, work_name: null, unit: null, amount: '5000000.00', paid_at: '2026-10-29T05:00:00Z', payer_id: 'p1',
  payer_name: 'Ali', payment_source: 'podotchet',
}
const ACC_LINE = `Usta Anvar brigadasi: ish qabul 120 m³ (G'isht terish) — 14 400 000 ${SOM} · Obyekt A`
const PAY_LINE = `Usta Anvar brigadasi: to'lov — 5 000 000 ${SOM} · Obyekt A`

function alert(type: string, details: Record<string, unknown>, over: Partial<AlertPayload> = {}): AlertPayload {
  return {
    alert_id: 'a1', type, severity: 'ogohlantirish', object_name: 'Obyekt A', material_name: null, base_unit: null,
    details, created_at: T, ...over,
  }
}

describe('usta_avans_ortiq', () => {
  const d = {
    contractor_id: 'c1', contractor_name: 'Anvar brigadasi', object_id: 'o1', object_name: 'Obyekt A',
    paid: '6000000.00', accepted: '4000000.00', over: '2000000.00', limit: '500000.00', over_limit: '1500000.00',
  }
  it("to'liq matn", () => {
    expect(formatAlertMessage(alert('usta_avans_ortiq', d))).toBe(
      `💰 <b>Ustaga ortiqcha avans</b>\nUsta Anvar brigadasi · Obyekt A\n` +
        `To'langan: 6 000 000 ${SOM}, qilingan ish: 4 000 000 ${SOM}\n` +
        `Ortiqcha avans: 2 000 000 ${SOM} (ruxsat: 500 000 ${SOM})\n` +
        WHEN,
    )
  })
  it('limit 0 — "ruxsat" ko‘rsatilmaydi; details bo‘sh — xato yo‘q', () => {
    expect(formatAlertMessage(alert('usta_avans_ortiq', { ...d, limit: '0.00' }))).toContain(`Ortiqcha avans: 2 000 000 ${SOM}\n`)
    const t = formatAlertMessage(alert('usta_avans_ortiq', {}, { object_name: null }))
    expect(t).toBe(`💰 <b>Ustaga ortiqcha avans</b>\n${WHEN}`)
  })
})

describe('ish_rejadan_ortiq', () => {
  const d = {
    agreement_id: 'g1', contractor_id: 'c1', contractor_name: 'Anvar', object_id: 'o1', object_name: 'Obyekt A',
    work_name: "G'isht terish", unit: 'm³', planned: '100.000000', accepted: '130.000000', over_qty: '30.000000',
    over_pct: '30.00', threshold_pct: '10.00',
  }
  it("to'liq matn", () => {
    expect(formatAlertMessage(alert('ish_rejadan_ortiq', d))).toBe(
      `📏 <b>Ish rejadan ortiq qabul qilindi</b>\nUsta Anvar · G'isht terish · Obyekt A\n` +
        'Reja: 100 m³, qabul: 130 m³ (+30 %)\nChegara: 10 %\n' +
        WHEN,
    )
  })
  it('jiddiy — 🔴', () => {
    expect(formatAlertMessage(alert('ish_rejadan_ortiq', d, { severity: 'jiddiy' }))).toMatch(/^🔴 <b>Ish rejadan ortiq/)
  })
  it('HTML escape', () => {
    expect(formatAlertMessage(alert('ish_rejadan_ortiq', { ...d, work_name: '<b>x</b>' }))).toContain('&lt;b&gt;x&lt;/b&gt;')
  })
})

describe('usta_ozi_qabul', () => {
  it("to'liq matn", () => {
    const t = formatAlertMessage(
      alert(
        'usta_ozi_qabul',
        {
          contractor_id: 'c1', contractor_name: 'Anvar', object_id: 'o1', object_name: 'Obyekt A', profile_id: 'p1',
          profile_name: 'Ali', pairs: 3, last_acceptance_id: 'w', last_payment_id: 'cp', window_days: 30,
        },
        { severity: 'belgi' },
      ),
    )
    expect(t).toBe(
      "🔖 <b>Usta: o'zi qabul qilgan va o'zi to'lagan</b>\nUsta Anvar · Obyekt A\n" +
        'Bir odam shu ustaning ishini qabul qilgan va unga pul bergan\nKim: Ali\n30 kun ichida 3 marta\n' +
        WHEN,
    )
  })
})

describe('mavjud alertlar — usta yozuvlari', () => {
  it('xarid_boshqa_nomidan — ish qabuli', () => {
    expect(
      formatAlertMessage(alert('xarid_boshqa_nomidan', { ...ACC, buyer_name: 'Ali', profile_name: 'Ali', actor_name: 'Admin', via: 'insert' })),
    ).toBe(
      `👤 <b>Boshqa odam nomidan ish qabuli</b>\n${ACC_LINE}\nQabul qildi: Ali · kiritdi: Admin\nSana: 29.10.2026 10:00\n` + WHEN,
    )
  })
  it("xarid_boshqa_nomidan — ustaga to'lov (manba, keyin o'zgartirilgan)", () => {
    expect(formatAlertMessage(alert('xarid_boshqa_nomidan', { ...PAY, actor_name: 'Admin', via: 'update' }))).toBe(
      `👤 <b>Boshqa odam nomidan ustaga to'lov</b>\n${PAY_LINE}\nTo'lovchi: Ali · kiritdi: Admin (xaridor keyin o'zgartirildi)\n` +
        "To'lov: podotchet (qo'lingizdagi puldan)\nSana: 29.10.2026 10:00\n" +
        WHEN,
    )
  })
  it('yozuv_ozgartirildi — hajm (kelishuv birligida), narx, sana, kelishuv', () => {
    const t = formatAlertMessage(
      alert('yozuv_ozgartirildi', {
        ...ACC,
        changed: ['accepted_at', 'agreement_id', 'amount', 'qty', 'rate'],
        before: { qty: '100.000000', rate: '120000.00', amount: '12000000.00', accepted_at: '2026-10-28T05:00:00Z' },
        after: { qty: '120.000000', rate: '120000.00', amount: '14400000.00', accepted_at: '2026-10-29T05:00:00Z' },
        via: 'direct', actor_name: 'Admin', author_name: 'Ali',
      }),
    )
    expect(t).toBe(
      `✏️ <b>Ish qabuli o'zgartirildi</b>\n${ACC_LINE}\n` +
        "• Sana: 28.10.2026 10:00 → 29.10.2026 10:00\n• Kelishuv o'zgardi\n" +
        `• Summa: 12 000 000 ${SOM} → 14 400 000 ${SOM}\n• Hajm: 100 m³ → 120 m³\n` +
        `• Narx: 120 000 ${SOM} → 120 000 ${SOM}\n` +
        "O'zgartirdi: Admin (muallif: Ali)\n" +
        WHEN,
    )
  })
  it('yozuv_ozgartirildi — usta kelishuvi (narx, reja hajmi; qabuli bor kelishuv)', () => {
    const t = formatAlertMessage(
      alert('yozuv_ozgartirildi', {
        table: 'contractor_agreements', record_id: 'g1', agreement_id: 'g1', changed: ['planned_qty', 'rate'],
        before: { planned_qty: 100, rate: 120000 }, after: { planned_qty: 150, rate: 130000 }, via: 'direct', reason: null,
        actor_profile_id: 'p2', actor_name: 'Admin', author_id: 'p3', author_name: 'Buxgalter',
        contractor_id: 'c1', contractor_name: 'Anvar brigadasi', object_id: 'o1', object_name: 'Obyekt A',
        work_name: "G'isht terish", unit: 'm³', acceptances_count: 3, accepted_qty: 90,
      }),
    )
    expect(t).toBe(
      "✏️ <b>Usta kelishuvi o'zgartirildi</b>\nUsta Anvar brigadasi · G'isht terish · Obyekt A · qabul: 3 marta\n" +
        `• Reja hajmi: 100 m³ → 150 m³\n• Narx: 120 000 ${SOM} → 130 000 ${SOM}\n` +
        "O'zgartirdi: Admin (muallif: Buxgalter)\n" +
        WHEN,
    )
    // bo'sh details — xato yo'q
    expect(formatAlertMessage(alert('yozuv_ozgartirildi', { table: 'contractor_agreements' }, { object_name: null }))).toContain(
      "<b>Usta kelishuvi o'zgartirildi</b>",
    )
  })
  it("yozuv_tuzatildi — to'lov (correct_entry), cancel_own_entry", () => {
    const t = formatAlertMessage(
      alert(
        'yozuv_tuzatildi',
        {
          ...PAY, changed: ['amount'], before: { amount: '4000000.00' }, after: { amount: '5000000.00' }, via: 'correct_entry',
          actor_name: 'Ali', actor_profile_id: 'p1', author_id: 'p1', author_name: 'Ali', reason: 'Xato summa',
        },
        { severity: 'belgi' },
      ),
    )
    expect(t).toContain(`✏️ <b>Muallif yozuvni tuzatdi</b>\n${PAY_LINE}\n• Summa: 4 000 000 ${SOM} → 5 000 000 ${SOM}\nSabab: Xato summa`)
    const c = formatAlertMessage(
      alert('yozuv_tuzatildi', { ...ACC, via: 'cancel_own_entry', changed: ['deleted_at'], reason: 'Xato', actor_name: 'Ali' }, { severity: 'belgi' }),
    )
    expect(c).toBe(`✏️ <b>Muallif yozuvni bekor qildi</b>\n${ACC_LINE}\nSabab: Xato\nBekor qildi: Ali\n` + WHEN)
  })
  it('yozuv_ochirildi / yozuv_tiklandi — sarlavha, obyekt bir marta', () => {
    expect(formatAlertMessage(alert('yozuv_ochirildi', { ...ACC, actor_name: 'Admin' }))).toBe(
      `🗑 <b>Ish qabuli o'chirildi</b>\n${ACC_LINE}\nO'chirdi: Admin\n` + WHEN,
    )
    expect(formatAlertMessage(alert('yozuv_ochirildi', { ...PAY, actor_name: 'Admin' }))).toContain(`🗑 <b>Ustaga to'lov o'chirildi</b>\n${PAY_LINE}\n`)
    const res = formatAlertMessage(alert('yozuv_tiklandi', { ...PAY, actor_name: 'Admin', occurred_at: '2026-10-20T05:00:00Z', days_since: 2 }))
    expect(res).toBe(
      `♻️ <b>Ustaga to'lov tiklandi</b>\n${PAY_LINE}\nYozuv sanasi: 20.10.2026 (o'chirilganiga 2 kun)\nTikladi: Admin\n` + WHEN,
    )
    expect(formatAlertMessage(alert('yozuv_tiklandi', { ...ACC }))).toContain('♻️ <b>Ish qabuli tiklandi</b>')
  })
  it('takroriy_yozuv — qabul (record), rasm', () => {
    const t = formatAlertMessage(
      alert('takroriy_yozuv', { ...ACC, kind: 'record', window_minutes: 10, qty_base: '120', total_amount: '14400000' }, { severity: 'belgi' }),
    )
    expect(t).toBe(`🔁 <b>Takroriy yozuv</b>\n${ACC_LINE}\n10 daqiqa ichida xuddi shunday yozuv kiritildi (Ish qabuli)\n` + WHEN)
    const ph = formatAlertMessage(
      alert('takroriy_yozuv', { kind: 'photo', table: 'contractor_payments', first_table: 'work_acceptances', record_id: 'cp1' }),
    )
    expect(ph).toContain("Bu rasm boshqa yozuvda ham ishlatilgan (Ustaga to'lov → Ish qabuli)")
  })
  it('joylashuv_farqi — ish qabuli', () => {
    const t = formatAlertMessage(alert('joylashuv_farqi', { ...ACC, distance_m: 850, radius_m: 300, accuracy_m: 25 }, { severity: 'belgi' }))
    expect(t).toBe(`📍 <b>Joylashuv farqi</b>\n${ACC_LINE}\nIsh qabuli · Obyektdan 850 m uzoqda (ruxsat 300 m, aniqlik ±25 m)\n` + WHEN)
  })
  it('digest — usta konteksti', () => {
    const t = formatAlertDigest([
      alert('yozuv_ochirildi', ACC),
      alert('usta_avans_ortiq', { contractor_name: 'Anvar' }),
      alert('ish_rejadan_ortiq', { contractor_name: 'Anvar', work_name: 'Suvoq' }),
    ])
    expect(t).toContain(`🗑 Ish qabuli o'chirildi: ${ACC_LINE}`)
    expect(t).toContain('💰 Ustaga ortiqcha avans: Usta Anvar · Obyekt A')
    expect(t).toContain('📏 Ish rejadan ortiq qabul qilindi: Usta Anvar · Suvoq · Obyekt A')
    expect(t).toContain("o'chirish — 1, usta avansi — 1, rejadan ortiq ish — 1")
  })
})

describe('contractor_on_your_name', () => {
  const base = (over: Partial<ContractorOnYourNamePayload>): ContractorOnYourNamePayload => ({
    ...ACC, alert_id: 'a1', company_name: 'F', profile_id: 'p1', profile_name: 'Ali', actor_name: 'Admin', object_id: 'o1',
    object_name: 'Obyekt A', note: 'Ikkinchi qavat <devor>', ...over,
  })
  it('ish qabuli', () => {
    expect(formatContractorOnYourName(base({}))).toBe(
      `⚠️ <b>Sizning nomingizga ish qabuli kiritildi</b>\n${ACC_LINE}\nIzoh: Ikkinchi qavat &lt;devor&gt;\nKiritdi: Admin\n` +
        "29.10.2026 10:00\nAgar siz qilmagan bo'lsangiz — adminga ayting.",
    )
  })
  it("ustaga to'lov — manba, obyektsiz, izohsiz", () => {
    const t = formatContractorOnYourName({
      ...PAY, alert_id: 'a1', company_name: 'F', profile_name: 'Ali', actor_name: 'Admin', object_name: null, note: null,
      payment_source: 'firma',
    })
    expect(t).toBe(
      `⚠️ <b>Sizning nomingizga ustaga to'lov kiritildi</b>\nUsta Anvar brigadasi: to'lov — 5 000 000 ${SOM}\n` +
        "To'lov: firma hisobidan\nKiritdi: Admin\n29.10.2026 10:00\nAgar siz qilmagan bo'lsangiz — adminga ayting.",
    )
  })
})

describe('kunlik hisobot va haftalik podotchet — ustalar', () => {
  const report = (over: Partial<DailyReportPayload>): DailyReportPayload => ({
    date: '2026-10-29', period_start: '2026-10-28T15:00:00Z', period_end: '2026-10-29T15:00:00Z',
    company_name: 'F', kirim_count: 0, chiqim_count: 0, purchases_count: 0, purchases_sum: '0', requests_count: 0,
    alerts_new: 0, alerts_by_type: {}, self_received_count: 0, deleted_count: 0, restored_count: 0, failed_count: 0,
    transfers_pending_count: 0, chiqim_without_estimate_count: 0, ...over,
  })
  it('qabul / to‘lov / alertlar qatorlari', () => {
    const t = formatDailyReport(
      report({
        expenses_count: 1, expenses_sum: '1000.00', contractor_accepted_count: 3, contractor_accepted_sum: '14400000.00',
        contractor_paid_count: 2, contractor_paid_sum: '5000000.00', contractor_alerts: 1,
      }),
    )
    expect(t).toContain(
      `Xarajatlar: 1 ta, 1 000 ${SOM}\nUstalardan qabul qilingan ish: 3 ta, 14 400 000 ${SOM}\n` +
        `Ustalarga to'langan: 2 ta, 5 000 000 ${SOM}\n👷 Usta ogohlantirishlari: 1\nSo'rovlar: 0`,
    )
  })
  it('0 / yo‘q — chiqmaydi', () => {
    const zero = formatDailyReport(
      report({
        contractor_accepted_count: 0, contractor_accepted_sum: '0.00', contractor_paid_count: 0, contractor_paid_sum: '0.00',
        contractor_alerts: 0,
      }),
    )
    for (const t of [zero, formatDailyReport(report({}))]) expect(t).not.toContain('Usta')
  })

  const cash: CashStatementPayload = {
    date: '2026-11-09', period_start: '2026-11-02', period_end: '2026-11-08', company_name: 'F', profile_id: 'p',
    profile_name: 'Vali', issued_week: '1000000.00', spent_week: '400000.00', returned_week: '0.00', balance: '600000.00',
    oldest_open_date: null, days_open: null,
  }
  it('cash_statement: contractor_week > 0 — sarf ichida qator', () => {
    expect(formatCashStatement({ ...cash, expenses_week: '150000.00', contractor_week: '200000.00' })).toContain(
      `Sarflandi: 400 000 ${SOM}\nXarajatlar (sarf ichida): 150 000 ${SOM}\nUstalarga to'lov (sarf ichida): 200 000 ${SOM}\nQaytarildi`,
    )
  })
  it('cash_statement: 0 / yo‘q — chiqmaydi', () => {
    expect(formatCashStatement({ ...cash, contractor_week: '0.00' })).not.toContain('Ustalar')
    expect(formatCashStatement(cash)).not.toContain('Ustalar')
  })
})
