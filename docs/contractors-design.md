# Ustalar (yollanma ishchilar) bilan hisob-kitob

Maqsad: obyektda ishlaydigan ustalar va brigadalar bilan kelishuv, qilingan ishni qabul qilish, avans va to'lovlar — har bir usta bo'yicha kim kimdan qarz ekanini aniq ko'rsatish va pul yo'qolishining odatiy yo'llarini (ortiqcha avans, ikki marta qabul, smetadan ortiq hajm, o'zi qabul qilib o'zi to'lash) ogohlantirish bilan yopish.

Andoza — xarajatlar bo'limi (`docs/expenses-design.md`, `20261111000001_expenses.sql`). Qoidalar, podotchet, rasm, tarix, tuzatish, o'chirish — o'sha yerdagidek; bu hujjat faqat farqlarni va yangi narsalarni aytadi.

Migratsiya: `supabase/migrations/20261115000001_contractors.sql`.

## 1. Ma'lumotlar

Barcha jadvallarda: `company_id`, RLS, audit trigger, soft delete (`deleted_at`), `created_by`, `created_at`, `updated_at`. Pul — `numeric(18,2)`, miqdor — `numeric(20,6)`. Hech qayerda `float` yo'q.

### `contractors` — ustalar va brigadalar
- `name` (≤ 120, firma ichida `norm_name` bo'yicha unique, o'chirilmaganlar)
- `kind`: `'usta' | 'brigada'`
- `phone` (ixtiyoriy, `@shared/phone` normal shakli)
- `specialty` (≤ 80, ixtiyoriy: "G'isht teruvchi", "Elektrik")
- `members_count` (int > 0, ixtiyoriy)
- `note` (≤ 500), `is_active boolean default true`

Ustalar tizim foydalanuvchisi emas (`profiles` bilan bog'lanmaydi).

### `contractor_agreements` — kelishuvlar (qaysi obyektda qanday ish, qanday narx)
- `contractor_id` (FK), `object_id` (FK, majburiy)
- `work_name` (≤ 200)
- `unit` (≤ 50): ish birligi — "m³", "m²", "m", "dona", "kun", "oy", "ish" (butun ish uchun bitta summa). Kunbay to'lov — `unit = 'kun'`, oylik — `unit = 'oy'`.
- `rate numeric(18,2) > 0` — bir birlik narxi, so'm
- `planned_qty numeric(20,6)` (ixtiyoriy, > 0) — reja hajmi
- `estimate_item_id` (ixtiyoriy, FK `estimate_items`, `item_type = 'ish'`, shu obyekt smetasidan) — tanlansa `planned_qty` smeta miqdoridan to'ldiriladi (klient), server tekshiradi: bir firma va bir obyekt
- `status`: `'faol' | 'yopilgan'` (yopilgan kelishuvga ish qabul qilinmaydi)
- `note` (≤ 500)

### `work_acceptances` — qilingan ishni qabul qilish
- `agreement_id` (FK); `contractor_id`, `object_id` — trigger kelishuvdan to'ldiradi (klient qiymati e'tiborsiz)
- `qty numeric(20,6) > 0`
- `rate numeric(18,2)` — trigger kelishuvdan nusxalaydi (keyin narx o'zgarsa eski qabul summasi o'zgarmaydi)
- `amount numeric(18,2)` — trigger: `round(qty * rate, 2)`; `unit = 'ish'` bo'lsa ham shu formula (qty = 1 → rate)
- `accepted_at timestamptz` (orqa sana qoidasi — `b_op_date` bilan bir xil: admin emaslar uchun 3 kun)
- `accepted_by` (profil; admin emas bo'lsa = o'zi). Har doim: faol admin / super_admin yoki shu obyektga biriktirilgan (`object_members`) faol prorab — aks holda `contractor_accepted_by_invalid`
- Hajm oshirilsa (tuzatish yoki admin, `qty > eski`) — kelishuv `faol` va usta faol bo'lishi shart (`contractor_agreement_closed` / `contractor_inactive`); kamaytirish va izoh — ruxsat
- `photo_path`, `photo_sha256` (server, photo-hash navbati), geo ustunlari (`geo_lat/lng/accuracy_m/status` — kirim kabi, obyektdan uzoq bo'lsa mavjud joylashuv qoidasi)
- `note` (≤ 500)

### `contractor_payments` — avans va to'lovlar
- `contractor_id` (FK), `agreement_id` (ixtiyoriy, shu usta kelishuvi), `object_id` (**majburiy**; kelishuv berilsa — trigger kelishuvdan to'ldiradi, ikkalasi berilsa mos bo'lishi shart — `contractor_agreement_mismatch`; obyekt yo'q — `contractor_object_required`)
- Ustaning shu obyektda o'chirilmagan (faol yoki yopilgan) kelishuvi bo'lishi shart — barcha rollar, admin ham (`contractor_not_on_object`). Kelishuvsiz to'lov tayangan yagona tirik kelishuvni o'chirib / ko'chirib bo'lmaydi (`contractor_in_use`)
- `amount numeric(18,2) > 0`
- `paid_at timestamptz` (orqa sana qoidasi bilan)
- `payer_id` (kim berdi; admin emas bo'lsa = o'zi). Faol admin / super_admin / buxgalter yoki shu obyektga biriktirilgan faol prorab — aks holda `contractor_payer_invalid`
- `payment_source`: `'podotchet' | 'firma'` — xariddagi qoida bilan bir xil (to'lovchi podotchet oluvchi bo'lsa standart `podotchet`)
- `receipt_photo_path`, `receipt_photo_sha256` (ixtiyoriy — tilxat rasmi)
- `note` (≤ 500)

### Balans — `public.contractor_balances` (invoker view, RLS ostida)
`company_id, contractor_id, object_id, accepted_total, paid_total, balance = accepted_total − paid_total`.
- `balance > 0` — firma ustaga qarz; `= 0` — teng; `< 0` — avans qilingan ishdan ortiq.
- Obyekt bo'yicha qatorlar (`object_id` har doim bor — qabul va to'lovda majburiy). Usta bo'yicha jami — klient yig'adi yoki `object_id` siz guruhlangan ikkinchi view `contractor_totals`.
- O'chirilganlar hisobga olinmaydi.

Qoldiq/balans alohida saqlanmaydi — hisoblanadi.

## 2. Pul (podotchet)

`payment_source = 'podotchet'` to'lovlar xarid va xarajatlar kabi "sarflandi"ga qo'shiladi: `cash_balances`, `cash_position`, podotchet muddati (FIFO), haftalik hisob, dashboard pul kartasi — xarajatlar qo'shilgan har bir joyga.

## 3. Rollar va RLS

| Amal | Kim |
|---|---|
| Usta qo'shish / o'zgartirish | admin, buxgalter |
| Kelishuv qo'shish / o'zgartirish | admin, buxgalter |
| Ish qabul qilish | admin, prorab (faqat biriktirilgan obyekt, faol kelishuv) |
| Pul berish | admin, buxgalter (istalgan obyekt), prorab (biriktirilgan obyekt, faqat o'z nomidan). Hamma uchun: obyekt majburiy va ustaning shu obyektda kelishuvi bo'lishi shart |
| Ko'rish (hammasi) | admin, direktor, buxgalter, super_admin |
| Ko'rish (cheklangan) | prorab — biriktirilgan obyektlardagi kelishuvlar, ularning ustalari, qabullari va to'lovlari |

taminotchi, omborchi, haydovchi, tekshiruvchi — ko'rmaydi. Rasmlar (`photos` bucket): ish qabuli rasmi va to'lov tilxatini firma bo'yicha ko'ruvchilardan faqat admin, direktor, buxgalter, super_admin ko'radi (taminotchi — yo'q); prorab — yozuvni ko'ra olsa (biriktirilgan obyekt / o'zi); yuklagan odam — har doim. Yo'l formati boshqa jadvallar bilan bir xil (`<firma>/<yyyy>/<mm>/<uuid>.<ext>`), jadval yo'ldan emas, biriktirilgan yozuvdan aniqlanadi (`private.is_contractor_photo`). UPDATE — faqat admin bevosita; muallif `correct_entry` / `cancel_own_entry` orqali 30 daqiqa ichida (qabul va to'lov uchun). DELETE yo'q (soft delete).

## 4. Nazorat qoidalari (alerts)

Yangi `alert_type` qiymatlari. Har biri sof funksiya (`src/domain/contractors/`) va SQL'da bir xil shart, parity testi bilan.

1. **`usta_avans_ortiq`** (ogohlantirish) — usta + obyekt bo'yicha `paid_total − accepted_total > companies.contractor_advance_limit` (yangi sozlama, `numeric(18,2) default 0`, ≥ 0). Usta + obyekt bo'yicha bitta ochiq; to'lov / qabul / o'chirishdan keyin qayta baholanadi, chegaradan pastga tushsa avtomatik yopiladi. details: `contractor_id, object_id, paid, accepted, over`.
2. **`ish_rejadan_ortiq`** (ogohlantirish; 3× chegaradan ortiq — jiddiy) — kelishuvda `planned_qty` bo'lsa va qabul qilingan jami hajm `planned_qty` dan firma `receipt_mismatch_pct` (mavjud farq chegarasi) foizidan ko'p oshsa. Kelishuv bo'yicha bitta ochiq, qayta baholanadi. details: `agreement_id, planned, accepted, over_pct`.
3. **Takroriy qabul** — mavjud `takroriy_yozuv` (belgi): shu `created_by`, kelishuv, `qty` — `duplicate_window_minutes` ichida; rasm xeshi takrori ham (xarid / harakat / xarajat bilan birga).
4. **`usta_ozi_qabul`** (belgi) — ishni qabul qilgan odam o'sha ustaga oxirgi 30 kunda o'zi pul bergan bo'lsa (yoki teskarisi: pul bergan odam o'sha usta ishini 30 kun ichida o'zi qabul qilgan bo'lsa). Usta + obyekt + odam bo'yicha bitta ochiq. CLAUDE.md "O'zi tekshirmagan" qoidasining ustalar uchun varianti.
5. **O'zgartirish / o'chirish / tiklash** — `yozuv_ozgartirildi`, `yozuv_tuzatildi`, `yozuv_ochirildi`, `yozuv_tiklandi` — xarajatlardagidek (`table = 'work_acceptances' | 'contractor_payments'`).
   Kelishuv: kamida bitta tirik qabuli bor kelishuvda `rate` yoki `planned_qty` o'zgarsa — `yozuv_ozgartirildi` (ogohlantirish), details: `table = 'contractor_agreements'`, `record_id`, `agreement_id`, `changed`, `before` / `after` (`rate`, `planned_qty`), `via = 'direct'`, `actor_profile_id`, `actor_name`, `author_id`, `author_name`, `contractor_id`, `contractor_name`, `object_id`, `object_name`, `work_name`, `unit`, `acceptances_count`, `accepted_qty`. Tizim (auth.uid() yo'q) — alert yo'q.
6. **Boshqa nomidan** — admin `payer_id <> created_by` yoki `accepted_by <> created_by` → mavjud `xarid_boshqa_nomidan` (details `table`), o'sha odamga bildirishnoma.

## 5. Interfeys

### Veb panel — "Ustalar" (`/contractors`)
- Yon menyu: admin, direktor, buxgalter (super_admin ham).
- Yuqorida obyekt filtri va 3 kartochka: qilingan ish, to'langan, firma qarzi (yoki ortiqcha avans).
- Jadval: usta / brigada, ish turi (kelishuvlar), qilingan, to'langan, balans (sariq — qarzmiz, yashil — teng, qizil — avans ortiq). Excel eksport.
- Usta kartochkasi: kelishuvlar (reja va bajarilish chizig'i), tarix (qabul + to'lov, sana bo'yicha), tugmalar "Pul berish", "Kelishuv qo'shish", "Ishni qabul qilish" (admin).
- Sozlamalar sahifasida: "Ustaga ruxsat etilgan avans (so'm)" — `contractor_advance_limit`.

### Mini App (`/tg`) — prorab
- "Ish qabul" ekrani: usta (tugmalar, faol kelishuvi bor ustalar shu obyektda) → kelishuv (bitta bo'lsa avtomatik) → hajm (raqam + birlik ko'rsatiladi) → hisoblangan summa va reja qoldig'i → ixtiyoriy rasm → `MainButton` "Saqlash". 3–4 bosish.
- "Ustaga pul" ekrani: usta → summa → (podotchetdan) → ixtiyoriy tilxat rasmi → Saqlash. Qo'limdagi pul ko'rsatiladi.
- Bosh ekranda prorab uchun ikki yangi tugma; "Mening yozuvlarim"da qabul va to'lovlar ham.
- Direktor bosh ekranida: ustalarga umumiy qarz va avans ortiq soni.

### Tarix, hisobot, bot
- `audit_feed`, `deleted_records`, `audit_record_label`, `restore_record` oq ro'yxati — 4 yangi jadval.
- `dashboard_summary`: `contractor_paid` (davr), `contractor_accepted` (davr), `contractor_debt` (joriy jami musbat balans), `contractor_overpaid` (joriy jami manfiy balans moduli).
- Kunlik hisobot (20:00): qabul qilingan ish summasi, ustalarga to'langan, yangi usta ogohlantirishlari.
- Bot xabar shablonlari (`tg-dispatch`): `usta_avans_ortiq`, `ish_rejadan_ortiq`, `usta_ozi_qabul`.

## 6. Matnlar

Barcha interfeys matnlari `src/i18n/uz.ts` → `contractors` bo'limi. Sana `dd.mm.yyyy`, vaqt zonasi Asia/Tashkent, summa so'mda bo'shliq bilan guruhlangan.
