-- ============================================================================
-- Ustalar (yollanma ishchilar va brigadalar) bilan hisob-kitob.
-- Shartnoma: docs/contractors-design.md; baza tomoni — docs/db-design.md → "Ustalar".
-- Andoza — 20261111000001_expenses.sql (podotchet, rasm, tarix, tuzatish, o'chirish).
--
--   1. alert_type ∪ usta_avans_ortiq, ish_rejadan_ortiq, usta_ozi_qabul (faqat plpgsql
--      runtime'da yoki `type::text` bilan ishlatiladi — shu tranzaksiyada SQL'da emas).
--   2. companies.contractor_advance_limit (ustaga ruxsat etilgan avans, so'm).
--   3. Jadvallar: contractors, contractor_agreements, work_acceptances, contractor_payments
--      (RLS, audit, soft delete, guardlar: kelishuvdan nusxa, yopilgan kelishuv, nofaol usta).
--   4. View: contractor_balances, contractor_totals (security_invoker).
--   5. Nazorat qoidalari: usta_avans_ortiq, ish_rejadan_ortiq, usta_ozi_qabul, takroriy
--      qabul (+ rasm xeshi), joylashuv, boshqa nomidan, o'zgartirish / o'chirish / tiklash.
--   6. Umumiy funksiyalar (create or replace — oxirgi ta'riflardan aynan ko'chirilgan, faqat
--      ustalar jadvallari qo'shilgan): rasm yo'li, takroriy yozuv, posted change, soft delete
--      alert, correct_entry, cancel_own_entry, tarix, photo-hash navbati, storage.
--   7. Pul: cash_balances, cash_position, podotchet muddati, haftalik hisob — podotchet
--      to'lovlar "sarflandi" ga.
--   8. Hisobotlar: dashboard_summary, dashboard_blind_summary, kunlik hisobot.
--   9. Outbox: contractor_on_your_name.
-- Oldingi migratsiyalar o'zgartirilmaydi. Xato shakli: errcode + barqaror `hint` +
-- o'zbekcha `message` (docs/db-design.md → "Xato kalitlari").
-- ============================================================================

-- ============================================================================
-- 1. Enum
-- ============================================================================
alter type public.alert_type add value if not exists 'usta_avans_ortiq';
alter type public.alert_type add value if not exists 'ish_rejadan_ortiq';
alter type public.alert_type add value if not exists 'usta_ozi_qabul';

-- ============================================================================
-- 2. Firma sozlamasi (admin — companies_update; o'zgarsa sozlama_ozgardi avtomatik)
-- ============================================================================
alter table public.companies
  add column contractor_advance_limit numeric(18,2) not null default 0
    constraint companies_contractor_advance_limit_check check (contractor_advance_limit >= 0);

comment on column public.companies.contractor_advance_limit is
  'Ustaga ruxsat etilgan avans (so''m): usta + obyekt bo''yicha to''langan − qabul qilingan shu summadan '
  'oshsa — usta_avans_ortiq. docs/contractors-design.md.';

-- ============================================================================
-- 3a. Ustalar va brigadalar
-- ============================================================================
create table public.contractors (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id),
  name          text not null
                  constraint contractors_name_length_check check (char_length(btrim(name)) between 1 and 120),
  kind          text not null default 'usta'
                  constraint contractors_kind_check check (kind in ('usta', 'brigada')),
  phone         text constraint contractors_phone_check check (phone ~ '^\+[0-9]{9,15}$'),
  specialty     text constraint contractors_specialty_length_check check (char_length(specialty) between 1 and 80),
  members_count integer constraint contractors_members_count_check check (members_count > 0),
  note          text constraint contractors_note_length_check check (char_length(note) <= 500),
  is_active     boolean not null default true,
  created_by    uuid references public.profiles (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  constraint contractors_company_id_id_key unique (company_id, id)
);

comment on table public.contractors is
  'Ustalar va brigadalar (tizim foydalanuvchisi emas — profiles bilan bog''lanmaydi). docs/contractors-design.md.';

create unique index contractors_company_name_key
  on public.contractors (company_id, private.norm_name(name)) where deleted_at is null;
create index contractors_company_active_idx on public.contractors (company_id, is_active) where deleted_at is null;
create index contractors_created_by_idx on public.contractors (created_by);
create index contractors_company_deleted_idx on public.contractors (company_id, deleted_at) where deleted_at is not null;

-- ============================================================================
-- 3b. Kelishuvlar (qaysi obyektda qanday ish, qanday narx)
-- ============================================================================
create table public.contractor_agreements (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id),
  contractor_id    uuid not null,
  object_id        uuid not null,
  work_name        text not null
                     constraint contractor_agreements_work_name_length_check
                     check (char_length(btrim(work_name)) between 1 and 200),
  unit             text not null
                     constraint contractor_agreements_unit_length_check check (char_length(btrim(unit)) between 1 and 50),
  rate             numeric(18,2) not null constraint contractor_agreements_rate_check check (rate > 0),
  planned_qty      numeric(20,6) constraint contractor_agreements_planned_qty_check check (planned_qty > 0),
  estimate_item_id uuid,
  status           text not null default 'faol'
                     constraint contractor_agreements_status_check check (status in ('faol', 'yopilgan')),
  note             text constraint contractor_agreements_note_length_check check (char_length(note) <= 500),
  created_by       uuid references public.profiles (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  constraint contractor_agreements_company_id_id_key unique (company_id, id),
  constraint contractor_agreements_contractor_fkey foreign key (company_id, contractor_id)
    references public.contractors (company_id, id),
  constraint contractor_agreements_object_fkey foreign key (company_id, object_id)
    references public.objects (company_id, id),
  constraint contractor_agreements_estimate_item_fkey foreign key (company_id, estimate_item_id)
    references public.estimate_items (company_id, id)
);

comment on table public.contractor_agreements is
  'Usta bilan kelishuv: obyekt, ish turi, birlik, bir birlik narxi (so''m), reja hajmi. '
  'Yopilgan (status = yopilgan) kelishuvga ish qabul qilinmaydi.';

create index contractor_agreements_company_contractor_idx on public.contractor_agreements (company_id, contractor_id);
create index contractor_agreements_company_object_idx on public.contractor_agreements (company_id, object_id);
create index contractor_agreements_company_estimate_item_idx
  on public.contractor_agreements (company_id, estimate_item_id) where estimate_item_id is not null;
create index contractor_agreements_created_by_idx on public.contractor_agreements (created_by);
create index contractor_agreements_company_object_status_idx
  on public.contractor_agreements (company_id, object_id, status) where deleted_at is null;
create index contractor_agreements_company_deleted_idx
  on public.contractor_agreements (company_id, deleted_at) where deleted_at is not null;

-- ============================================================================
-- 3c. Ishni qabul qilish
-- ============================================================================
create table public.work_acceptances (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id),
  agreement_id   uuid not null,
  -- contractor_id, object_id, rate, amount — b_contractor_guard kelishuvdan (klient qiymati e'tiborsiz)
  contractor_id  uuid not null,
  object_id      uuid not null,
  qty            numeric(20,6) not null constraint work_acceptances_qty_check check (qty > 0 and qty < 1e14),
  rate           numeric(18,2) not null constraint work_acceptances_rate_check check (rate > 0),
  amount         numeric(18,2) not null constraint work_acceptances_amount_check check (amount >= 0),
  accepted_at    timestamptz not null default now(),
  accepted_by    uuid not null,
  photo_path     text,
  photo_sha256   text constraint work_acceptances_photo_sha256_check check (photo_sha256 ~ '^[0-9a-f]{64}$'),
  geo_lat        numeric(9,6) constraint work_acceptances_geo_lat_check check (geo_lat between -90 and 90),
  geo_lng        numeric(9,6) constraint work_acceptances_geo_lng_check check (geo_lng between -180 and 180),
  geo_accuracy_m integer constraint work_acceptances_geo_accuracy_check check (geo_accuracy_m between 0 and 100000),
  geo_status     text constraint work_acceptances_geo_status_check check (geo_status in ('ok', 'denied', 'unavailable')),
  note           text constraint work_acceptances_note_length_check check (char_length(note) <= 500),
  created_by     uuid references public.profiles (id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz,
  constraint work_acceptances_company_id_id_key unique (company_id, id),
  constraint work_acceptances_agreement_fkey foreign key (company_id, agreement_id)
    references public.contractor_agreements (company_id, id),
  constraint work_acceptances_contractor_fkey foreign key (company_id, contractor_id)
    references public.contractors (company_id, id),
  constraint work_acceptances_object_fkey foreign key (company_id, object_id) references public.objects (company_id, id),
  constraint work_acceptances_accepted_by_fkey foreign key (company_id, accepted_by)
    references public.profiles (company_id, id),
  constraint work_acceptances_geo_check check (
    (geo_lat is null) = (geo_lng is null)
    and (geo_lat is null or geo_status = 'ok')
    and (geo_status is distinct from 'ok' or geo_lat is not null)
    and (geo_accuracy_m is null or geo_lat is not null))
);

comment on table public.work_acceptances is
  'Qilingan ishni qabul qilish: amount = round(qty * rate, 2), rate — qabul paytidagi kelishuv narxi '
  '(keyin narx o''zgarsa eski qabul summasi o''zgarmaydi).';

create index work_acceptances_company_agreement_idx on public.work_acceptances (company_id, agreement_id);
create index work_acceptances_company_contractor_object_idx
  on public.work_acceptances (company_id, contractor_id, object_id) where deleted_at is null;
create index work_acceptances_company_object_idx on public.work_acceptances (company_id, object_id);
create index work_acceptances_company_accepted_by_idx on public.work_acceptances (company_id, accepted_by);
create index work_acceptances_created_by_idx on public.work_acceptances (created_by);
create index work_acceptances_company_accepted_at_idx
  on public.work_acceptances (company_id, accepted_at) where deleted_at is null;
create index work_acceptances_created_by_time_idx
  on public.work_acceptances (created_by, created_at desc) where deleted_at is null;
create index work_acceptances_company_deleted_idx
  on public.work_acceptances (company_id, deleted_at) where deleted_at is not null;
create index work_acceptances_photo_path_idx on public.work_acceptances (photo_path) where photo_path is not null;
create unique index work_acceptances_photo_path_key
  on public.work_acceptances (photo_path) where photo_path is not null and deleted_at is null;
create index work_acceptances_photo_sha_idx
  on public.work_acceptances (company_id, photo_sha256) where photo_sha256 is not null and deleted_at is null;

-- ============================================================================
-- 3d. Avans va to'lovlar
-- ============================================================================
create table public.contractor_payments (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references public.companies (id),
  contractor_id        uuid not null,
  agreement_id         uuid,
  -- majburiy; kelishuv berilsa — b_contractor_guard kelishuvdan (ikkalasi berilsa mos bo'lishi shart).
  -- Ustaning shu obyektda o'chirilmagan kelishuvi bo'lishi shart (contractor_not_on_object).
  object_id            uuid not null,
  amount               numeric(18,2) not null constraint contractor_payments_amount_check check (amount > 0),
  paid_at              timestamptz not null default now(),
  payer_id             uuid not null,
  payment_source       text not null
                         constraint contractor_payments_payment_source_check check (payment_source in ('podotchet', 'firma')),
  receipt_photo_path   text,
  receipt_photo_sha256 text constraint contractor_payments_receipt_photo_sha256_check
                         check (receipt_photo_sha256 ~ '^[0-9a-f]{64}$'),
  note                 text constraint contractor_payments_note_length_check check (char_length(note) <= 500),
  created_by           uuid references public.profiles (id),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  deleted_at           timestamptz,
  constraint contractor_payments_company_id_id_key unique (company_id, id),
  constraint contractor_payments_contractor_fkey foreign key (company_id, contractor_id)
    references public.contractors (company_id, id),
  constraint contractor_payments_agreement_fkey foreign key (company_id, agreement_id)
    references public.contractor_agreements (company_id, id),
  constraint contractor_payments_object_fkey foreign key (company_id, object_id) references public.objects (company_id, id),
  constraint contractor_payments_payer_fkey foreign key (company_id, payer_id) references public.profiles (company_id, id)
);

comment on table public.contractor_payments is
  'Ustaga avans va to''lovlar. payment_source = podotchet bo''lsa to''lovchining qo''lidagi puldan ayiriladi.';

create index contractor_payments_company_contractor_object_idx
  on public.contractor_payments (company_id, contractor_id, object_id) where deleted_at is null;
create index contractor_payments_company_agreement_idx on public.contractor_payments (company_id, agreement_id);
create index contractor_payments_company_object_idx on public.contractor_payments (company_id, object_id);
create index contractor_payments_company_payer_idx on public.contractor_payments (company_id, payer_id);
create index contractor_payments_company_payer_source_idx
  on public.contractor_payments (company_id, payer_id, payment_source) where deleted_at is null;
create index contractor_payments_created_by_idx on public.contractor_payments (created_by);
create index contractor_payments_company_paid_at_idx
  on public.contractor_payments (company_id, paid_at) where deleted_at is null;
create index contractor_payments_created_by_time_idx
  on public.contractor_payments (created_by, created_at desc) where deleted_at is null;
create index contractor_payments_company_deleted_idx
  on public.contractor_payments (company_id, deleted_at) where deleted_at is not null;
create index contractor_payments_receipt_photo_path_idx
  on public.contractor_payments (receipt_photo_path) where receipt_photo_path is not null;
create unique index contractor_payments_receipt_photo_path_key
  on public.contractor_payments (receipt_photo_path) where receipt_photo_path is not null and deleted_at is null;
create index contractor_payments_receipt_sha_idx
  on public.contractor_payments (company_id, receipt_photo_sha256)
  where receipt_photo_sha256 is not null and deleted_at is null;

-- Alertlar: usta / kelishuv bo'yicha qidiruv
create index alerts_company_contractor_idx
  on public.alerts (company_id, (details ->> 'contractor_id')) where details ? 'contractor_id';
create index alerts_company_agreement_idx
  on public.alerts (company_id, (details ->> 'agreement_id')) where details ? 'agreement_id';

-- ============================================================================
-- 4. RLS
--   Ko'rish: super_admin, admin, direktor, buxgalter — hammasi; prorab — biriktirilgan
--   obyektlardagi kelishuvlar, ularning ustalari, qabullari va to'lovlari (+ o'zi kiritgan /
--   o'zi qabul qilgan / o'zi to'lagan). taminotchi, omborchi, haydovchi, tekshiruvchi — hech
--   narsa. O'chirilganlar — admin, direktor, super_admin (+ muallif: qabul va to'lov).
-- ============================================================================

-- Firma bo'yicha ko'rish (ustalar bo'limi): super_admin, admin, direktor, buxgalter.
create function private.is_contractor_viewer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.my_role() in ('super_admin', 'admin', 'direktor', 'buxgalter'), false)
$$;
revoke execute on function private.is_contractor_viewer() from public, anon;
grant execute on function private.is_contractor_viewer() to authenticated, service_role;

alter table public.contractors enable row level security;
alter table public.contractors force row level security;
alter table public.contractor_agreements enable row level security;
alter table public.contractor_agreements force row level security;
alter table public.work_acceptances enable row level security;
alter table public.work_acceptances force row level security;
alter table public.contractor_payments enable row level security;
alter table public.contractor_payments force row level security;

-- contractors
create policy contractors_select on public.contractors
  for select to authenticated
  using (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (deleted_at is null or (select private.has_role('super_admin', 'admin', 'direktor')))
    and ((select private.is_contractor_viewer())
         or ((select private.has_role('prorab'))
             and exists (select 1 from public.contractor_agreements a
                          where a.company_id = contractors.company_id
                            and a.contractor_id = contractors.id
                            and a.deleted_at is null
                            and a.object_id in (select private.my_object_ids()))))
  );
create policy contractors_insert on public.contractors
  for insert to authenticated
  with check (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (select private.has_role('super_admin', 'admin', 'buxgalter'))
    and deleted_at is null
    and created_by = (select private.my_profile_id())
  );
create policy contractors_update on public.contractors
  for update to authenticated
  using (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (select private.has_role('super_admin', 'admin', 'buxgalter'))
  )
  with check (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (select private.has_role('super_admin', 'admin', 'buxgalter'))
  );

-- contractor_agreements
create policy contractor_agreements_select on public.contractor_agreements
  for select to authenticated
  using (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (deleted_at is null or (select private.has_role('super_admin', 'admin', 'direktor')))
    and ((select private.is_contractor_viewer())
         or ((select private.has_role('prorab')) and object_id in (select private.my_object_ids())))
  );
create policy contractor_agreements_insert on public.contractor_agreements
  for insert to authenticated
  with check (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (select private.has_role('super_admin', 'admin', 'buxgalter'))
    and deleted_at is null
    and created_by = (select private.my_profile_id())
  );
create policy contractor_agreements_update on public.contractor_agreements
  for update to authenticated
  using (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (select private.has_role('super_admin', 'admin', 'buxgalter'))
  )
  with check (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (select private.has_role('super_admin', 'admin', 'buxgalter'))
  );

-- work_acceptances
create policy work_acceptances_select on public.work_acceptances
  for select to authenticated
  using (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and not (select private.is_blind_counter())
    and (deleted_at is null or (select private.has_role('super_admin', 'admin', 'direktor')))
    and ((select private.is_contractor_viewer())
         or ((select private.has_role('prorab')) and object_id in (select private.my_object_ids()))
         or accepted_by = (select private.my_profile_id())
         or created_by = (select private.my_profile_id()))
  );
-- "Mening yozuvlarim": muallif o'zi kiritgan o'chirilgan qabulni ko'radi.
create policy work_acceptances_select_own_deleted on public.work_acceptances
  for select to authenticated
  using (
    deleted_at is not null
    and created_by = (select private.my_profile_id())
    and company_id = (select private.my_company_id())
    and not (select private.is_blind_counter())
  );
create policy work_acceptances_insert on public.work_acceptances
  for insert to authenticated
  with check (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and deleted_at is null
    and created_by = (select private.my_profile_id())
    and ((select private.has_role('super_admin', 'admin'))
         or ((select private.has_role('prorab'))
             and accepted_by = (select private.my_profile_id())
             and private.can_access_object(object_id)))
  );
create policy work_acceptances_update on public.work_acceptances
  for update to authenticated
  using (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (select private.has_role('super_admin', 'admin'))
  )
  with check (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (select private.has_role('super_admin', 'admin'))
  );

-- contractor_payments
create policy contractor_payments_select on public.contractor_payments
  for select to authenticated
  using (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and not (select private.is_blind_counter())
    and (deleted_at is null or (select private.has_role('super_admin', 'admin', 'direktor')))
    and ((select private.is_contractor_viewer())
         or ((select private.has_role('prorab')) and object_id in (select private.my_object_ids()))
         or payer_id = (select private.my_profile_id())
         or created_by = (select private.my_profile_id()))
  );
create policy contractor_payments_select_own_deleted on public.contractor_payments
  for select to authenticated
  using (
    deleted_at is not null
    and created_by = (select private.my_profile_id())
    and company_id = (select private.my_company_id())
    and not (select private.is_blind_counter())
  );
-- admin / super_admin — istalgan to'lovchi nomidan; buxgalter — o'z nomidan, istalgan obyekt;
-- prorab — o'z nomidan, faqat biriktirilgan obyekt. Obyekt majburiy (kelishuvdan yoki bevosita),
-- ustaning shu obyektda kelishuvi bo'lishi shart — b_contractor_guard (barcha rollar).
create policy contractor_payments_insert on public.contractor_payments
  for insert to authenticated
  with check (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and deleted_at is null
    and created_by = (select private.my_profile_id())
    and ((select private.has_role('super_admin', 'admin'))
         or ((select private.has_role('buxgalter'))
             and payer_id = (select private.my_profile_id())
             and private.can_access_object(object_id))
         or ((select private.has_role('prorab'))
             and payer_id = (select private.my_profile_id())
             and private.can_access_object(object_id)))
  );
create policy contractor_payments_update on public.contractor_payments
  for update to authenticated
  using (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (select private.has_role('super_admin', 'admin'))
  )
  with check (
    ((select private.is_super_admin()) or company_id = (select private.my_company_id()))
    and (select private.has_role('super_admin', 'admin'))
  );

revoke all on public.contractors, public.contractor_agreements, public.work_acceptances, public.contractor_payments
  from public, anon, authenticated, service_role;
grant select, insert, update on public.contractors, public.contractor_agreements, public.work_acceptances,
  public.contractor_payments to authenticated;
grant select, insert, update, delete on public.contractors, public.contractor_agreements, public.work_acceptances,
  public.contractor_payments to service_role;

-- ============================================================================
-- 5. Guardlar (BEFORE)
-- ============================================================================

-- Usta: nom btrim, firma ichida norm_name bo'yicha takrorlanmaydi; telefon E.164;
-- tirik kelishuvi yoki to'lovi bor ustani o'chirib bo'lmaydi.
create function private.tg_contractors_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
begin
  new.name      := btrim(new.name);
  new.specialty := nullif(btrim(new.specialty), '');
  new.note      := nullif(btrim(new.note), '');
  if new.phone is not null then
    if btrim(new.phone) = '' then
      new.phone := null;
    else
      v_phone := private.normalize_phone(new.phone);
      if v_phone is null then
        raise exception 'Telefon raqami noto''g''ri (masalan, +998 90 123 45 67)'
          using errcode = '23514', hint = 'contractor_phone_invalid';
      end if;
      new.phone := v_phone;
    end if;
  end if;

  if new.deleted_at is null
     and (tg_op = 'INSERT' or old.deleted_at is not null
          or private.norm_name(new.name) is distinct from private.norm_name(old.name)) then
    perform pg_advisory_xact_lock(hashtextextended('terron.contractors:' || new.company_id::text, 0));
    if exists (select 1 from public.contractors c
                where c.company_id = new.company_id
                  and private.norm_name(c.name) = private.norm_name(new.name)
                  and c.deleted_at is null
                  and c.id <> new.id) then
      raise exception 'Bu nomdagi usta allaqachon bor'
        using errcode = '23505', hint = 'contractor_duplicate';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.deleted_at is null and new.deleted_at is not null
     and (exists (select 1 from public.contractor_agreements a
                   where a.company_id = new.company_id and a.contractor_id = new.id and a.deleted_at is null)
          or exists (select 1 from public.contractor_payments p
                      where p.company_id = new.company_id and p.contractor_id = new.id and p.deleted_at is null)) then
    raise exception 'Ustaning kelishuvlari yoki to''lovlari bor — avval ularni o''chiring yoki ustani nofaol qiling'
      using errcode = '55000', hint = 'contractor_in_use';
  end if;
  return new;
end;
$$;
revoke execute on function private.tg_contractors_guard() from public, anon;

-- Kelishuv: matnlar btrim; usta tirik va faol (yangi / usta almashsa / tiklash — tirik);
-- smeta qatori — shu firma, shu obyekt smetasi, item_type = 'ish'; qabul yoki to'lovi bor
-- kelishuvning (yoki shu usta + obyektdagi yagona tirik kelishuv bo'lib, u yerda to'lov bor
-- bo'lsa) ustasi / obyekti o'zgarmaydi va u o'chirilmaydi.
create function private.tg_contractor_agreements_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_revived boolean := false;
  v_active  boolean;
  v_deleted timestamptz;
  v_item    record;
  v_used    boolean := false;
begin
  new.work_name := btrim(new.work_name);
  new.unit      := btrim(new.unit);
  new.note      := nullif(btrim(new.note), '');
  if tg_op = 'UPDATE' then
    v_revived := old.deleted_at is not null and new.deleted_at is null;
    if (new.contractor_id is distinct from old.contractor_id or new.object_id is distinct from old.object_id
        or (old.deleted_at is null and new.deleted_at is not null)) then
      v_used := exists (select 1 from public.work_acceptances w
                         where w.company_id = old.company_id and w.agreement_id = old.id and w.deleted_at is null)
             or exists (select 1 from public.contractor_payments p
                         where p.company_id = old.company_id and p.agreement_id = old.id and p.deleted_at is null)
             -- kelishuvsiz to'lov shu usta + obyektdagi yagona tirik kelishuvga tayanadi
             or (exists (select 1 from public.contractor_payments p
                          where p.company_id = old.company_id and p.contractor_id = old.contractor_id
                            and p.object_id = old.object_id and p.deleted_at is null)
                 and not exists (select 1 from public.contractor_agreements a2
                                  where a2.company_id = old.company_id and a2.contractor_id = old.contractor_id
                                    and a2.object_id = old.object_id and a2.deleted_at is null and a2.id <> old.id));
      if v_used then
        raise exception 'Kelishuv bo''yicha qabul yoki to''lov bor — ustasi va obyektini o''zgartirib yoki o''chirib bo''lmaydi (kelishuvni yoping)'
          using errcode = '55000', hint = 'contractor_in_use';
      end if;
    end if;
  end if;

  if new.deleted_at is null
     and (tg_op = 'INSERT' or v_revived or new.contractor_id is distinct from old.contractor_id) then
    select c.is_active, c.deleted_at into v_active, v_deleted
      from public.contractors c
     where c.company_id = new.company_id and c.id = new.contractor_id
       for share;
    -- topilmasa — kompozit FK (23503)
    if found and (v_deleted is not null or (not v_active and not v_revived)) then
      raise exception 'Usta o''chirilgan yoki nofaol'
        using errcode = 'P0001', hint = 'contractor_inactive';
    end if;
  end if;

  if new.estimate_item_id is not null and new.deleted_at is null
     and (tg_op = 'INSERT' or v_revived
          or new.estimate_item_id is distinct from old.estimate_item_id
          or new.object_id is distinct from old.object_id) then
    select i.item_type::text as item_type, i.deleted_at as item_deleted, e.object_id, e.deleted_at as est_deleted
      into v_item
      from public.estimate_items i
      join public.estimates e on e.company_id = i.company_id and e.id = i.estimate_id
     where i.company_id = new.company_id and i.id = new.estimate_item_id;
    if found and (v_item.item_type <> 'ish' or v_item.object_id is distinct from new.object_id
                  or v_item.item_deleted is not null or v_item.est_deleted is not null) then
      raise exception 'Smeta qatori shu obyekt smetasidagi ish turi bo''lishi kerak'
        using errcode = '23514', hint = 'contractor_estimate_item_invalid';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.tg_contractor_agreements_guard() from public, anon;

-- Usta yozuvidagi odam (qabul qiluvchi / to'lovchi): faol profil va roli p_wide_roles da (istalgan
-- obyekt) yoki shu obyektga biriktirilgan (object_members, o'chirilmagan) faol prorab.
create function private.contractor_actor_ok(p_company_id uuid, p_profile_id uuid, p_object_id uuid, p_wide_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles pr
     where pr.company_id = p_company_id
       and pr.id = p_profile_id
       and pr.deleted_at is null
       and pr.is_active
       and (pr.role::text = any (p_wide_roles)
            or (pr.role::text = 'prorab'
                and exists (select 1 from public.object_members m
                             where m.company_id = p_company_id
                               and m.object_id = p_object_id
                               and m.profile_id = pr.id
                               and m.deleted_at is null))))
$$;
revoke execute on function private.contractor_actor_ok(uuid, uuid, uuid, text[]) from public, anon, authenticated;

-- Ish qabuli: contractor_id, object_id, rate — kelishuvdan (INSERT yoki kelishuv almashsa),
-- aks holda eski qiymat; amount = round(qty * rate, 2). Yangi / kelishuv almashsa — kelishuv faol,
-- usta faol; hajm oshirilsa ham (UPDATE, qty > eski) — kelishuv faol, usta faol; tiklash —
-- kelishuv va usta o'chirilmagan. accepted_by: admin emas — o'zi; har doim — faol admin /
-- super_admin yoki shu obyektga biriktirilgan faol prorab (contractor_accepted_by_invalid).
create function private.tg_work_acceptances_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    boolean := auth.uid() is not null;
  v_admin   boolean := private.has_role('super_admin', 'admin');
  v_me      uuid := private.my_profile_id();
  v_revived boolean := false;
  v_change  boolean;
  v_grow    boolean;
  v_ag      record;
begin
  new.note := nullif(btrim(new.note), '');
  if new.photo_path is null then
    new.photo_sha256 := null;
  end if;
  if tg_op = 'UPDATE' then
    v_revived := old.deleted_at is not null and new.deleted_at is null;
  end if;
  v_change := tg_op = 'INSERT' or new.agreement_id is distinct from old.agreement_id;

  -- hajm oshirilsa (tuzatish / admin) — kelishuv faol va usta faol bo'lishi shart (yangi qabul kabi)
  v_grow := tg_op = 'UPDATE' and not v_change and new.deleted_at is null and new.qty > old.qty;

  if v_change or v_revived or v_grow then
    select a.contractor_id, a.object_id, a.rate, a.status, a.deleted_at,
           c.is_active as c_active, c.deleted_at as c_deleted
      into v_ag
      from public.contractor_agreements a
      join public.contractors c on c.company_id = a.company_id and c.id = a.contractor_id
     where a.company_id = new.company_id and a.id = new.agreement_id
       for share of a;
    if not found then
      raise exception 'Kelishuv topilmadi'
        using errcode = '23503', hint = 'contractor_agreement_not_found';
    end if;
    if new.deleted_at is null and (v_ag.deleted_at is not null or v_ag.c_deleted is not null) then
      raise exception 'Kelishuv yoki usta o''chirilgan'
        using errcode = 'P0001', hint = 'contractor_agreement_deleted';
    end if;
  end if;

  if v_change or v_grow then
    if new.deleted_at is null and v_ag.status = 'yopilgan' then
      raise exception 'Kelishuv yopilgan — unga ish qabul qilinmaydi'
        using errcode = 'P0001', hint = 'contractor_agreement_closed';
    end if;
    if new.deleted_at is null and not v_ag.c_active then
      raise exception 'Usta nofaol — unga ish qabul qilinmaydi'
        using errcode = 'P0001', hint = 'contractor_inactive';
    end if;
  end if;

  if v_change then
    new.contractor_id := v_ag.contractor_id;
    new.object_id     := v_ag.object_id;
    new.rate          := v_ag.rate;
  else
    new.contractor_id := old.contractor_id;
    new.object_id     := old.object_id;
    new.rate          := old.rate;
  end if;
  new.amount := round(new.qty * new.rate, 2);

  if tg_op = 'INSERT' then
    if v_user and not v_admin then
      new.accepted_by := v_me;
    else
      new.accepted_by := coalesce(new.accepted_by, new.created_by, v_me);
    end if;
  elsif v_user and not v_admin then
    new.accepted_by := old.accepted_by;
  end if;

  -- Qabul qiluvchi: faol admin / super_admin yoki shu obyektga biriktirilgan faol prorab.
  -- O'zi uchun kiritsa — RLS (work_acceptances_insert) tekshiradi; bu yerda — boshqa odam nomidan
  -- yoki obyekt almashganda (admin).
  if v_user and new.deleted_at is null
     and new.accepted_by is distinct from v_me
     -- INSERT: accepted_by = created_by ≠ o'zi — RLS (created_by = o'zi) rad etadi (42501)
     and (tg_op = 'UPDATE' or new.accepted_by is distinct from new.created_by)
     and (tg_op = 'INSERT'
          or new.accepted_by is distinct from old.accepted_by
          or new.object_id is distinct from old.object_id)
     and exists (select 1 from public.profiles pr where pr.company_id = new.company_id and pr.id = new.accepted_by)
     and not private.contractor_actor_ok(new.company_id, new.accepted_by, new.object_id,
                                         array['super_admin', 'admin']) then
    raise exception 'Ishni faqat faol administrator yoki shu obyektga biriktirilgan prorab qabul qiladi'
      using errcode = '23514', hint = 'contractor_accepted_by_invalid';
  end if;
  return new;
end;
$$;
revoke execute on function private.tg_work_acceptances_guard() from public, anon;

-- To'lov: kelishuv berilsa — usta mos (bo'sh bo'lsa kelishuvdan), obyekt kelishuvdan (klient
-- obyektni o'zi bersa — mos bo'lishi shart); obyekt majburiy. Yangi / usta, kelishuv yoki obyekt
-- almashsa / tiklash — kelishuv va usta o'chirilmagan va ustaning shu obyektda o'chirilmagan
-- (faol yoki yopilgan) kelishuvi bor (contractor_not_on_object) — barcha rollar, tizim ham.
create function private.tg_contractor_payments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_revived boolean := false;
  v_change  boolean;
  v_obj_set boolean;
  v_ag      record;
  v_deleted timestamptz;
begin
  new.note := nullif(btrim(new.note), '');
  if new.receipt_photo_path is null then
    new.receipt_photo_sha256 := null;
  end if;
  if tg_op = 'UPDATE' then
    v_revived := old.deleted_at is not null and new.deleted_at is null;
  end if;
  v_change := tg_op = 'INSERT' or new.agreement_id is distinct from old.agreement_id
              or new.contractor_id is distinct from old.contractor_id
              or new.object_id is distinct from old.object_id;
  -- obyektni klient o'zi berdi (INSERT da qiymat bor yoki UPDATE da o'zgartirildi)
  v_obj_set := new.object_id is not null and (tg_op = 'INSERT' or new.object_id is distinct from old.object_id);

  if new.agreement_id is not null then
    select a.contractor_id, a.object_id, a.deleted_at into v_ag
      from public.contractor_agreements a
     where a.company_id = new.company_id and a.id = new.agreement_id
       for share;
    if not found then
      raise exception 'Kelishuv topilmadi'
        using errcode = '23503', hint = 'contractor_agreement_not_found';
    end if;
    if new.deleted_at is null and (v_change or v_revived) and v_ag.deleted_at is not null then
      raise exception 'Kelishuv o''chirilgan'
        using errcode = 'P0001', hint = 'contractor_agreement_deleted';
    end if;
    if new.contractor_id is null then
      new.contractor_id := v_ag.contractor_id;
    elsif new.contractor_id is distinct from v_ag.contractor_id then
      raise exception 'Kelishuv boshqa ustaga tegishli'
        using errcode = '23514', hint = 'contractor_agreement_mismatch';
    end if;
    if v_obj_set and new.object_id is distinct from v_ag.object_id then
      raise exception 'Kelishuv boshqa obyektga tegishli'
        using errcode = '23514', hint = 'contractor_agreement_mismatch';
    end if;
    new.object_id := v_ag.object_id;
  end if;

  if new.object_id is null then
    raise exception 'To''lov uchun obyektni tanlang'
      using errcode = '23502', hint = 'contractor_object_required';
  end if;

  if new.deleted_at is null and (v_change or v_revived) then
    select c.deleted_at into v_deleted
      from public.contractors c
     where c.company_id = new.company_id and c.id = new.contractor_id
       for share;
    if found and v_deleted is not null then
      raise exception 'Usta o''chirilgan'
        using errcode = 'P0001', hint = 'contractor_inactive';
    end if;
    -- topilmasa — kompozit FK (23503)
    if found then
      perform 1
         from public.contractor_agreements a
        where a.company_id = new.company_id
          and a.contractor_id = new.contractor_id
          and a.object_id = new.object_id
          and a.deleted_at is null
        limit 1
          for share;
      if not found then
        raise exception 'Bu ustaning shu obyektda kelishuvi yo''q'
          using errcode = '23514', hint = 'contractor_not_on_object';
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.tg_contractor_payments_guard() from public, anon;

-- To'lovchi va to'lov manbai (tg_expenses_payer_guard — 20261112000001_audit3_fixes.sql D11 —
-- bilan bir xil qoida; to'lovchi: faol admin, super_admin, buxgalter yoki shu obyektga biriktirilgan
-- prorab — contractor_actor_ok). payer_id bo'sh — o'zi.
create function private.tg_contractor_payments_payer_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  boolean := auth.uid() is not null;
  v_admin boolean := private.has_role('super_admin', 'admin', 'buxgalter');
  v_rule  text;
begin
  if tg_op = 'INSERT' and new.payer_id is null then
    new.payer_id := coalesce(private.my_profile_id(), new.created_by);
  end if;

  -- To'lovchi: faol admin / super_admin / buxgalter (istalgan obyekt) yoki shu obyektga
  -- biriktirilgan faol prorab. O'zi to'lasa — RLS (contractor_payments_insert) tekshiradi; bu
  -- yerda — boshqa odam nomidan yoki obyekt almashganda (admin).
  if v_user and new.deleted_at is null
     and new.payer_id is distinct from private.my_profile_id()
     -- INSERT: payer_id = created_by ≠ o'zi — RLS (created_by = o'zi) rad etadi (42501)
     and (tg_op = 'UPDATE' or new.payer_id is distinct from new.created_by)
     and (tg_op = 'INSERT'
          or new.payer_id is distinct from old.payer_id
          or new.object_id is distinct from old.object_id)
     and exists (select 1 from public.profiles pr where pr.company_id = new.company_id and pr.id = new.payer_id)
     and not private.contractor_actor_ok(new.company_id, new.payer_id, new.object_id,
                                         array['super_admin', 'admin', 'buxgalter']) then
    raise exception 'Ustaga pulni faqat faol administrator, buxgalter yoki shu obyektga biriktirilgan prorab beradi'
      using errcode = '23514', hint = 'contractor_payer_invalid';
  end if;

  if tg_op = 'UPDATE' and v_user and not v_admin then
    new.payment_source := old.payment_source;
    return new;
  end if;
  if tg_op = 'UPDATE' and new.payment_source is null then
    new.payment_source := old.payment_source;
  end if;
  if tg_op = 'UPDATE' and new.payer_id is distinct from old.payer_id
     and new.payment_source is not distinct from old.payment_source then
    new.payment_source := case
      when exists (select 1 from public.cash_advances ca
                    where ca.company_id = new.company_id and ca.recipient_id = new.payer_id
                      and ca.kind = 'berildi' and ca.deleted_at is null) then 'podotchet'
      else 'firma'
    end;
  end if;
  if tg_op = 'INSERT' and (new.payment_source is null or (v_user and not v_admin)) then
    if not v_user then
      v_rule := 'podotchet';
    elsif exists (select 1 from public.cash_advances ca
                   where ca.company_id = new.company_id and ca.recipient_id = new.payer_id
                     and ca.kind = 'berildi' and ca.deleted_at is null) then
      v_rule := 'podotchet';
    else
      v_rule := 'firma';
    end if;
    new.payment_source := v_rule;
  end if;
  return new;
end;
$$;
revoke execute on function private.tg_contractor_payments_payer_guard() from public, anon;

-- ============================================================================
-- 6. Nazorat qoidalari
-- ============================================================================

-- Alert details uchun usta yozuvi qo'shimchasi (boshqa jadvallarda — bo'sh obyekt).
create function private.contractor_alert_extra(p_table text, p_row jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_table in ('work_acceptances', 'contractor_payments') then
      jsonb_build_object(
        'contractor_id',   p_row -> 'contractor_id',
        'contractor_name', (select c.name from public.contractors c
                             where c.company_id = (p_row ->> 'company_id')::uuid
                               and c.id = (p_row ->> 'contractor_id')::uuid),
        'agreement_id',    p_row -> 'agreement_id',
        'work_name',       (select a.work_name from public.contractor_agreements a
                             where a.company_id = (p_row ->> 'company_id')::uuid
                               and a.id = (p_row ->> 'agreement_id')::uuid),
        'unit',            (select a.unit from public.contractor_agreements a
                             where a.company_id = (p_row ->> 'company_id')::uuid
                               and a.id = (p_row ->> 'agreement_id')::uuid),
        'amount',          p_row -> 'amount')
      || case when p_table = 'work_acceptances' then
           jsonb_build_object(
             'acceptance_id',    p_row -> 'id',
             'qty',              p_row -> 'qty',
             'rate',             p_row -> 'rate',
             'accepted_at',      p_row -> 'accepted_at',
             'accepted_by',      p_row -> 'accepted_by',
             'accepted_by_name', (select p.full_name from public.profiles p
                                   where p.company_id = (p_row ->> 'company_id')::uuid
                                     and p.id = (p_row ->> 'accepted_by')::uuid))
         else
           jsonb_build_object(
             'payment_id',     p_row -> 'id',
             'paid_at',        p_row -> 'paid_at',
             'payer_id',       p_row -> 'payer_id',
             'payer_name',     (select p.full_name from public.profiles p
                                 where p.company_id = (p_row ->> 'company_id')::uuid
                                   and p.id = (p_row ->> 'payer_id')::uuid),
             'payment_source', p_row -> 'payment_source')
         end
    else '{}'::jsonb
  end
$$;
revoke execute on function private.contractor_alert_extra(text, jsonb) from public, anon, authenticated;

-- (1) usta_avans_ortiq (ogohlantirish): usta + obyekt (to'lov va qabulda obyekt majburiy) bo'yicha
--   advance = paid − accepted > companies.contractor_advance_limit. Bitta ochiq; ochiq bo'lsa
--   details yangilanadi; advance ≤ limit — within_threshold. Admin qo'lda yopgan alert: shu limit
--   va advance ≤ yopilgandagi advance bo'lsa qayta ochilmaydi.
--   details: contractor_id, contractor_name, object_id, object_name, paid, accepted,
--            over (= paid − accepted), limit, over_limit (= over − limit).
create function private.evaluate_contractor_advance(p_company_id uuid, p_contractor_id uuid, p_object_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit    numeric(18,2);
  v_paid     numeric(18,2);
  v_accepted numeric(18,2);
  v_over     numeric(18,2);
  v_alert    public.alerts%rowtype;
  v_det      jsonb;
begin
  if p_company_id is null or p_contractor_id is null or p_object_id is null then
    return;
  end if;
  perform private.alert_lock('usta_avans_ortiq:' || p_contractor_id::text || ':' || p_object_id::text);

  select c.contractor_advance_limit into v_limit from public.companies c where c.id = p_company_id;
  select coalesce(sum(p.amount), 0)::numeric(18,2) into v_paid
    from public.contractor_payments p
   where p.company_id = p_company_id and p.contractor_id = p_contractor_id
     and p.object_id = p_object_id
     and p.deleted_at is null;
  select coalesce(sum(w.amount), 0)::numeric(18,2) into v_accepted
    from public.work_acceptances w
   where w.company_id = p_company_id and w.contractor_id = p_contractor_id
     and w.object_id = p_object_id
     and w.deleted_at is null;
  v_over := (v_paid - v_accepted)::numeric(18,2);

  select a.* into v_alert
    from public.alerts a
   where a.company_id = p_company_id
     and a.details ? 'contractor_id'
     and (a.details ->> 'contractor_id') = p_contractor_id::text
     and (a.details ->> 'object_id') = p_object_id::text
     and a.type::text = 'usta_avans_ortiq'
     and a.status in ('yangi', 'korildi')
     and a.deleted_at is null
   order by a.created_at
   limit 1;

  v_det := jsonb_build_object(
    'contractor_id',   p_contractor_id,
    'contractor_name', (select c.name from public.contractors c where c.company_id = p_company_id and c.id = p_contractor_id),
    'object_id',       p_object_id,
    'object_name',     (select o.name from public.objects o where o.company_id = p_company_id and o.id = p_object_id),
    'paid',            v_paid,
    'accepted',        v_accepted,
    'over',            v_over,
    'limit',           coalesce(v_limit, 0),
    'over_limit',      (v_over - coalesce(v_limit, 0))::numeric(18,2));

  if v_over <= coalesce(v_limit, 0) then
    if v_alert.id is not null then
      perform private.auto_close_alert(v_alert.id, 'within_threshold', v_det);
    end if;
    return;
  end if;

  if v_alert.id is not null then
    if (v_alert.details - private.alert_meta_keys()) is distinct from v_det then
      update public.alerts set details = v_det || private.alert_meta(v_alert.details) where id = v_alert.id;
    end if;
    return;
  end if;

  if exists (
    select 1 from public.alerts a
     where a.company_id = p_company_id
       and a.details ? 'contractor_id'
       and (a.details ->> 'contractor_id') = p_contractor_id::text
       and (a.details ->> 'object_id') = p_object_id::text
       and a.type::text = 'usta_avans_ortiq'
       and a.status = 'yopildi'
       and a.deleted_at is null
       and coalesce((a.details ->> 'auto_closed')::boolean, false) = false
       and (a.details ->> 'limit')::numeric = coalesce(v_limit, 0)
       and (a.details ->> 'over')::numeric >= v_over
  ) then
    return;
  end if;

  insert into public.alerts (company_id, type, severity, object_id, details)
  values (p_company_id, 'usta_avans_ortiq'::public.alert_type, 'ogohlantirish', p_object_id, v_det);
end;
$$;
revoke execute on function private.evaluate_contractor_advance(uuid, uuid, uuid) from public, anon, authenticated;

-- (2) ish_rejadan_ortiq (ogohlantirish; jiddiy — chegara > 0 va over_pct >= 3 × chegara):
--   kelishuvda planned_qty bor va qabul qilingan jami hajm (accepted) reja hajmidan
--   companies.receipt_mismatch_pct foizidan ko'p oshsa: over_pct = round((accepted − planned) ×
--   100 / planned, 2) > pct. Kelishuv bo'yicha bitta ochiq; qayta baholanadi. Yopilish:
--   within_threshold, not_applicable (reja yo'q), agreement_deleted. Admin qo'lda yopgan:
--   shu reja va accepted ≤ yopilgandagi accepted — qayta ochilmaydi.
--   details: agreement_id, contractor_id, contractor_name, object_id, object_name, work_name,
--            unit, planned, accepted, over_qty, over_pct, threshold_pct.
create function private.evaluate_agreement_plan(p_agreement_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a        public.contractor_agreements%rowtype;
  v_pct      numeric;
  v_accepted numeric(20,6);
  v_over_pct numeric;
  v_sev      text;
  v_reason   text;
  v_alert    public.alerts%rowtype;
  v_det      jsonb;
begin
  select a.* into v_a from public.contractor_agreements a where a.id = p_agreement_id;
  if not found then
    return;
  end if;
  perform private.alert_lock('ish_rejadan_ortiq:' || v_a.id::text);

  select c.receipt_mismatch_pct into v_pct from public.companies c where c.id = v_a.company_id;
  v_pct := coalesce(v_pct, 0);
  select coalesce(sum(w.qty), 0)::numeric(20,6) into v_accepted
    from public.work_acceptances w
   where w.company_id = v_a.company_id and w.agreement_id = v_a.id and w.deleted_at is null;

  if v_a.planned_qty is not null then
    v_over_pct := round((v_accepted - v_a.planned_qty) * 100 / v_a.planned_qty, 2);
  end if;
  v_reason := case
                when v_a.deleted_at is not null then 'agreement_deleted'
                when v_a.planned_qty is null then 'not_applicable'
                when v_over_pct <= v_pct then 'within_threshold'
              end;
  v_sev := case when v_pct > 0 and v_over_pct >= 3 * v_pct then 'jiddiy' else 'ogohlantirish' end;

  select a.* into v_alert
    from public.alerts a
   where a.company_id = v_a.company_id
     and a.details ? 'agreement_id'
     and (a.details ->> 'agreement_id') = v_a.id::text
     and a.type::text = 'ish_rejadan_ortiq'
     and a.status in ('yangi', 'korildi')
     and a.deleted_at is null
   order by a.created_at
   limit 1;

  v_det := jsonb_build_object(
    'agreement_id',    v_a.id,
    'contractor_id',   v_a.contractor_id,
    'contractor_name', (select c.name from public.contractors c where c.company_id = v_a.company_id and c.id = v_a.contractor_id),
    'object_id',       v_a.object_id,
    'object_name',     (select o.name from public.objects o where o.company_id = v_a.company_id and o.id = v_a.object_id),
    'work_name',       v_a.work_name,
    'unit',            v_a.unit,
    'planned',         v_a.planned_qty,
    'accepted',        v_accepted,
    'over_qty',        case when v_a.planned_qty is not null then (v_accepted - v_a.planned_qty)::numeric(20,6) end,
    'over_pct',        v_over_pct,
    'threshold_pct',   v_pct);

  if v_reason is not null then
    if v_alert.id is not null then
      perform private.auto_close_alert(v_alert.id, v_reason, v_det);
    end if;
    return;
  end if;

  if v_alert.id is not null then
    if (v_alert.details - private.alert_meta_keys()) is distinct from v_det
       or v_alert.severity::text is distinct from v_sev then
      update public.alerts
         set details = v_det || private.alert_meta(v_alert.details),
             severity = v_sev::public.alert_severity
       where id = v_alert.id;
    end if;
    return;
  end if;

  if exists (
    select 1 from public.alerts a
     where a.company_id = v_a.company_id
       and a.details ? 'agreement_id'
       and (a.details ->> 'agreement_id') = v_a.id::text
       and a.type::text = 'ish_rejadan_ortiq'
       and a.status = 'yopildi'
       and a.deleted_at is null
       and coalesce((a.details ->> 'auto_closed')::boolean, false) = false
       and (a.details ->> 'planned')::numeric = v_a.planned_qty
       and (a.details ->> 'accepted')::numeric >= v_accepted
  ) then
    return;
  end if;

  insert into public.alerts (company_id, type, severity, object_id, details)
  values (v_a.company_id, 'ish_rejadan_ortiq'::public.alert_type, v_sev::public.alert_severity, v_a.object_id, v_det);
end;
$$;
revoke execute on function private.evaluate_agreement_plan(uuid) from public, anon, authenticated;

-- (4) usta_ozi_qabul (belgi): odam (p_profile_id) shu ustaning shu obyektdagi ishini qabul
--   qilgan va o'sha ustaga |paid_at − accepted_at| ≤ 30 kun ichida o'zi pul bergan (to'lov
--   obyekti farq qilishi mumkin). Usta + obyekt + odam bo'yicha bitta ochiq; juft qolmasa —
--   not_applicable. Admin qo'lda yopgan: juftlar soni oshmagan bo'lsa qayta ochilmaydi.
--   details: contractor_id, contractor_name, object_id, object_name, profile_id, profile_name,
--            pairs, last_acceptance_id, last_payment_id, window_days.
create function private.evaluate_contractor_self(
  p_company_id uuid, p_contractor_id uuid, p_object_id uuid, p_profile_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pairs  integer;
  v_last_w uuid;
  v_last_p uuid;
  v_alert  public.alerts%rowtype;
  v_det    jsonb;
begin
  if p_company_id is null or p_contractor_id is null or p_object_id is null or p_profile_id is null then
    return;
  end if;
  perform private.alert_lock('usta_ozi_qabul:' || p_contractor_id::text || ':' || p_object_id::text
                             || ':' || p_profile_id::text);

  select count(*)::integer,
         (array_agg(w.id order by w.accepted_at desc, w.id desc))[1],
         (array_agg(p.id order by p.paid_at desc, p.id desc))[1]
    into v_pairs, v_last_w, v_last_p
    from public.work_acceptances w
    join public.contractor_payments p
      on p.company_id = w.company_id
     and p.contractor_id = w.contractor_id
     and p.payer_id = w.accepted_by
     and p.deleted_at is null
     and p.paid_at >= w.accepted_at - interval '30 days'
     and p.paid_at <= w.accepted_at + interval '30 days'
   where w.company_id = p_company_id
     and w.contractor_id = p_contractor_id
     and w.object_id = p_object_id
     and w.accepted_by = p_profile_id
     and w.deleted_at is null;

  select a.* into v_alert
    from public.alerts a
   where a.company_id = p_company_id
     and a.details ? 'contractor_id'
     and (a.details ->> 'contractor_id') = p_contractor_id::text
     and (a.details ->> 'object_id') = p_object_id::text
     and (a.details ->> 'profile_id') = p_profile_id::text
     and a.type::text = 'usta_ozi_qabul'
     and a.status in ('yangi', 'korildi')
     and a.deleted_at is null
   order by a.created_at
   limit 1;

  if coalesce(v_pairs, 0) = 0 then
    if v_alert.id is not null then
      perform private.auto_close_alert(v_alert.id, 'not_applicable', jsonb_build_object('pairs', 0));
    end if;
    return;
  end if;

  v_det := jsonb_build_object(
    'contractor_id',      p_contractor_id,
    'contractor_name',    (select c.name from public.contractors c where c.company_id = p_company_id and c.id = p_contractor_id),
    'object_id',          p_object_id,
    'object_name',        (select o.name from public.objects o where o.company_id = p_company_id and o.id = p_object_id),
    'profile_id',         p_profile_id,
    'profile_name',       (select pr.full_name from public.profiles pr where pr.company_id = p_company_id and pr.id = p_profile_id),
    'pairs',              v_pairs,
    'last_acceptance_id', v_last_w,
    'last_payment_id',    v_last_p,
    'window_days',        30);

  if v_alert.id is not null then
    if (v_alert.details - private.alert_meta_keys()) is distinct from v_det then
      update public.alerts set details = v_det || private.alert_meta(v_alert.details) where id = v_alert.id;
    end if;
    return;
  end if;

  if exists (
    select 1 from public.alerts a
     where a.company_id = p_company_id
       and a.details ? 'contractor_id'
       and (a.details ->> 'contractor_id') = p_contractor_id::text
       and (a.details ->> 'object_id') = p_object_id::text
       and (a.details ->> 'profile_id') = p_profile_id::text
       and a.type::text = 'usta_ozi_qabul'
       and a.status = 'yopildi'
       and a.deleted_at is null
       and coalesce((a.details ->> 'auto_closed')::boolean, false) = false
       and (a.details ->> 'pairs')::integer >= v_pairs
  ) then
    return;
  end if;

  insert into public.alerts (company_id, type, severity, object_id, details)
  values (p_company_id, 'usta_ozi_qabul'::public.alert_type, 'belgi', p_object_id, v_det);
end;
$$;
revoke execute on function private.evaluate_contractor_self(uuid, uuid, uuid, uuid) from public, anon, authenticated;

-- Odam + usta bo'yicha barcha obyektlar (qabul qilgan obyektlari va ochiq alertlari).
create function private.evaluate_contractor_self_all(p_company_id uuid, p_contractor_id uuid, p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_obj uuid;
begin
  if p_company_id is null or p_contractor_id is null or p_profile_id is null then
    return;
  end if;
  for v_obj in
    select distinct x.o
      from (
        select w.object_id as o
          from public.work_acceptances w
         where w.company_id = p_company_id and w.contractor_id = p_contractor_id
           and w.accepted_by = p_profile_id and w.deleted_at is null
        union all
        select (a.details ->> 'object_id')::uuid
          from public.alerts a
         where a.company_id = p_company_id
           and a.details ? 'contractor_id'
           and (a.details ->> 'contractor_id') = p_contractor_id::text
           and (a.details ->> 'profile_id') = p_profile_id::text
           and a.type::text = 'usta_ozi_qabul'
           and a.status in ('yangi', 'korildi')
           and a.deleted_at is null
      ) x
     where x.o is not null
     order by 1
  loop
    perform private.evaluate_contractor_self(p_company_id, p_contractor_id, v_obj, p_profile_id);
  end loop;
end;
$$;
revoke execute on function private.evaluate_contractor_self_all(uuid, uuid, uuid) from public, anon, authenticated;

-- Joylashuv (joylashuv_farqi, belgi) — ish qabuli: evaluate_geo (harakat) bilan bir xil shart
--   (geo_status = 'ok', obyekt koordinatasi bor, masofa > radius + min(aniqlik, radius)).
--   Qabul bo'yicha bitta; shart yo'qolsa — not_applicable. details: table, record_id,
--   acceptance_id, distance_m, radius_m, accuracy_m, geo_lat, geo_lng, object_lat, object_lng.
create function private.evaluate_acceptance_geo(p_acceptance_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_w     public.work_acceptances%rowtype;
  v_o     record;
  v_dist  integer;
  v_far   boolean := false;
  v_alert public.alerts%rowtype;
begin
  select w.* into v_w from public.work_acceptances w where w.id = p_acceptance_id;
  if not found then
    return;
  end if;
  perform private.alert_lock('joylashuv_farqi:' || v_w.id::text);

  select o.lat, o.lng, o.radius_m into v_o
    from public.objects o
   where o.company_id = v_w.company_id and o.id = v_w.object_id;

  if v_w.deleted_at is null and v_w.geo_status = 'ok' and v_w.geo_lat is not null and v_o.lat is not null then
    v_dist := private.geo_distance_m(v_w.geo_lat, v_w.geo_lng, v_o.lat, v_o.lng);
    v_far := v_dist > greatest(coalesce(v_o.radius_m, 0), 0)
                     + least(greatest(coalesce(v_w.geo_accuracy_m, 0), 0), greatest(coalesce(v_o.radius_m, 0), 0));
  end if;

  select a.* into v_alert
    from public.alerts a
   where a.company_id = v_w.company_id
     and (a.details ->> 'record_id') = v_w.id::text
     and (a.details ->> 'table') = 'work_acceptances'
     and a.type = 'joylashuv_farqi'
     and a.deleted_at is null
   order by a.created_at desc
   limit 1;

  if not v_far then
    if v_alert.id is not null and v_alert.status in ('yangi', 'korildi') then
      perform private.auto_close_alert(v_alert.id, 'not_applicable');
    end if;
    return;
  end if;

  if v_alert.id is not null and v_alert.status in ('yangi', 'korildi') then
    if (v_alert.details ->> 'distance_m')::integer is distinct from v_dist then
      update public.alerts
         set details = details || jsonb_build_object(
               'distance_m', v_dist, 'radius_m', v_o.radius_m, 'accuracy_m', v_w.geo_accuracy_m,
               'geo_lat', v_w.geo_lat, 'geo_lng', v_w.geo_lng, 'object_lat', v_o.lat, 'object_lng', v_o.lng)
       where id = v_alert.id;
    end if;
    return;
  end if;
  if v_alert.id is not null and not coalesce((v_alert.details ->> 'auto_closed')::boolean, false) then
    return;   -- admin qo'lda yopgan
  end if;

  insert into public.alerts (company_id, type, severity, object_id, details)
  values (v_w.company_id, 'joylashuv_farqi', 'belgi', v_w.object_id,
          jsonb_build_object(
            'table',         'work_acceptances',
            'record_id',     v_w.id,
            'acceptance_id', v_w.id,
            'distance_m',    v_dist,
            'radius_m',      v_o.radius_m,
            'accuracy_m',    v_w.geo_accuracy_m,
            'geo_lat',       v_w.geo_lat,
            'geo_lng',       v_w.geo_lng,
            'object_lat',    v_o.lat,
            'object_lng',    v_o.lng)
          || private.contractor_alert_extra('work_acceptances', to_jsonb(v_w)));
end;
$$;
revoke execute on function private.evaluate_acceptance_geo(uuid) from public, anon, authenticated;

-- AFTER (work_acceptances): avans (eski va yangi usta+obyekt), reja (eski va yangi kelishuv),
-- o'zi qabul (eski va yangi usta+obyekt+odam), takroriy qabul, rasm xeshi takrori, joylashuv.
create function private.tg_work_acceptances_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select distinct x.c, x.o
      from (select new.contractor_id as c, new.object_id as o
            union all
            select old.contractor_id, old.object_id where tg_op = 'UPDATE') x
     order by 1, 2
  loop
    perform private.evaluate_contractor_advance(new.company_id, r.c, r.o);
  end loop;

  for r in
    select distinct x.a
      from (select new.agreement_id as a
            union all
            select old.agreement_id where tg_op = 'UPDATE') x
     order by 1
  loop
    perform private.evaluate_agreement_plan(r.a);
  end loop;

  for r in
    select distinct x.c, x.o, x.p
      from (select new.contractor_id as c, new.object_id as o, new.accepted_by as p
            union all
            select old.contractor_id, old.object_id, old.accepted_by where tg_op = 'UPDATE') x
     order by 1, 2, 3
  loop
    perform private.evaluate_contractor_self(new.company_id, r.c, r.o, r.p);
  end loop;

  if tg_op = 'INSERT' then
    perform private.evaluate_duplicate('work_acceptances', new.id);
  end if;
  if new.photo_sha256 is not null
     and (tg_op = 'INSERT' or new.photo_sha256 is distinct from old.photo_sha256
          or (old.deleted_at is not null and new.deleted_at is null)) then
    perform private.evaluate_duplicate_photo('work_acceptances', new.id);
  end if;

  if tg_op = 'INSERT' or new.geo_lat is distinct from old.geo_lat or new.geo_lng is distinct from old.geo_lng
     or new.geo_accuracy_m is distinct from old.geo_accuracy_m or new.geo_status is distinct from old.geo_status
     or new.object_id is distinct from old.object_id or new.deleted_at is distinct from old.deleted_at then
    perform private.evaluate_acceptance_geo(new.id);
  end if;
  return null;
end;
$$;
revoke execute on function private.tg_work_acceptances_rules() from public, anon;

-- AFTER (contractor_payments): avans (eski va yangi usta+obyekt), o'zi qabul (eski va yangi
-- usta+to'lovchi), rasm xeshi takrori.
create function private.tg_contractor_payments_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select distinct x.c, x.o
      from (select new.contractor_id as c, new.object_id as o
            union all
            select old.contractor_id, old.object_id where tg_op = 'UPDATE') x
     order by 1, 2
  loop
    perform private.evaluate_contractor_advance(new.company_id, r.c, r.o);
  end loop;

  for r in
    select distinct x.c, x.p
      from (select new.contractor_id as c, new.payer_id as p
            union all
            select old.contractor_id, old.payer_id where tg_op = 'UPDATE') x
     order by 1, 2
  loop
    perform private.evaluate_contractor_self_all(new.company_id, r.c, r.p);
  end loop;

  if new.receipt_photo_sha256 is not null
     and (tg_op = 'INSERT' or new.receipt_photo_sha256 is distinct from old.receipt_photo_sha256
          or (old.deleted_at is not null and new.deleted_at is null)) then
    perform private.evaluate_duplicate_photo('contractor_payments', new.id);
  end if;
  return null;
end;
$$;
revoke execute on function private.tg_contractor_payments_rules() from public, anon;

-- Kelishuv: reja / holat / o'chirish / tiklash o'zgarsa — reja qoidasi qayta baholanadi.
create function private.tg_contractor_agreements_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.evaluate_agreement_plan(new.id);
  return null;
end;
$$;
revoke execute on function private.tg_contractor_agreements_rules() from public, anon;

-- (5) Kelishuv narxi (rate) yoki reja hajmi (planned_qty) o'zgardi va kelishuvda kamida bitta
--   tirik qabul bor → yozuv_ozgartirildi (ogohlantirish). Shakl — tg_posted_change_alert bilan
--   bir xil (table, record_id, changed, before, after, via, actor_*, author_*) + usta konteksti.
--   Eski qabullar summasi o'zgarmaydi (rate qabulga nusxalangan), lekin keyingi qabullar va reja
--   nazorati o'zgaradi — shuning uchun direktor / admin bilishi kerak. Tizim (auth.uid() yo'q) —
--   alert yo'q (boshqa yozuv_ozgartirildi kabi).
--   details: table = 'contractor_agreements', record_id, agreement_id, changed, before, after,
--            via = 'direct', reason, actor_profile_id, actor_name, author_id, author_name,
--            contractor_id, contractor_name, object_id, object_name, work_name, unit,
--            acceptances_count, accepted_qty.
create function private.tg_contractor_agreement_change_alert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := private.my_profile_id();
  v_changed text[] := '{}';
  v_before  jsonb := '{}'::jsonb;
  v_after   jsonb := '{}'::jsonb;
  v_count   integer;
  v_qty     numeric(20,6);
begin
  if auth.uid() is null or old.deleted_at is not null or new.deleted_at is not null then
    return null;
  end if;
  if new.planned_qty is distinct from old.planned_qty then
    v_changed := array_append(v_changed, 'planned_qty');
    v_before  := v_before || jsonb_build_object('planned_qty', old.planned_qty);
    v_after   := v_after  || jsonb_build_object('planned_qty', new.planned_qty);
  end if;
  if new.rate is distinct from old.rate then
    v_changed := array_append(v_changed, 'rate');
    v_before  := v_before || jsonb_build_object('rate', old.rate);
    v_after   := v_after  || jsonb_build_object('rate', new.rate);
  end if;
  if cardinality(v_changed) = 0 then
    return null;
  end if;

  select count(*)::integer, coalesce(sum(w.qty), 0)::numeric(20,6)
    into v_count, v_qty
    from public.work_acceptances w
   where w.company_id = new.company_id and w.agreement_id = new.id and w.deleted_at is null;
  if v_count = 0 then
    return null;
  end if;

  insert into public.alerts (company_id, type, severity, object_id, details)
  values (new.company_id, 'yozuv_ozgartirildi', 'ogohlantirish', new.object_id,
          jsonb_build_object(
            'table',             'contractor_agreements',
            'record_id',         new.id,
            'agreement_id',      new.id,
            'changed',           to_jsonb(v_changed),
            'before',            v_before,
            'after',             v_after,
            'via',               'direct',
            'reason',            null,
            'actor_profile_id',  v_me,
            'actor_name',        (select p.full_name from public.profiles p where p.id = v_me),
            'author_id',         new.created_by,
            'author_name',       (select p.full_name from public.profiles p
                                   where p.company_id = new.company_id and p.id = new.created_by),
            'contractor_id',     new.contractor_id,
            'contractor_name',   (select c.name from public.contractors c
                                   where c.company_id = new.company_id and c.id = new.contractor_id),
            'object_id',         new.object_id,
            'object_name',       (select o.name from public.objects o
                                   where o.company_id = new.company_id and o.id = new.object_id),
            'work_name',         new.work_name,
            'unit',              new.unit,
            'acceptances_count', v_count,
            'accepted_qty',      v_qty));
  return null;
end;
$$;
revoke execute on function private.tg_contractor_agreement_change_alert() from public, anon;

-- Firma: avans chegarasi yoki farq chegarasi (receipt_mismatch_pct) o'zgarsa — usta qoidalari
-- qayta baholanadi (faollik bor juftlar / rejali kelishuvlar va ochiq alertlar).
create function private.tg_companies_contractor_reeval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  if new.contractor_advance_limit is distinct from old.contractor_advance_limit then
    for r in
      select distinct x.c, x.o
        from (
          select p.contractor_id as c, p.object_id as o
            from public.contractor_payments p where p.company_id = new.id and p.deleted_at is null
          union all
          select (a.details ->> 'contractor_id')::uuid, (a.details ->> 'object_id')::uuid
            from public.alerts a
           where a.company_id = new.id
             and a.details ? 'contractor_id'
             and a.type::text = 'usta_avans_ortiq'
             and a.status in ('yangi', 'korildi')
             and a.deleted_at is null
        ) x
       order by 1, 2
    loop
      perform private.evaluate_contractor_advance(new.id, r.c, r.o);
    end loop;
  end if;

  if new.receipt_mismatch_pct is distinct from old.receipt_mismatch_pct then
    for r in
      select a.id
        from public.contractor_agreements a
       where a.company_id = new.id and a.deleted_at is null and a.planned_qty is not null
       order by a.id
    loop
      perform private.evaluate_agreement_plan(r.id);
    end loop;
  end if;
  return null;
end;
$$;
revoke execute on function private.tg_companies_contractor_reeval() from public, anon;
create trigger zz_contractor_reeval after update on public.companies
  for each row when (old.contractor_advance_limit is distinct from new.contractor_advance_limit
                     or old.receipt_mismatch_pct is distinct from new.receipt_mismatch_pct)
  execute function private.tg_companies_contractor_reeval();

-- (6) Boshqa odam nomidan (admin): to'lov — payer_id ≠ o'zi, qabul — accepted_by ≠ o'zi →
--   xarid_boshqa_nomidan (details.table = jadval) + o'sha odamga outbox contractor_on_your_name.
create function private.tg_contractor_other_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := private.my_profile_id();
  v_row    jsonb := to_jsonb(new);
  v_col    text := case when tg_table_name = 'work_acceptances' then 'accepted_by' else 'payer_id' end;
  v_person uuid := (to_jsonb(new) ->> v_col)::uuid;
  v_pname  text;
  v_actor  text;
  v_obj    text;
  v_extra  jsonb;
  v_alert  uuid;
begin
  if auth.uid() is null or new.deleted_at is not null or v_person is null
     or v_person is not distinct from coalesce(v_me, new.created_by) then
    return null;
  end if;
  if tg_op = 'UPDATE' and v_person is not distinct from (to_jsonb(old) ->> v_col)::uuid then
    return null;
  end if;

  select p.full_name into v_pname from public.profiles p where p.company_id = new.company_id and p.id = v_person;
  select p.full_name into v_actor from public.profiles p where p.id = v_me;
  select o.name into v_obj from public.objects o where o.company_id = new.company_id and o.id = (v_row ->> 'object_id')::uuid;
  v_extra := private.contractor_alert_extra(tg_table_name, v_row);

  insert into public.alerts (company_id, type, severity, object_id, details)
  values (new.company_id, 'xarid_boshqa_nomidan'::public.alert_type, 'ogohlantirish', (v_row ->> 'object_id')::uuid,
          v_extra || jsonb_build_object(
            'table',            tg_table_name,
            'record_id',        new.id,
            'purchase_id',      null,
            'buyer_id',         v_person,
            'buyer_name',       v_pname,
            'profile_id',       v_person,
            'profile_name',     v_pname,
            'actor_profile_id', v_me,
            'actor_name',       v_actor,
            'object_id',        v_row -> 'object_id',
            'object_name',      v_obj,
            'material_id',      null,
            'material_name',    null,
            'via',              lower(tg_op)))
  returning id into v_alert;

  perform private.enqueue_workflow(new.company_id, 'contractor_on_your_name', new.id, v_person,
    v_extra || jsonb_build_object(
      'table',        tg_table_name,
      'record_id',    new.id,
      'alert_id',     v_alert,
      'company_name', (select c.name from public.companies c where c.id = new.company_id),
      'profile_id',   v_person,
      'profile_name', v_pname,
      'actor_name',   v_actor,
      'object_id',    v_row -> 'object_id',
      'object_name',  v_obj,
      'note',         v_row -> 'note'));
  return null;
end;
$$;
revoke execute on function private.tg_contractor_other_actor() from public, anon;

-- ============================================================================
-- 7. Triggerlar (tartib — alifbo: a_* → b_* → z_audit → zz_*)
-- ============================================================================
create trigger a_block_delete before delete on public.contractors
  for each row execute function private.tg_block_delete();
create trigger a_block_truncate before truncate on public.contractors
  for each statement execute function private.tg_block_truncate();
create trigger a_before_insert before insert on public.contractors
  for each row execute function private.tg_before_insert();
create trigger a_before_update before update on public.contractors
  for each row execute function private.tg_before_update();
create trigger b_contractor_guard before insert or update on public.contractors
  for each row execute function private.tg_contractors_guard();
create trigger z_audit after insert or update on public.contractors
  for each row execute function private.audit_row();

create trigger a_block_delete before delete on public.contractor_agreements
  for each row execute function private.tg_block_delete();
create trigger a_block_truncate before truncate on public.contractor_agreements
  for each statement execute function private.tg_block_truncate();
create trigger a_before_insert before insert on public.contractor_agreements
  for each row execute function private.tg_before_insert();
create trigger a_before_update before update on public.contractor_agreements
  for each row execute function private.tg_before_update();
create trigger b_contractor_guard before insert or update on public.contractor_agreements
  for each row execute function private.tg_contractor_agreements_guard();
create trigger z_audit after insert or update on public.contractor_agreements
  for each row execute function private.audit_row();
create trigger zz_agreement_rules after update on public.contractor_agreements
  for each row when (old.planned_qty is distinct from new.planned_qty
                     or old.deleted_at is distinct from new.deleted_at
                     or old.work_name is distinct from new.work_name
                     or old.unit is distinct from new.unit)
  execute function private.tg_contractor_agreements_rules();
create trigger zz_posted_change after update on public.contractor_agreements
  for each row when (old.rate is distinct from new.rate or old.planned_qty is distinct from new.planned_qty)
  execute function private.tg_contractor_agreement_change_alert();

create trigger a_block_delete before delete on public.work_acceptances
  for each row execute function private.tg_block_delete();
create trigger a_block_truncate before truncate on public.work_acceptances
  for each statement execute function private.tg_block_truncate();
create trigger a_before_insert before insert on public.work_acceptances
  for each row execute function private.tg_before_insert();
create trigger a_before_update before update on public.work_acceptances
  for each row execute function private.tg_before_update();
create trigger b_contractor_guard before insert or update on public.work_acceptances
  for each row execute function private.tg_work_acceptances_guard();
create trigger b_op_date before insert or update on public.work_acceptances
  for each row execute function private.tg_ops_op_date('accepted_at');
create trigger b_photo_hash_client before insert or update on public.work_acceptances
  for each row execute function private.tg_photo_hash_client('photo_sha256', 'photo_path');
create trigger b_photo_path before insert or update on public.work_acceptances
  for each row execute function private.tg_ops_photo_path('photo_path');
create trigger z_audit after insert or update on public.work_acceptances
  for each row execute function private.audit_row();
create trigger zz_contractor_rules_ins after insert on public.work_acceptances
  for each row execute function private.tg_work_acceptances_rules();
create trigger zz_contractor_rules_upd after update on public.work_acceptances
  for each row when (old.deleted_at is distinct from new.deleted_at
                     or old.qty is distinct from new.qty
                     or old.amount is distinct from new.amount
                     or old.agreement_id is distinct from new.agreement_id
                     or old.contractor_id is distinct from new.contractor_id
                     or old.object_id is distinct from new.object_id
                     or old.accepted_by is distinct from new.accepted_by
                     or old.accepted_at is distinct from new.accepted_at
                     or old.photo_sha256 is distinct from new.photo_sha256
                     or old.geo_lat is distinct from new.geo_lat
                     or old.geo_lng is distinct from new.geo_lng
                     or old.geo_accuracy_m is distinct from new.geo_accuracy_m
                     or old.geo_status is distinct from new.geo_status)
  execute function private.tg_work_acceptances_rules();
create trigger zz_deleted_alert after update on public.work_acceptances
  for each row when (old.deleted_at is distinct from new.deleted_at)
  execute function private.tg_soft_delete_alert();
create trigger zz_other_actor_ins after insert on public.work_acceptances
  for each row execute function private.tg_contractor_other_actor();
create trigger zz_other_actor_upd after update on public.work_acceptances
  for each row when (old.accepted_by is distinct from new.accepted_by)
  execute function private.tg_contractor_other_actor();
create trigger zz_photo_hash_ins after insert on public.work_acceptances
  for each row when (new.photo_path is not null and new.photo_sha256 is null and new.deleted_at is null)
  execute function private.tg_photo_hash_enqueue('photo_path');
create trigger zz_photo_hash_upd after update on public.work_acceptances
  for each row when (new.photo_path is not null and new.photo_sha256 is null and new.deleted_at is null
                     and (old.photo_path is distinct from new.photo_path
                          or old.photo_sha256 is not null
                          or old.deleted_at is not null))
  execute function private.tg_photo_hash_enqueue('photo_path');
create trigger zz_posted_change after update on public.work_acceptances
  for each row execute function private.tg_posted_change_alert();

create trigger a_block_delete before delete on public.contractor_payments
  for each row execute function private.tg_block_delete();
create trigger a_block_truncate before truncate on public.contractor_payments
  for each statement execute function private.tg_block_truncate();
create trigger a_before_insert before insert on public.contractor_payments
  for each row execute function private.tg_before_insert();
create trigger a_before_update before update on public.contractor_payments
  for each row execute function private.tg_before_update();
create trigger b_contractor_guard before insert or update on public.contractor_payments
  for each row execute function private.tg_contractor_payments_guard();
create trigger b_op_date before insert or update on public.contractor_payments
  for each row execute function private.tg_ops_op_date('paid_at');
create trigger b_payer_guard before insert or update on public.contractor_payments
  for each row execute function private.tg_contractor_payments_payer_guard();
create trigger b_photo_hash_client before insert or update on public.contractor_payments
  for each row execute function private.tg_photo_hash_client('receipt_photo_sha256', 'receipt_photo_path');
create trigger b_photo_path before insert or update on public.contractor_payments
  for each row execute function private.tg_ops_photo_path('receipt_photo_path');
create trigger z_audit after insert or update on public.contractor_payments
  for each row execute function private.audit_row();
create trigger zz_contractor_rules_ins after insert on public.contractor_payments
  for each row execute function private.tg_contractor_payments_rules();
create trigger zz_contractor_rules_upd after update on public.contractor_payments
  for each row when (old.deleted_at is distinct from new.deleted_at
                     or old.amount is distinct from new.amount
                     or old.contractor_id is distinct from new.contractor_id
                     or old.object_id is distinct from new.object_id
                     or old.payer_id is distinct from new.payer_id
                     or old.paid_at is distinct from new.paid_at
                     or old.receipt_photo_sha256 is distinct from new.receipt_photo_sha256)
  execute function private.tg_contractor_payments_rules();
create trigger zz_deleted_alert after update on public.contractor_payments
  for each row when (old.deleted_at is distinct from new.deleted_at)
  execute function private.tg_soft_delete_alert();
create trigger zz_other_actor_ins after insert on public.contractor_payments
  for each row execute function private.tg_contractor_other_actor();
create trigger zz_other_actor_upd after update on public.contractor_payments
  for each row when (old.payer_id is distinct from new.payer_id)
  execute function private.tg_contractor_other_actor();
create trigger zz_photo_hash_ins after insert on public.contractor_payments
  for each row when (new.receipt_photo_path is not null and new.receipt_photo_sha256 is null and new.deleted_at is null)
  execute function private.tg_photo_hash_enqueue('receipt_photo_path');
create trigger zz_photo_hash_upd after update on public.contractor_payments
  for each row when (new.receipt_photo_path is not null and new.receipt_photo_sha256 is null and new.deleted_at is null
                     and (old.receipt_photo_path is distinct from new.receipt_photo_path
                          or old.receipt_photo_sha256 is not null
                          or old.deleted_at is not null))
  execute function private.tg_photo_hash_enqueue('receipt_photo_path');
create trigger zz_posted_change after update on public.contractor_payments
  for each row execute function private.tg_posted_change_alert();

-- ============================================================================
-- 8. Balans (qoldiq kabi — saqlanmaydi, hisoblanadi; invoker — RLS chaqiruvchi huquqida)
-- ============================================================================
create view public.contractor_balances
with (security_invoker = true)
as
with ledger as (
  select w.company_id, w.contractor_id, w.object_id,
         w.amount           as accepted,
         0::numeric(18,2)   as paid,
         w.accepted_at      as accepted_ts,
         null::timestamptz  as paid_ts
    from public.work_acceptances w
   where w.deleted_at is null
  union all
  select p.company_id, p.contractor_id, p.object_id,
         0::numeric(18,2),
         p.amount,
         null::timestamptz,
         p.paid_at
    from public.contractor_payments p
   where p.deleted_at is null
)
select l.company_id,
       l.contractor_id,
       l.object_id,
       sum(l.accepted)::numeric(18,2)                 as accepted_total,
       sum(l.paid)::numeric(18,2)                     as paid_total,
       (sum(l.accepted) - sum(l.paid))::numeric(18,2) as balance,
       max(l.accepted_ts)                             as last_accepted_at,
       max(l.paid_ts)                                 as last_paid_at
  from ledger l
 group by l.company_id, l.contractor_id, l.object_id;

comment on view public.contractor_balances is
  'Usta + obyekt bo''yicha: balance = accepted_total − paid_total (> 0 — firma ustaga qarz, < 0 — avans '
  'qilingan ishdan ortiq). To''lov va qabulda obyekt majburiy (object_id har doim bor). O''chirilganlar hisobga olinmaydi.';

create view public.contractor_totals
with (security_invoker = true)
as
select b.company_id,
       b.contractor_id,
       sum(b.accepted_total)::numeric(18,2) as accepted_total,
       sum(b.paid_total)::numeric(18,2)     as paid_total,
       sum(b.balance)::numeric(18,2)        as balance,
       max(b.last_accepted_at)              as last_accepted_at,
       max(b.last_paid_at)                  as last_paid_at
  from public.contractor_balances b
 group by b.company_id, b.contractor_id;

comment on view public.contractor_totals is 'Usta bo''yicha jami (contractor_balances obyektsiz guruhlangan).';

revoke all on public.contractor_balances, public.contractor_totals from public, anon, authenticated, service_role;
grant select on public.contractor_balances, public.contractor_totals to authenticated, service_role;

-- ============================================================================
-- 9. Outbox: contractor_on_your_name — admin boshqa odam nomidan qabul / to'lov kiritdi
--   (profile_id = o'sha odam, ref_id = yozuv; (yozuv, odam) bo'yicha bir marta;
--   notify_workflow ga qaramaydi — expense_on_your_name kabi).
-- ============================================================================
alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox drop constraint notification_outbox_kind_ref_check;
alter table public.notification_outbox
  add constraint notification_outbox_kind_check
    check (kind in ('alert', 'daily_report', 'alert_reminder', 'request_overdue', 'cash_statement', 'bug_report',
                    'request_created', 'request_decided', 'request_approved', 'transfer_sent',
                    'purchase_for_object', 'login_changed',
                    'transfer_cancelled', 'transfer_received', 'purchase_deleted',
                    'purchase_on_your_name', 'inventory_applied', 'alerts_digest',
                    'expense_on_your_name', 'contractor_on_your_name')),
  add constraint notification_outbox_kind_ref_check check (
    (kind in ('alert', 'alert_reminder') and alert_id is not null and report_date is null and profile_id is null
       and ref_id is null)
    or (kind in ('daily_report', 'request_overdue') and report_date is not null and alert_id is null
       and profile_id is null and ref_id is null)
    or (kind = 'cash_statement' and report_date is not null and alert_id is null and profile_id is not null
       and ref_id is null)
    or (kind in ('bug_report', 'alerts_digest') and alert_id is null and report_date is null and profile_id is null
       and ref_id is null)
    or (kind in ('request_created', 'request_approved', 'transfer_sent', 'purchase_for_object',
                 'transfer_cancelled', 'purchase_deleted')
       and alert_id is null and report_date is null and profile_id is null and ref_id is not null)
    or (kind in ('request_decided', 'login_changed', 'transfer_received', 'purchase_on_your_name', 'inventory_applied',
                 'expense_on_your_name', 'contractor_on_your_name')
       and alert_id is null and report_date is null and profile_id is not null and ref_id is not null)
  );

create unique index notification_outbox_contractor_person_key
  on public.notification_outbox (kind, ref_id, profile_id)
  where kind = 'contractor_on_your_name';

-- ============================================================================
-- 10. Umumiy funksiyalar — ustalar jadvallari qo'shildi (create or replace; boshqa mantiq
--     o'zgarmagan). Har biri ustida — manba.
-- ============================================================================

-- Manba: 20261111000001_expenses.sql:345
create or replace function private.tg_ops_photo_path()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_col     constant text := tg_argv[0];
  v_path    text := to_jsonb(new) ->> v_col;
  v_changed boolean;
  v_revived boolean := false;
  v_uid     uuid := auth.uid();
begin
  if v_path is not null and btrim(v_path) = '' then
    new := jsonb_populate_record(new, jsonb_build_object(v_col, null));
    v_path := null;
  end if;

  if v_path is null then
    return new;
  end if;
  v_changed := tg_op = 'INSERT' or v_path is distinct from (to_jsonb(old) ->> v_col);
  if tg_op = 'UPDATE' then
    v_revived := old.deleted_at is not null and new.deleted_at is null;
  end if;
  if not v_changed and not v_revived then
    return new;
  end if;

  if v_changed then
    if v_path !~ '^[0-9a-f-]{36}/[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$' then
      raise exception 'Rasm yo''li noto''g''ri formatda'
        using errcode = '23514', hint = 'ops_photo_path_format';
    end if;
    if split_part(v_path, '/', 1) <> new.company_id::text then
      raise exception 'Rasm boshqa firma papkasida — uni bu yozuvga biriktirib bo''lmaydi'
        using errcode = '23514', hint = 'ops_photo_path_company';
    end if;

    if v_uid is not null and not private.has_role('super_admin', 'admin') then
      if not exists (
        select 1 from storage.objects o
         where o.bucket_id = 'photos'
           and o.name = v_path
           and o.owner_id = v_uid::text
           and o.created_at > now() - interval '24 hours'
      ) then
        raise exception 'Rasm topilmadi yoki uni siz yuklamagansiz (rasm 24 soat ichida biriktirilishi kerak)'
          using errcode = '42501', hint = 'ops_photo_not_owned';
      end if;
    end if;
  end if;

  if new.deleted_at is null then
    perform pg_advisory_xact_lock(hashtextextended('terron.photo_path:' || v_path, 0));
    if exists (select 1 from public.movements m
                where m.photo_path = v_path and m.deleted_at is null
                  and (tg_table_name <> 'movements' or m.id <> new.id))
       or exists (select 1 from public.purchases p
                   where p.receipt_photo_path = v_path and p.deleted_at is null
                     and (tg_table_name <> 'purchases' or p.id <> new.id))
       or exists (select 1 from public.expenses e
                   where e.receipt_photo_path = v_path and e.deleted_at is null
                     and (tg_table_name <> 'expenses' or e.id <> new.id))
       or exists (select 1 from public.work_acceptances w
                   where w.photo_path = v_path and w.deleted_at is null
                     and (tg_table_name <> 'work_acceptances' or w.id <> new.id))
       or exists (select 1 from public.contractor_payments cp
                   where cp.receipt_photo_path = v_path and cp.deleted_at is null
                     and (tg_table_name <> 'contractor_payments' or cp.id <> new.id)) then
      raise exception 'Bu rasm boshqa yozuvga biriktirilgan — yangi rasm yuklang'
        using errcode = '23505', hint = 'ops_photo_reused';
    end if;
  end if;
  return new;
end;
$$;

-- Manba: 20261111000001_expenses.sql:1321
create or replace function private.duplicate_matches(p_table text, p_record uuid, p_first uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_window integer;
begin
  if p_table = 'movements' then
    select c.duplicate_window_minutes into v_window
      from public.movements r join public.companies c on c.id = r.company_id where r.id = p_record;
    return exists (
      select 1
        from public.movements r
        join public.movements f on f.company_id = r.company_id and f.id = p_first
       where r.id = p_record
         and r.deleted_at is null and f.deleted_at is null
         and r.created_by = f.created_by
         and r.object_id = f.object_id and r.material_id = f.material_id
         and r.type = f.type and r.type in ('kirim', 'chiqim')
         and r.qty_base = f.qty_base
         and f.created_at <= r.created_at
         and f.created_at >= r.created_at - make_interval(mins => coalesce(v_window, 0)));
  end if;
  if p_table = 'expenses' then
    select c.duplicate_window_minutes into v_window
      from public.expenses r join public.companies c on c.id = r.company_id where r.id = p_record;
    return exists (
      select 1
        from public.expenses r
        join public.expenses f on f.company_id = r.company_id and f.id = p_first
       where r.id = p_record
         and r.deleted_at is null and f.deleted_at is null
         and r.created_by = f.created_by
         and r.category_id = f.category_id
         and r.object_id is not distinct from f.object_id
         and r.amount = f.amount
         and f.created_at <= r.created_at
         and f.created_at >= r.created_at - make_interval(mins => coalesce(v_window, 0)));
  end if;
  -- Ish qabuli: shu muallif, kelishuv, hajm (20261115000001_contractors)
  if p_table = 'work_acceptances' then
    select c.duplicate_window_minutes into v_window
      from public.work_acceptances r join public.companies c on c.id = r.company_id where r.id = p_record;
    return exists (
      select 1
        from public.work_acceptances r
        join public.work_acceptances f on f.company_id = r.company_id and f.id = p_first
       where r.id = p_record
         and r.deleted_at is null and f.deleted_at is null
         and r.created_by = f.created_by
         and r.agreement_id = f.agreement_id
         and r.qty = f.qty
         and f.created_at <= r.created_at
         and f.created_at >= r.created_at - make_interval(mins => coalesce(v_window, 0)));
  end if;
  if p_table <> 'purchases' then
    return false;
  end if;
  select c.duplicate_window_minutes into v_window
    from public.purchases r join public.companies c on c.id = r.company_id where r.id = p_record;
  return exists (
    select 1
      from public.purchases r
      join public.purchases f on f.company_id = r.company_id and f.id = p_first
     where r.id = p_record
       and r.deleted_at is null and f.deleted_at is null
       and r.created_by = f.created_by
       and r.object_id = f.object_id and r.material_id = f.material_id
       and r.qty_base = f.qty_base and r.total_amount = f.total_amount
       and f.created_at <= r.created_at
       and f.created_at >= r.created_at - make_interval(mins => coalesce(v_window, 0)));
end;
$$;

-- Manba: 20261113000001_audit3_review_fixes.sql:1200
create or replace function private.evaluate_duplicate(p_table text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company  uuid;
  v_by       uuid;
  v_object   uuid;
  v_material uuid;
  v_qty      numeric;
  v_total    numeric;
  v_type     text;
  v_category uuid;
  v_created  timestamptz;
  v_deleted  timestamptz;
  v_window   integer;
  v_first    uuid;
  v_first_at timestamptz;
  v_flag     uuid;   -- belgi qo'yiladigan (keyingi) yozuv
  v_orig     uuid;   -- uning juftidagi oldingi yozuv
begin
  if p_table = 'movements' then
    select m.company_id, m.created_by, m.object_id, m.material_id, m.qty_base, null, m.type::text,
           m.created_at, m.deleted_at
      into v_company, v_by, v_object, v_material, v_qty, v_total, v_type, v_created, v_deleted
      from public.movements m where m.id = p_id;
  elsif p_table = 'expenses' then
    select e.company_id, e.created_by, e.object_id, null, null, e.amount, null, e.category_id,
           e.created_at, e.deleted_at
      into v_company, v_by, v_object, v_material, v_qty, v_total, v_type, v_category, v_created, v_deleted
      from public.expenses e where e.id = p_id;
  elsif p_table = 'work_acceptances' then
    -- v_category — kelishuv (agreement_id), v_qty — hajm, v_total — summa
    select w.company_id, w.created_by, w.object_id, null, w.qty, w.amount, null, w.agreement_id,
           w.created_at, w.deleted_at
      into v_company, v_by, v_object, v_material, v_qty, v_total, v_type, v_category, v_created, v_deleted
      from public.work_acceptances w where w.id = p_id;
  elsif p_table = 'purchases' then
    select p.company_id, p.created_by, p.object_id, p.material_id, p.qty_base, p.total_amount, null,
           p.created_at, p.deleted_at
      into v_company, v_by, v_object, v_material, v_qty, v_total, v_type, v_created, v_deleted
      from public.purchases p where p.id = p_id;
  end if;
  if v_company is null or v_deleted is not null or v_by is null then
    return;
  end if;
  if p_table = 'movements' and v_type not in ('kirim', 'chiqim') then
    return;
  end if;

  -- Bir odamning parallel yozuvlari bir-birini ko'rishi uchun: qidiruvdan oldin muallif bo'yicha
  -- tranzaksiya qulfi (ikkinchisi birinchisi commit bo'lgach qidiradi, 3-tur D12).
  perform private.alert_lock('takroriy_yozuv:by:' || v_by::text);

  select c.duplicate_window_minutes into v_window from public.companies c where c.id = v_company;
  if coalesce(v_window, 0) <= 0 then
    return;   -- qoida o'chiq
  end if;

  if p_table = 'movements' then
    select m.id, m.created_at into v_first, v_first_at
      from public.movements m
     where m.company_id = v_company
       and m.created_by = v_by
       and m.object_id = v_object
       and m.material_id = v_material
       and m.type::text = v_type
       and m.qty_base = v_qty
       and m.deleted_at is null
       and m.id <> p_id
       and m.created_at <= v_created + make_interval(mins => v_window)
       and m.created_at >= v_created - make_interval(mins => v_window)
     order by m.created_at, m.id
     limit 1;
  elsif p_table = 'expenses' then
    select e.id, e.created_at into v_first, v_first_at
      from public.expenses e
     where e.company_id = v_company
       and e.created_by = v_by
       and e.category_id = v_category
       and e.object_id is not distinct from v_object
       and e.amount = v_total
       and e.deleted_at is null
       and e.id <> p_id
       and e.created_at <= v_created + make_interval(mins => v_window)
       and e.created_at >= v_created - make_interval(mins => v_window)
     order by e.created_at, e.id
     limit 1;
  elsif p_table = 'work_acceptances' then
    select w.id, w.created_at into v_first, v_first_at
      from public.work_acceptances w
     where w.company_id = v_company
       and w.created_by = v_by
       and w.agreement_id = v_category
       and w.qty = v_qty
       and w.deleted_at is null
       and w.id <> p_id
       and w.created_at <= v_created + make_interval(mins => v_window)
       and w.created_at >= v_created - make_interval(mins => v_window)
     order by w.created_at, w.id
     limit 1;
  else
    select p.id, p.created_at into v_first, v_first_at
      from public.purchases p
     where p.company_id = v_company
       and p.created_by = v_by
       and p.object_id = v_object
       and p.material_id = v_material
       and p.qty_base = v_qty
       and p.total_amount = v_total
       and p.deleted_at is null
       and p.id <> p_id
       and p.created_at <= v_created + make_interval(mins => v_window)
       and p.created_at >= v_created - make_interval(mins => v_window)
     order by p.created_at, p.id
     limit 1;
  end if;
  if v_first is null then
    return;
  end if;
  -- Juftning keyingisi belgilanadi. Topilgan eng erta mos yozuv bizdan keyin (created_at katta)
  -- bo'lsa — oynada bizdan oldingi mos yozuv yo'q: belgi o'sha keyingiga, jufti — biz.
  -- Vaqt teng (bir tranzaksiyadagi yozuvlar) — avvalgidek baholanayotgan yozuv belgilanadi.
  if v_first_at <= v_created then
    v_flag := p_id;
    v_orig := v_first;
  else
    v_flag := v_first;
    v_orig := p_id;
  end if;

  perform private.alert_lock('takroriy_yozuv:record:' || v_flag::text);
  if exists (
    select 1 from public.alerts a
     where a.company_id = v_company
       and a.type = 'takroriy_yozuv'
       and a.deleted_at is null
       and (a.details ->> 'record_id') = v_flag::text
       and (a.details ->> 'kind') = 'record'
  ) then
    return;
  end if;

  insert into public.alerts (company_id, type, severity, object_id, material_id, movement_id, purchase_id, details)
  values (v_company, 'takroriy_yozuv', 'belgi', v_object, v_material,
          case when p_table = 'movements' then v_flag end,
          case when p_table = 'purchases' then v_flag end,
          jsonb_build_object(
            'kind',           'record',
            'table',          p_table,
            'record_id',      v_flag,
            'first_id',       v_orig,
            'window_minutes', v_window,
            'qty_base',       v_qty,
            'total_amount',   v_total,
            'movement_type',  v_type)
          || case when p_table = 'expenses' then jsonb_build_object('category_id', v_category)
                  when p_table = 'work_acceptances' then jsonb_build_object(
                    'agreement_id', v_category, 'qty', v_qty, 'amount', v_total)
                    || private.contractor_alert_extra('work_acceptances',
                         (select to_jsonb(w) from public.work_acceptances w where w.id = v_flag))
                  else '{}'::jsonb end);
end;
$$;

-- Manba: 20261111000001_expenses.sql:1505
create or replace function private.evaluate_duplicate_photo(p_table text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company  uuid;
  v_object   uuid;
  v_material uuid;
  v_sha      text;
  v_deleted  timestamptz;
  v_first    record;
begin
  if p_table = 'movements' then
    select m.company_id, m.object_id, m.material_id, m.photo_sha256, m.deleted_at
      into v_company, v_object, v_material, v_sha, v_deleted
      from public.movements m where m.id = p_id;
  elsif p_table = 'expenses' then
    select e.company_id, e.object_id, null, e.receipt_photo_sha256, e.deleted_at
      into v_company, v_object, v_material, v_sha, v_deleted
      from public.expenses e where e.id = p_id;
  elsif p_table = 'work_acceptances' then
    select w.company_id, w.object_id, null, w.photo_sha256, w.deleted_at
      into v_company, v_object, v_material, v_sha, v_deleted
      from public.work_acceptances w where w.id = p_id;
  elsif p_table = 'contractor_payments' then
    select cp.company_id, cp.object_id, null, cp.receipt_photo_sha256, cp.deleted_at
      into v_company, v_object, v_material, v_sha, v_deleted
      from public.contractor_payments cp where cp.id = p_id;
  elsif p_table = 'purchases' then
    select p.company_id, p.object_id, p.material_id, p.receipt_photo_sha256, p.deleted_at
      into v_company, v_object, v_material, v_sha, v_deleted
      from public.purchases p where p.id = p_id;
  end if;
  if v_company is null or v_sha is null or v_deleted is not null then
    return;
  end if;

  select x.tbl, x.id into v_first
    from (
      select 'movements'::text as tbl, m.id, m.created_at
        from public.movements m
       where m.company_id = v_company and m.photo_sha256 = v_sha and m.deleted_at is null
         and not (p_table = 'movements' and m.id = p_id)
      union all
      select 'purchases', p.id, p.created_at
        from public.purchases p
       where p.company_id = v_company and p.receipt_photo_sha256 = v_sha and p.deleted_at is null
         and not (p_table = 'purchases' and p.id = p_id)
      union all
      select 'expenses', e.id, e.created_at
        from public.expenses e
       where e.company_id = v_company and e.receipt_photo_sha256 = v_sha and e.deleted_at is null
         and not (p_table = 'expenses' and e.id = p_id)
      union all
      select 'work_acceptances', w.id, w.created_at
        from public.work_acceptances w
       where w.company_id = v_company and w.photo_sha256 = v_sha and w.deleted_at is null
         and not (p_table = 'work_acceptances' and w.id = p_id)
      union all
      select 'contractor_payments', cp.id, cp.created_at
        from public.contractor_payments cp
       where cp.company_id = v_company and cp.receipt_photo_sha256 = v_sha and cp.deleted_at is null
         and not (p_table = 'contractor_payments' and cp.id = p_id)
    ) x
   order by x.created_at, x.id
   limit 1;
  if not found then
    return;
  end if;

  perform private.alert_lock('takroriy_yozuv:photo:' || p_id::text);
  if exists (
    select 1 from public.alerts a
     where a.company_id = v_company
       and a.type = 'takroriy_yozuv'
       and a.deleted_at is null
       and (a.details ->> 'record_id') = p_id::text
       and (a.details ->> 'kind') = 'photo'
       and (a.details ->> 'sha256') = v_sha
  ) then
    return;
  end if;

  insert into public.alerts (company_id, type, severity, object_id, material_id, movement_id, purchase_id, details)
  values (v_company, 'takroriy_yozuv', 'ogohlantirish', v_object, v_material,
          case when p_table = 'movements' then p_id end,
          case when p_table = 'purchases' then p_id end,
          jsonb_build_object(
            'kind',        'photo',
            'table',       p_table,
            'record_id',   p_id,
            'first_id',    v_first.id,
            'first_table', v_first.tbl,
            'sha256',      v_sha));
end;
$$;

-- Manba: 20261111000001_expenses.sql:1586
create or replace function private.reevaluate_duplicate(p_table text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a        record;
  v_company uuid;
  v_by     uuid;
  v_created timestamptz;
  v_window integer;
  v_id     uuid;
begin
  if p_table = 'movements' then
    select m.company_id, m.created_by, m.created_at into v_company, v_by, v_created
      from public.movements m where m.id = p_id;
  elsif p_table = 'expenses' then
    select e.company_id, e.created_by, e.created_at into v_company, v_by, v_created
      from public.expenses e where e.id = p_id;
  elsif p_table = 'work_acceptances' then
    select w.company_id, w.created_by, w.created_at into v_company, v_by, v_created
      from public.work_acceptances w where w.id = p_id;
  elsif p_table = 'purchases' then
    select p.company_id, p.created_by, p.created_at into v_company, v_by, v_created
      from public.purchases p where p.id = p_id;
  end if;
  -- contractor_payments — "record" takroriy qoidasi yo'q
  if v_company is null then
    return;
  end if;

  for a in
    select x.id, (x.details ->> 'record_id')::uuid as rec, (x.details ->> 'first_id')::uuid as fst
      from public.alerts x
     where x.company_id = v_company
       and x.type = 'takroriy_yozuv'
       and x.status in ('yangi', 'korildi')
       and x.deleted_at is null
       and (x.details ->> 'kind') = 'record'
       and (x.details ->> 'table') = p_table
       and ((x.details ->> 'record_id') = p_id::text or (x.details ->> 'first_id') = p_id::text)
     order by x.id
  loop
    if not private.duplicate_matches(p_table, a.rec, a.fst) then
      perform private.auto_close_alert(a.id, 'not_applicable');
    end if;
  end loop;

  -- (2) avtomatik yopilgan "record" alerti bo'lsa va yana mos kelsa — qayta ochiladi
  for a in
    select x.id, (x.details ->> 'first_id')::uuid as fst
      from public.alerts x
     where x.company_id = v_company
       and x.type = 'takroriy_yozuv'
       and x.status = 'yopildi'
       and x.deleted_at is null
       and coalesce((x.details ->> 'auto_closed')::boolean, false)
       and (x.details ->> 'kind') = 'record'
       and (x.details ->> 'record_id') = p_id::text
     order by x.created_at desc
     limit 1
  loop
    if private.duplicate_matches(p_table, p_id, a.fst) then
      update public.alerts
         set status = 'yangi',
             details = (details - 'auto_closed' - 'closed_reason' - 'closed_by_actor')
                       || jsonb_build_object('reopened_at', now())
       where id = a.id;
    end if;
  end loop;
  perform private.evaluate_duplicate(p_table, p_id);

  select c.duplicate_window_minutes into v_window from public.companies c where c.id = v_company;
  if p_table = 'movements' then
    for v_id in
      select m.id from public.movements m
       where m.company_id = v_company and m.created_by = v_by and m.id <> p_id and m.deleted_at is null
         and m.created_at > v_created and m.created_at <= v_created + make_interval(mins => coalesce(v_window, 0))
       order by m.created_at, m.id
    loop
      perform private.evaluate_duplicate('movements', v_id);
    end loop;
  elsif p_table = 'expenses' then
    for v_id in
      select e.id from public.expenses e
       where e.company_id = v_company and e.created_by = v_by and e.id <> p_id and e.deleted_at is null
         and e.created_at > v_created and e.created_at <= v_created + make_interval(mins => coalesce(v_window, 0))
       order by e.created_at, e.id
    loop
      perform private.evaluate_duplicate('expenses', v_id);
    end loop;
  elsif p_table = 'work_acceptances' then
    for v_id in
      select w.id from public.work_acceptances w
       where w.company_id = v_company and w.created_by = v_by and w.id <> p_id and w.deleted_at is null
         and w.created_at > v_created and w.created_at <= v_created + make_interval(mins => coalesce(v_window, 0))
       order by w.created_at, w.id
    loop
      perform private.evaluate_duplicate('work_acceptances', v_id);
    end loop;
  else
    for v_id in
      select p.id from public.purchases p
       where p.company_id = v_company and p.created_by = v_by and p.id <> p_id and p.deleted_at is null
         and p.created_at > v_created and p.created_at <= v_created + make_interval(mins => coalesce(v_window, 0))
       order by p.created_at, p.id
    loop
      perform private.evaluate_duplicate('purchases', v_id);
    end loop;
  end if;
end;
$$;

-- Manba: 20261111000001_expenses.sql:1688
create or replace function private.tg_posted_change_alert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new     jsonb := to_jsonb(new);
  v_old     jsonb := to_jsonb(old);
  v_cols    text[];
  v_changed text[];
  v_before  jsonb := '{}'::jsonb;
  v_after   jsonb := '{}'::jsonb;
  v_me      uuid := private.my_profile_id();
  v_mode    text := coalesce(current_setting('terron.correct_mode', true), '');
  v_reason  text := nullif(coalesce(current_setting('terron.correct_reason', true), ''), '');
  v_type    text;
  v_sev     text;
  c         text;
begin
  if auth.uid() is null or old.deleted_at is not null or new.deleted_at is not null
     or private.transfer_rpc_active() or private.inventory_rpc_active()
     or coalesce(current_setting('terron.merge_rpc', true), '') = 'on' then
    return null;
  end if;

  v_cols := case tg_table_name
    when 'movements' then array['type', 'object_id', 'material_id', 'unit_id', 'qty_input', 'qty_base',
                                'occurred_at', 'purchase_id', 'photo_path',
                                'geo_lat', 'geo_lng', 'geo_accuracy_m', 'geo_status']
    when 'expenses' then array['category_id', 'object_id', 'amount', 'spent_at', 'payer_id', 'payment_source',
                               'supplier_id', 'receipt_photo_path', 'receipt_fiscal_sign', 'seller_tin',
                               'geo_lat', 'geo_lng', 'geo_accuracy_m', 'geo_status']
    when 'work_acceptances' then array['agreement_id', 'contractor_id', 'object_id', 'qty', 'rate', 'amount',
                                       'accepted_at', 'accepted_by', 'photo_path',
                                       'geo_lat', 'geo_lng', 'geo_accuracy_m', 'geo_status']
    when 'contractor_payments' then array['contractor_id', 'agreement_id', 'object_id', 'amount', 'paid_at',
                                          'payer_id', 'payment_source', 'receipt_photo_path']
    else array['object_id', 'material_id', 'unit_id', 'qty_input', 'qty_base', 'total_amount',
               'unit_price', 'price_per_base', 'purchased_at', 'buyer_id',
               'receipt_photo_path', 'receipt_fiscal_sign', 'supplier_id', 'seller_tin', 'request_id',
               'geo_lat', 'geo_lng', 'geo_accuracy_m', 'geo_status', 'payment_source']
  end;
  select array_agg(k order by k) into v_changed
    from unnest(v_cols) k
   where v_new -> k is distinct from v_old -> k;
  if v_changed is null then
    return null;
  end if;

  foreach c in array v_changed || case when tg_table_name in ('movements', 'purchases') then array['unit_input'] else '{}'::text[] end loop
    v_before := v_before || jsonb_build_object(c, v_old -> c);
    v_after  := v_after  || jsonb_build_object(c, v_new -> c);
  end loop;

  if v_mode = 'author' then
    v_type := 'yozuv_tuzatildi';
    v_sev  := 'belgi';
  else
    v_type := 'yozuv_ozgartirildi';
    v_sev  := 'ogohlantirish';
  end if;

  insert into public.alerts
    (company_id, type, severity, object_id, material_id, purchase_id, movement_id, details)
  values
    (new.company_id, v_type::public.alert_type, v_sev::public.alert_severity,
     (v_new ->> 'object_id')::uuid, (v_new ->> 'material_id')::uuid,
     case when tg_table_name = 'purchases' then new.id end,
     case when tg_table_name = 'movements' then new.id end,
     jsonb_build_object(
       'table',            tg_table_name,
       'record_id',        new.id,
       'changed',          to_jsonb(v_changed),
       'before',           v_before,
       'after',            v_after,
       'via',              case when v_mode <> '' then 'correct_entry' else 'direct' end,
       'reason',           v_reason,
       'actor_profile_id', v_me,
       'actor_name',       (select p.full_name from public.profiles p where p.id = v_me),
       'author_id',        v_new -> 'created_by',
       'author_name',      (select p.full_name from public.profiles p
                             where p.company_id = new.company_id and p.id = (v_new ->> 'created_by')::uuid),
       'material_name',    (select m.name from public.materials m
                             where m.company_id = new.company_id and m.id = (v_new ->> 'material_id')::uuid),
       'base_unit',        (select m.base_unit from public.materials m
                             where m.company_id = new.company_id and m.id = (v_new ->> 'material_id')::uuid),
       'movement_type',    case when tg_table_name = 'movements' then v_new -> 'type' end)
     || private.expense_alert_extra(tg_table_name, v_new)
     || private.contractor_alert_extra(tg_table_name, v_new));
  return null;
end;
$$;

-- Manba: 20261111000001_expenses.sql:1777
create or replace function private.tg_soft_delete_alert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row     jsonb := to_jsonb(new);
  v_details jsonb;
  v_me      uuid;
  v_occ     timestamptz;
  v_days    integer;
  v_sev     text;
begin
  if tg_table_name = 'movements' and private.transfer_rpc_active()
     and (v_row ->> 'transfer_id') is not null then
    return null;
  end if;

  if old.deleted_at is null and new.deleted_at is not null
     and coalesce(current_setting('terron.correct_mode', true), '') = 'cancel'
     and tg_table_name in ('movements', 'purchases', 'expenses', 'work_acceptances', 'contractor_payments') then
    v_me := private.my_profile_id();
    insert into public.alerts
      (company_id, type, severity, object_id, material_id, purchase_id, movement_id, details)
    values
      (new.company_id, 'yozuv_tuzatildi'::public.alert_type, 'belgi',
       (v_row ->> 'object_id')::uuid, (v_row ->> 'material_id')::uuid,
       case when tg_table_name = 'purchases' then new.id end,
       case when tg_table_name = 'movements' then new.id end,
       jsonb_build_object(
         'table',            tg_table_name,
         'record_id',        new.id,
         'changed',          jsonb_build_array('deleted_at'),
         'via',              'cancel_own_entry',
         'reason',           nullif(current_setting('terron.correct_reason', true), ''),
         'actor_profile_id', v_me,
         'actor_name',       (select p.full_name from public.profiles p where p.id = v_me),
         'author_id',        v_row -> 'created_by',
         'material_name',    (select m.name from public.materials m
                               where m.company_id = new.company_id and m.id = (v_row ->> 'material_id')::uuid),
         'base_unit',        (select m.base_unit from public.materials m
                               where m.company_id = new.company_id and m.id = (v_row ->> 'material_id')::uuid),
         'qty_base',         v_row -> 'qty_base',
         'amount',           case when tg_table_name in ('expenses', 'work_acceptances', 'contractor_payments')
                                  then v_row -> 'amount' else v_row -> 'total_amount' end,
         'movement_type',    case when tg_table_name = 'movements' then v_row -> 'type' end,
         'purchase_id',      case when tg_table_name = 'movements' then v_row -> 'purchase_id' end)
       || private.expense_alert_extra(tg_table_name, v_row)
       || private.contractor_alert_extra(tg_table_name, v_row));
    return null;
  end if;

  if old.deleted_at is null and new.deleted_at is not null then
    v_details := jsonb_build_object(
      'table',            tg_table_name,
      'record_id',        new.id,
      'actor_profile_id', private.my_profile_id(),
      'actor_name',       (select p.full_name from public.profiles p where p.id = private.my_profile_id()),
      'material_id',      v_row -> 'material_id',
      'material_name',    (select m.name from public.materials m where m.id = (v_row ->> 'material_id')::uuid),
      'object_id',        v_row -> 'object_id'
    );
    if tg_table_name = 'cash_advances' then
      v_details := v_details || jsonb_build_object(
        'amount', v_row -> 'amount', 'recipient_id', v_row -> 'recipient_id',
        'recipient_name', (select p.full_name from public.profiles p where p.id = (v_row ->> 'recipient_id')::uuid));
    elsif tg_table_name = 'purchases' then
      v_details := v_details || jsonb_build_object(
        'amount', v_row -> 'total_amount', 'qty_base', v_row -> 'qty_base', 'buyer_id', v_row -> 'buyer_id',
        'buyer_name', (select p.full_name from public.profiles p where p.id = (v_row ->> 'buyer_id')::uuid));
    elsif tg_table_name = 'expenses' then
      v_details := v_details || jsonb_build_object('amount', v_row -> 'amount')
                   || private.expense_alert_extra(tg_table_name, v_row);
    elsif tg_table_name in ('work_acceptances', 'contractor_payments') then
      v_details := v_details || private.contractor_alert_extra(tg_table_name, v_row);
    else
      v_details := v_details || jsonb_build_object(
        'qty_base', v_row -> 'qty_base', 'movement_type', v_row -> 'type', 'purchase_id', v_row -> 'purchase_id');
    end if;

    insert into public.alerts
      (company_id, type, severity, object_id, material_id, purchase_id, movement_id, details)
    values
      (new.company_id, 'yozuv_ochirildi', 'ogohlantirish',
       (v_row ->> 'object_id')::uuid, (v_row ->> 'material_id')::uuid,
       case when tg_table_name = 'purchases' then new.id end,
       case when tg_table_name = 'movements' then new.id end,
       v_details);
  elsif old.deleted_at is not null and new.deleted_at is null then
    v_me := private.my_profile_id();

    update public.alerts a
       set status  = 'yopildi',
           details = a.details || jsonb_build_object(
             'auto_closed', true, 'closed_reason', 'restored',
             'closed_by_actor', v_me)
     where a.company_id = new.company_id
       and (a.details ->> 'record_id') = new.id::text
       and a.type = 'yozuv_ochirildi'
       and a.status in ('yangi', 'korildi')
       and a.deleted_at is null;

    v_occ := (v_row ->> case tg_table_name
                          when 'movements' then 'occurred_at'
                          when 'purchases' then 'purchased_at'
                          when 'expenses'  then 'spent_at'
                          when 'work_acceptances'    then 'accepted_at'
                          when 'contractor_payments' then 'paid_at'
                          else 'issued_at'
                        end)::timestamptz;
    v_days := floor(extract(epoch from (now() - old.deleted_at)) / 86400)::integer;
    v_sev := case
               when v_days >= 7
                 or (v_occ at time zone 'Asia/Tashkent')::date
                    < date_trunc('month', now() at time zone 'Asia/Tashkent')::date
               then 'jiddiy'
               else 'ogohlantirish'
             end;

    v_details := jsonb_build_object(
      'table',             tg_table_name,
      'record_id',         new.id,
      'actor_profile_id',  v_me,
      'actor_name',        (select p.full_name from public.profiles p where p.id = v_me),
      'material_name',     (select m.name from public.materials m
                             where m.company_id = new.company_id and m.id = (v_row ->> 'material_id')::uuid),
      'amount',            case tg_table_name
                             when 'purchases'     then v_row -> 'total_amount'
                             when 'cash_advances' then v_row -> 'amount'
                             when 'expenses'      then v_row -> 'amount'
                             when 'work_acceptances'    then v_row -> 'amount'
                             when 'contractor_payments' then v_row -> 'amount'
                           end,
      'qty_base',          case when tg_table_name in ('purchases', 'movements') then v_row -> 'qty_base' end,
      'base_unit',         (select m.base_unit from public.materials m
                             where m.company_id = new.company_id and m.id = (v_row ->> 'material_id')::uuid),
      'buyer_name',        (select p.full_name from public.profiles p
                             where p.company_id = new.company_id and p.id = (v_row ->> 'buyer_id')::uuid),
      'recipient_name',    (select p.full_name from public.profiles p
                             where p.company_id = new.company_id and p.id = (v_row ->> 'recipient_id')::uuid),
      'movement_type',     case when tg_table_name = 'movements' then v_row -> 'type' end,
      'occurred_at',       v_occ,
      'deleted_at_before', old.deleted_at,
      'days_since',        v_days
    ) || private.expense_alert_extra(tg_table_name, v_row)
      || private.contractor_alert_extra(tg_table_name, v_row);

    insert into public.alerts
      (company_id, type, severity, object_id, material_id, purchase_id, movement_id, details)
    values
      (new.company_id, 'yozuv_tiklandi', v_sev::public.alert_severity,
       (v_row ->> 'object_id')::uuid, (v_row ->> 'material_id')::uuid,
       case when tg_table_name = 'purchases' then new.id end,
       case when tg_table_name = 'movements' then new.id end,
       v_details);
  end if;
  return null;
end;
$$;

-- Manba: 20261111000001_expenses.sql:1931
create or replace function public.correct_entry(
  p_table        text,
  p_id           uuid,
  p_qty_input    numeric default null,
  p_unit_id      uuid    default null,
  p_total_amount numeric default null,
  p_note         text    default null,
  p_reason       text    default null,
  p_material_id  uuid    default null,
  p_object_id    uuid    default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me      uuid := private.my_profile_id();
  v_admin   boolean := private.has_role('super_admin', 'admin');
  v_m       public.movements%rowtype;
  v_p       public.purchases%rowtype;
  v_e       public.expenses%rowtype;
  v_w       public.work_acceptances%rowtype;
  v_cp      public.contractor_payments%rowtype;
  v_company uuid;
  v_author  uuid;
  v_created timestamptz;
  v_object  uuid;
  v_mat     uuid;
  v_new_mat uuid;
  v_new_obj uuid;
  v_note    text := nullif(btrim(p_note), '');
  v_reason  text := nullif(btrim(p_reason), '');
  v_own     boolean;
  v_move    boolean;
begin
  if v_me is null then
    raise exception 'Tizimga kirilmagan' using errcode = '42501', hint = 'auth_required';
  end if;
  if p_table is null
     or p_table not in ('movements', 'purchases', 'expenses', 'work_acceptances', 'contractor_payments')
     or p_id is null
     or (p_qty_input is not null and (round(p_qty_input, 6) <= 0 or p_qty_input >= 1e14))
     or (p_total_amount is not null and (p_total_amount < 0 or p_total_amount >= 1e16))
     or (p_table = 'movements' and p_total_amount is not null)
     or (p_table = 'expenses' and (p_qty_input is not null or p_unit_id is not null or p_material_id is not null
                                   or (p_total_amount is not null and round(p_total_amount, 2) <= 0)))
     -- ish qabuli: faqat hajm (p_qty_input) va izoh; to'lov: faqat summa (p_total_amount > 0) va izoh
     or (p_table = 'work_acceptances' and (p_total_amount is not null or p_unit_id is not null
                                           or p_material_id is not null or p_object_id is not null))
     or (p_table = 'contractor_payments' and (p_qty_input is not null or p_unit_id is not null
                                              or p_material_id is not null or p_object_id is not null
                                              or (p_total_amount is not null and round(p_total_amount, 2) <= 0)))
     or (v_note is not null and char_length(v_note) > 500)
     or (v_reason is not null and char_length(v_reason) > 500) then
    raise exception 'Tuzatish ma''lumotlari noto''g''ri'
      using errcode = '22023', hint = 'correct_invalid';
  end if;

  if p_table = 'movements' then
    select m.* into v_m from public.movements m where m.id = p_id and m.deleted_at is null for update;
    if not found or not private.can_access_company(v_m.company_id) then
      raise exception 'Yozuv topilmadi' using errcode = 'P0002', hint = 'correct_not_found';
    end if;
    v_company := v_m.company_id; v_author := v_m.created_by; v_created := v_m.created_at;
    v_object := v_m.object_id; v_mat := v_m.material_id;
  elsif p_table = 'purchases' then
    select p.* into v_p from public.purchases p where p.id = p_id and p.deleted_at is null for update;
    if not found or not private.can_access_company(v_p.company_id) then
      raise exception 'Yozuv topilmadi' using errcode = 'P0002', hint = 'correct_not_found';
    end if;
    v_company := v_p.company_id; v_author := v_p.created_by; v_created := v_p.created_at;
    v_object := v_p.object_id; v_mat := v_p.material_id;
  elsif p_table = 'work_acceptances' then
    select w.* into v_w from public.work_acceptances w where w.id = p_id and w.deleted_at is null for update;
    if not found or not private.can_access_company(v_w.company_id) then
      raise exception 'Yozuv topilmadi' using errcode = 'P0002', hint = 'correct_not_found';
    end if;
    v_company := v_w.company_id; v_author := v_w.created_by; v_created := v_w.created_at;
    v_object := v_w.object_id; v_mat := null;
  elsif p_table = 'contractor_payments' then
    select cp.* into v_cp from public.contractor_payments cp where cp.id = p_id and cp.deleted_at is null for update;
    if not found or not private.can_access_company(v_cp.company_id) then
      raise exception 'Yozuv topilmadi' using errcode = 'P0002', hint = 'correct_not_found';
    end if;
    v_company := v_cp.company_id; v_author := v_cp.created_by; v_created := v_cp.created_at;
    v_object := v_cp.object_id; v_mat := null;
  else
    select e.* into v_e from public.expenses e where e.id = p_id and e.deleted_at is null for update;
    if not found or not private.can_access_company(v_e.company_id) then
      raise exception 'Yozuv topilmadi' using errcode = 'P0002', hint = 'correct_not_found';
    end if;
    v_company := v_e.company_id; v_author := v_e.created_by; v_created := v_e.created_at;
    v_object := v_e.object_id; v_mat := null;
  end if;

  v_own := v_author = v_me and v_created >= now() - interval '30 minutes';
  v_new_mat := coalesce(p_material_id, v_mat);
  v_new_obj := coalesce(p_object_id, v_object);
  v_move := v_new_mat is distinct from v_mat or v_new_obj is distinct from v_object;

  if not v_admin then
    if v_author is distinct from v_me then
      raise exception 'Faqat o''zingiz kiritgan yozuvni tuzatish mumkin'
        using errcode = '42501', hint = 'correct_forbidden';
    end if;
    if not v_own then
      raise exception 'Tuzatish muddati (30 daqiqa) o''tgan — administratorga murojaat qiling'
        using errcode = '55000', hint = 'correct_window_passed';
    end if;
    if (p_table = 'movements' and not (private.has_role('prorab', 'omborchi')
                                       and private.can_access_object(v_object)
                                       and private.can_access_object(v_new_obj)))
       or (p_table = 'purchases' and not (private.has_role('taminotchi')
                                         or (private.has_role('prorab', 'haydovchi')
                                             and private.can_access_object(v_object)
                                             and private.can_access_object(v_new_obj))))
       or (p_table = 'expenses' and not (private.has_role('taminotchi', 'buxgalter')
                                        or (private.has_role('prorab', 'haydovchi')
                                            and (v_object is null or private.can_access_object(v_object))
                                            and (v_new_obj is null or private.can_access_object(v_new_obj)))))
       or (p_table = 'work_acceptances' and not (private.has_role('prorab') and private.can_access_object(v_object)))
       or (p_table = 'contractor_payments' and not (private.has_role('buxgalter')
                                                   or (private.has_role('prorab') and private.can_access_object(v_object)))) then
      raise exception 'Bu yozuvni tuzatishga ruxsat yo''q'
        using errcode = '42501', hint = 'correct_forbidden';
    end if;
  elsif v_move and not v_own then
    -- material / obyektni almashtirish — faqat muallifning o'z tuzatishi
    if v_author is distinct from v_me then
      raise exception 'Material yoki obyektni faqat yozuv muallifi almashtira oladi'
        using errcode = '42501', hint = 'correct_forbidden';
    end if;
    raise exception 'Tuzatish muddati (30 daqiqa) o''tgan — administratorga murojaat qiling'
      using errcode = '55000', hint = 'correct_window_passed';
  end if;

  if p_table = 'movements' then
    if v_m.type not in ('kirim', 'chiqim') or v_m.transfer_id is not null or v_m.inventory_count_id is not null
       or (v_m.purchase_id is not null and v_move) then
      raise exception 'Bog''langan yozuvni tuzatib bo''lmaydi (xarid, o''tkazma yoki inventarizatsiya)'
        using errcode = '55000', hint = 'correct_linked';
    end if;
  elsif p_table = 'purchases' and exists (select 1 from public.movements m
                 where m.company_id = v_company and m.purchase_id = p_id
                   and m.type = 'kirim' and m.deleted_at is null) then
    raise exception 'Kirimga bog''langan xaridni tuzatib bo''lmaydi'
      using errcode = '55000', hint = 'correct_linked';
  end if;

  if v_move and p_table = 'expenses' then
    if not exists (select 1 from public.objects o
                    where o.company_id = v_company and o.id = v_new_obj and o.deleted_at is null) then
      raise exception 'Obyekt topilmadi'
        using errcode = '22023', hint = 'correct_invalid';
    end if;
  elsif v_move then
    if v_new_mat is distinct from v_mat and p_unit_id is null then
      raise exception 'Material almashtirilganda birlikni ham tanlang'
        using errcode = '22023', hint = 'correct_invalid';
    end if;
    if not exists (select 1 from public.materials mt
                    where mt.company_id = v_company and mt.id = v_new_mat
                      and mt.deleted_at is null and mt.is_active)
       or not exists (select 1 from public.objects o
                       where o.company_id = v_company and o.id = v_new_obj and o.deleted_at is null) then
      raise exception 'Material yoki obyekt topilmadi'
        using errcode = '22023', hint = 'correct_invalid';
    end if;
  end if;
  if p_unit_id is not null and not exists (
       select 1 from public.material_units mu
        where mu.company_id = v_company and mu.id = p_unit_id
          and mu.material_id = v_new_mat and mu.deleted_at is null) then
    raise exception 'Birlik shu materialga tegishli emas'
      using errcode = '22023', hint = 'correct_invalid';
  end if;

  perform set_config('terron.correct_mode', case when v_own then 'author' else 'admin' end, true);
  perform set_config('terron.correct_reason', coalesce(v_reason, ''), true);

  if p_table = 'movements' then
    update public.movements m
       set qty_input   = coalesce(p_qty_input, m.qty_input),
           unit_id     = coalesce(p_unit_id, m.unit_id),
           material_id = v_new_mat,
           object_id   = v_new_obj,
           note        = case when p_note is null then m.note else v_note end
     where m.id = p_id;
    if v_m.purchase_id is not null then
      perform private.evaluate_purchase_receipt(v_m.purchase_id);
      perform private.reevaluate_receipt_chain(v_company, v_object, v_mat, v_m.occurred_at - interval '72 hours');
    end if;
  elsif p_table = 'expenses' then
    update public.expenses e
       set amount    = coalesce(round(p_total_amount, 2), e.amount),
           object_id = v_new_obj,
           note      = case when p_note is null then e.note else v_note end
     where e.id = p_id;
  elsif p_table = 'work_acceptances' then
    -- summa — b_contractor_guard: round(qty * rate, 2), rate o'zgarmaydi
    update public.work_acceptances w
       set qty  = coalesce(round(p_qty_input, 6), w.qty),
           note = case when p_note is null then w.note else v_note end
     where w.id = p_id;
  elsif p_table = 'contractor_payments' then
    update public.contractor_payments cp
       set amount = coalesce(round(p_total_amount, 2), cp.amount),
           note   = case when p_note is null then cp.note else v_note end
     where cp.id = p_id;
  else
    update public.purchases p
       set qty_input    = coalesce(p_qty_input, p.qty_input),
           unit_id      = coalesce(p_unit_id, p.unit_id),
           material_id  = v_new_mat,
           object_id    = v_new_obj,
           total_amount = coalesce(p_total_amount, p.total_amount),
           note         = case when p_note is null then p.note else v_note end
     where p.id = p_id;
  end if;

  perform private.reevaluate_duplicate(p_table, p_id);

  perform set_config('terron.correct_mode', '', true);
  perform set_config('terron.correct_reason', '', true);
end;
$$;

-- Manba: 20261111000001_expenses.sql:2123
create or replace function public.cancel_own_entry(p_table text, p_id uuid, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me      uuid := private.my_profile_id();
  v_m       public.movements%rowtype;
  v_p       public.purchases%rowtype;
  v_e       public.expenses%rowtype;
  v_w       public.work_acceptances%rowtype;
  v_cp      public.contractor_payments%rowtype;
  v_company uuid;
  v_author  uuid;
  v_created timestamptz;
  v_object  uuid;
  v_reason  text := nullif(btrim(p_reason), '');
begin
  if v_me is null then
    raise exception 'Tizimga kirilmagan' using errcode = '42501', hint = 'auth_required';
  end if;
  if p_table is null
     or p_table not in ('movements', 'purchases', 'expenses', 'work_acceptances', 'contractor_payments')
     or p_id is null
     or v_reason is null or char_length(v_reason) > 500 then
    raise exception 'Bekor qilish ma''lumotlari noto''g''ri (sabab majburiy)'
      using errcode = '22023', hint = 'correct_invalid';
  end if;

  if p_table = 'movements' then
    select m.* into v_m from public.movements m where m.id = p_id and m.deleted_at is null for update;
    if not found or not private.can_access_company(v_m.company_id) then
      raise exception 'Yozuv topilmadi' using errcode = 'P0002', hint = 'correct_not_found';
    end if;
    v_company := v_m.company_id; v_author := v_m.created_by; v_created := v_m.created_at; v_object := v_m.object_id;
  elsif p_table = 'purchases' then
    select p.* into v_p from public.purchases p where p.id = p_id and p.deleted_at is null for update;
    if not found or not private.can_access_company(v_p.company_id) then
      raise exception 'Yozuv topilmadi' using errcode = 'P0002', hint = 'correct_not_found';
    end if;
    v_company := v_p.company_id; v_author := v_p.created_by; v_created := v_p.created_at; v_object := v_p.object_id;
  elsif p_table = 'work_acceptances' then
    select w.* into v_w from public.work_acceptances w where w.id = p_id and w.deleted_at is null for update;
    if not found or not private.can_access_company(v_w.company_id) then
      raise exception 'Yozuv topilmadi' using errcode = 'P0002', hint = 'correct_not_found';
    end if;
    v_company := v_w.company_id; v_author := v_w.created_by; v_created := v_w.created_at; v_object := v_w.object_id;
  elsif p_table = 'contractor_payments' then
    select cp.* into v_cp from public.contractor_payments cp where cp.id = p_id and cp.deleted_at is null for update;
    if not found or not private.can_access_company(v_cp.company_id) then
      raise exception 'Yozuv topilmadi' using errcode = 'P0002', hint = 'correct_not_found';
    end if;
    v_company := v_cp.company_id; v_author := v_cp.created_by; v_created := v_cp.created_at; v_object := v_cp.object_id;
  else
    select e.* into v_e from public.expenses e where e.id = p_id and e.deleted_at is null for update;
    if not found or not private.can_access_company(v_e.company_id) then
      raise exception 'Yozuv topilmadi' using errcode = 'P0002', hint = 'correct_not_found';
    end if;
    v_company := v_e.company_id; v_author := v_e.created_by; v_created := v_e.created_at; v_object := v_e.object_id;
  end if;

  if v_author is distinct from v_me then
    raise exception 'Faqat o''zingiz kiritgan yozuvni bekor qilish mumkin'
      using errcode = '42501', hint = 'correct_forbidden';
  end if;
  if v_created < now() - interval '30 minutes' then
    raise exception 'Bekor qilish muddati (30 daqiqa) o''tgan — administratorga murojaat qiling'
      using errcode = '55000', hint = 'correct_window_passed';
  end if;
  if not private.has_role('super_admin', 'admin')
     and ((p_table = 'movements' and not (private.has_role('prorab', 'omborchi') and private.can_access_object(v_object)))
          or (p_table = 'purchases' and not (private.has_role('taminotchi')
                                            or (private.has_role('prorab', 'haydovchi') and private.can_access_object(v_object))))
          or (p_table = 'expenses' and not (private.has_role('taminotchi', 'buxgalter')
                                           or (private.has_role('prorab', 'haydovchi')
                                               and (v_object is null or private.can_access_object(v_object)))))
          or (p_table = 'work_acceptances' and not (private.has_role('prorab') and private.can_access_object(v_object)))
          or (p_table = 'contractor_payments' and not (private.has_role('buxgalter')
                                                      or (private.has_role('prorab') and v_object is not null
                                                          and private.can_access_object(v_object))))) then
    raise exception 'Bu yozuvni bekor qilishga ruxsat yo''q'
      using errcode = '42501', hint = 'correct_forbidden';
  end if;

  if p_table = 'movements' then
    if v_m.type not in ('kirim', 'chiqim') or v_m.transfer_id is not null or v_m.inventory_count_id is not null then
      raise exception 'Bog''langan yozuvni bekor qilib bo''lmaydi (o''tkazma yoki inventarizatsiya)'
        using errcode = '55000', hint = 'correct_linked';
    end if;
  elsif p_table = 'purchases' and exists (select 1 from public.movements m
                 where m.company_id = v_company and m.purchase_id = p_id
                   and m.type = 'kirim' and m.deleted_at is null) then
    raise exception 'Kirimga bog''langan xaridni bekor qilib bo''lmaydi'
      using errcode = '55000', hint = 'correct_linked';
  end if;

  perform set_config('terron.correct_mode', 'cancel', true);
  perform set_config('terron.correct_reason', v_reason, true);
  if p_table = 'movements' then
    update public.movements set deleted_at = now() where id = p_id;
  elsif p_table = 'purchases' then
    update public.purchases set deleted_at = now() where id = p_id;
  elsif p_table = 'work_acceptances' then
    update public.work_acceptances set deleted_at = now() where id = p_id;
  elsif p_table = 'contractor_payments' then
    update public.contractor_payments set deleted_at = now() where id = p_id;
  else
    update public.expenses set deleted_at = now() where id = p_id;
  end if;
  perform set_config('terron.correct_mode', '', true);
  perform set_config('terron.correct_reason', '', true);
end;
$$;

-- Manba: 20261111000001_expenses.sql:2218
create or replace function private.history_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'profiles', 'objects', 'object_members',
    'materials', 'material_units', 'material_aliases', 'suppliers',
    'cash_advances', 'purchases', 'movements', 'material_requests',
    'inventory_counts', 'inventory_count_items',
    'estimates', 'estimate_items', 'estimate_import_templates',
    'expense_categories', 'expenses',
    'contractors', 'contractor_agreements', 'work_acceptances', 'contractor_payments'
  ]::text[]
$$;

-- Manba: 20261111000001_expenses.sql:2234
create or replace function private.audit_record_label(
  p_table     text,
  p_record_id uuid,
  p_new_data  jsonb,
  p_old_data  jsonb
)
returns text
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  d      jsonb := coalesce(p_new_data, p_old_data);
  v_co   uuid;
  v_mat  text;
  v_obj  text;
  v_unit text;
begin
  if p_table = 'auth' then
    return (select p.full_name from public.profile_directory p where p.id = p_record_id);
  end if;
  if d is null or jsonb_typeof(d) <> 'object' then
    return null;
  end if;

  v_co := case when p_table = 'companies' then (d ->> 'id')::uuid else (d ->> 'company_id')::uuid end;
  if v_co is null or not private.can_access_company(v_co) then
    return null;
  end if;

  if d ->> 'material_id' is not null then
    select m.name, m.base_unit into v_mat, v_unit
      from public.materials m
     where m.company_id = v_co and m.id = (d ->> 'material_id')::uuid;
  end if;
  if d ->> 'object_id' is not null then
    select o.name into v_obj
      from public.objects o
     where o.company_id = v_co and o.id = (d ->> 'object_id')::uuid;
  end if;

  return case p_table
    when 'companies'                 then d ->> 'name'
    when 'objects'                   then d ->> 'name'
    when 'suppliers'                 then d ->> 'name'
    when 'materials'                 then d ->> 'name'
    when 'estimate_import_templates' then d ->> 'name'
    when 'estimate_items'            then d ->> 'name'
    when 'profiles'                  then d ->> 'full_name'
    when 'material_units' then
      concat_ws(' · ', v_mat,
                (d ->> 'unit') || coalesce(' (' || (d ->> 'variant') || ')', ''))
    when 'material_aliases' then
      concat_ws(' → ', d ->> 'alias', v_mat)
    when 'object_members' then
      concat_ws(' · ',
                (select p.full_name from public.profile_directory p
                  where p.company_id = v_co and p.id = (d ->> 'profile_id')::uuid),
                v_obj)
    when 'movements' then
      concat_ws(' · ', v_mat,
                private.history_num((d ->> 'qty_input')::numeric) || ' ' || (d ->> 'unit_input') || ' '
                || case d ->> 'type'
                     when 'kirim'            then 'kirim'
                     when 'chiqim'           then 'chiqim'
                     when 'transfer_out'     then 'o''tkazma (chiqdi)'
                     when 'transfer_in'      then 'o''tkazma (keldi)'
                     when 'inventory_adjust' then 'inventarizatsiya tuzatishi'
                     else d ->> 'type'
                   end)
    when 'purchases' then
      concat_ws(' · ', v_mat,
                private.history_money((d ->> 'total_amount')::numeric) || ' so''m',
                (select s.name from public.suppliers s
                  where s.company_id = v_co and s.id = (d ->> 'supplier_id')::uuid))
    when 'cash_advances' then
      concat_ws(' · ',
                (select p.full_name from public.profile_directory p
                  where p.company_id = v_co and p.id = (d ->> 'recipient_id')::uuid),
                private.history_money((d ->> 'amount')::numeric) || ' so''m')
    when 'transfers' then
      concat_ws(' · ', v_mat,
                private.history_num((d ->> 'qty_input')::numeric) || ' ' || (d ->> 'unit_input'),
                nullif(concat_ws(' → ',
                  (select o.name from public.objects o
                    where o.company_id = v_co and o.id = (d ->> 'from_object_id')::uuid),
                  (select o.name from public.objects o
                    where o.company_id = v_co and o.id = (d ->> 'to_object_id')::uuid)), ''))
    when 'material_requests' then
      concat_ws(' · ', v_mat,
                private.history_num((d ->> 'qty_input')::numeric) || ' ' || (d ->> 'unit_input'),
                v_obj)
    when 'inventory_counts' then
      concat_ws(' · ', 'Inventarizatsiya', v_obj)
    when 'inventory_count_items' then
      concat_ws(' · ', v_mat,
                private.history_num((d ->> 'qty_counted')::numeric) || coalesce(' ' || v_unit, ''))
    when 'estimates' then
      concat_ws(' · ', v_obj, d ->> 'title', 'v' || (d ->> 'version'))
    when 'expense_categories' then d ->> 'name'
    when 'expenses' then
      concat_ws(' · ',
                (select c.name from public.expense_categories c
                  where c.company_id = v_co and c.id = (d ->> 'category_id')::uuid),
                private.history_money((d ->> 'amount')::numeric) || ' so''m',
                coalesce(v_obj, case when d ->> 'object_id' is null then 'Umumiy' end))
    when 'contractors' then d ->> 'name'
    when 'contractor_agreements' then
      concat_ws(' · ',
                (select c.name from public.contractors c
                  where c.company_id = v_co and c.id = (d ->> 'contractor_id')::uuid),
                d ->> 'work_name',
                v_obj)
    when 'work_acceptances' then
      concat_ws(' · ',
                (select c.name from public.contractors c
                  where c.company_id = v_co and c.id = (d ->> 'contractor_id')::uuid),
                private.history_num((d ->> 'qty')::numeric)
                  || coalesce(' ' || (select a.unit from public.contractor_agreements a
                                       where a.company_id = v_co and a.id = (d ->> 'agreement_id')::uuid), ''),
                private.history_money((d ->> 'amount')::numeric) || ' so''m')
    when 'contractor_payments' then
      concat_ws(' · ',
                (select c.name from public.contractors c
                  where c.company_id = v_co and c.id = (d ->> 'contractor_id')::uuid),
                private.history_money((d ->> 'amount')::numeric) || ' so''m',
                coalesce(v_obj, case when d ->> 'object_id' is null then 'Umumiy' end))
    when 'alerts' then
      concat_ws(' · ', d ->> 'type', v_obj, v_mat)
    else null
  end;
end;
$$;

-- Manba: 20261113000001_audit3_review_fixes.sql:569
create or replace function public.deleted_records(
  p_from   date,
  p_to     date,
  p_table  text default null,
  p_limit  int  default 100,
  p_offset int  default 0,
  p_company_id uuid default null
)
returns table (
  table_name      text,
  record_id       uuid,
  record_label    text,
  deleted_at      timestamptz,
  deleted_by_name text
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_start timestamptz;
  v_end   timestamptz;
begin
  select r.o_start, r.o_end into v_start, v_end from private.report_period(p_from, p_to) r;
  if p_limit is null or p_limit < 1 or p_limit > 200 or p_offset is null or p_offset < 0 then
    raise exception 'Sahifa hajmi 1 dan 200 gacha, siljish 0 yoki undan katta bo''lishi kerak'
      using errcode = '22023', hint = 'history_limit_invalid';
  end if;
  if p_table is not null and not (p_table = any (private.history_tables())) then
    raise exception 'Bu turdagi yozuvlar ro''yxati yo''q'
      using errcode = '22023', hint = 'restore_table_invalid';
  end if;
  if not private.has_role('super_admin', 'admin', 'direktor') then
    return;
  end if;

  return query
  with d (table_name, company_id, record_id, deleted_at, data) as (
              select 'profiles'::text, t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.profiles t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'profiles')
    union all select 'objects', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.objects t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'objects')
    union all select 'object_members', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.object_members t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'object_members')
    union all select 'materials', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.materials t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'materials')
    union all select 'material_units', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.material_units t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'material_units')
    union all select 'material_aliases', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.material_aliases t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'material_aliases')
    union all select 'suppliers', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.suppliers t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'suppliers')
    union all select 'cash_advances', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.cash_advances t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'cash_advances')
    union all select 'purchases', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.purchases t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'purchases')
    union all select 'movements', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.movements t
               where t.deleted_at >= v_start and t.deleted_at < v_end and t.transfer_id is null
                 and (p_table is null or p_table = 'movements')
    union all select 'material_requests', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.material_requests t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'material_requests')
    union all select 'inventory_counts', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.inventory_counts t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'inventory_counts')
    union all select 'inventory_count_items', t.company_id, t.id, t.deleted_at,
                     jsonb_build_object('id', t.id, 'company_id', t.company_id, 'material_id', t.material_id,
                                        'qty_counted', t.qty_counted, 'inventory_count_id', t.inventory_count_id)
                from public.inventory_count_items t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'inventory_count_items')
    union all select 'estimates', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.estimates t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'estimates')
    union all select 'estimate_items', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.estimate_items t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'estimate_items')
    union all select 'estimate_import_templates', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.estimate_import_templates t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'estimate_import_templates')
    union all select 'expense_categories', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.expense_categories t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'expense_categories')
    union all select 'expenses', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.expenses t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'expenses')
    union all select 'contractors', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.contractors t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'contractors')
    union all select 'contractor_agreements', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.contractor_agreements t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'contractor_agreements')
    union all select 'work_acceptances', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.work_acceptances t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'work_acceptances')
    union all select 'contractor_payments', t.company_id, t.id, t.deleted_at, to_jsonb(t) from public.contractor_payments t
               where t.deleted_at >= v_start and t.deleted_at < v_end and (p_table is null or p_table = 'contractor_payments')
  )
  select d.table_name, d.record_id,
         private.audit_record_label(d.table_name, d.record_id, d.data, null),
         d.deleted_at,
         pr.full_name
    from d
    left join lateral (
      select a.actor_profile_id
        from public.audit_log a
       where a.company_id = d.company_id
         and a.table_name = d.table_name
         and a.record_id = d.record_id
         and a.action = 'SOFT_DELETE'
       order by a.id desc
       limit 1
    ) la on true
    left join public.profile_directory pr on pr.id = la.actor_profile_id
   where (p_company_id is null or d.company_id = p_company_id)
   order by d.deleted_at desc, d.table_name, d.record_id
   limit p_limit offset p_offset;
end;
$$;

alter table private.photo_hash_queue drop constraint photo_hash_queue_table_name_check;
alter table private.photo_hash_queue
  add constraint photo_hash_queue_table_name_check
  check (table_name in ('movements', 'purchases', 'expenses', 'work_acceptances', 'contractor_payments'));

-- Manba: 20261111000001_expenses.sql:2456
create or replace function public.svc_set_photo_hash(
  p_table         text,
  p_id            uuid,
  p_sha256        text,
  p_expected_path text default null
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sha  text := nullif(lower(btrim(p_sha256)), '');
  v_path text;
  v_ok   boolean;
begin
  if p_table is null
     or p_table not in ('movements', 'purchases', 'expenses', 'work_acceptances', 'contractor_payments')
     or p_id is null then
    raise exception 'Jadval yoki yozuv noto''g''ri' using errcode = '22023', hint = 'photo_hash_invalid';
  end if;
  if v_sha is not null and v_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'Rasm xeshi noto''g''ri formatda (SHA-256, 64 ta hex belgi)'
      using errcode = '23514', hint = 'photo_sha256_invalid';
  end if;

  if p_table = 'movements' then
    update public.movements m
       set photo_sha256 = v_sha
     where m.id = p_id and m.deleted_at is null and m.photo_path is not null
       and (p_expected_path is null or m.photo_path = p_expected_path)
       and m.photo_sha256 is distinct from v_sha;
    select m.photo_path, (m.photo_sha256 is not distinct from v_sha) into v_path, v_ok
      from public.movements m
     where m.id = p_id and m.deleted_at is null and m.photo_path is not null
       and (p_expected_path is null or m.photo_path = p_expected_path);
  elsif p_table = 'expenses' then
    update public.expenses e
       set receipt_photo_sha256 = v_sha
     where e.id = p_id and e.deleted_at is null and e.receipt_photo_path is not null
       and (p_expected_path is null or e.receipt_photo_path = p_expected_path)
       and e.receipt_photo_sha256 is distinct from v_sha;
    select e.receipt_photo_path, (e.receipt_photo_sha256 is not distinct from v_sha) into v_path, v_ok
      from public.expenses e
     where e.id = p_id and e.deleted_at is null and e.receipt_photo_path is not null
       and (p_expected_path is null or e.receipt_photo_path = p_expected_path);
  elsif p_table = 'work_acceptances' then
    update public.work_acceptances w
       set photo_sha256 = v_sha
     where w.id = p_id and w.deleted_at is null and w.photo_path is not null
       and (p_expected_path is null or w.photo_path = p_expected_path)
       and w.photo_sha256 is distinct from v_sha;
    select w.photo_path, (w.photo_sha256 is not distinct from v_sha) into v_path, v_ok
      from public.work_acceptances w
     where w.id = p_id and w.deleted_at is null and w.photo_path is not null
       and (p_expected_path is null or w.photo_path = p_expected_path);
  elsif p_table = 'contractor_payments' then
    update public.contractor_payments cp
       set receipt_photo_sha256 = v_sha
     where cp.id = p_id and cp.deleted_at is null and cp.receipt_photo_path is not null
       and (p_expected_path is null or cp.receipt_photo_path = p_expected_path)
       and cp.receipt_photo_sha256 is distinct from v_sha;
    select cp.receipt_photo_path, (cp.receipt_photo_sha256 is not distinct from v_sha) into v_path, v_ok
      from public.contractor_payments cp
     where cp.id = p_id and cp.deleted_at is null and cp.receipt_photo_path is not null
       and (p_expected_path is null or cp.receipt_photo_path = p_expected_path);
  else
    update public.purchases p
       set receipt_photo_sha256 = v_sha
     where p.id = p_id and p.deleted_at is null and p.receipt_photo_path is not null
       and (p_expected_path is null or p.receipt_photo_path = p_expected_path)
       and p.receipt_photo_sha256 is distinct from v_sha;
    select p.receipt_photo_path, (p.receipt_photo_sha256 is not distinct from v_sha) into v_path, v_ok
      from public.purchases p
     where p.id = p_id and p.deleted_at is null and p.receipt_photo_path is not null
       and (p_expected_path is null or p.receipt_photo_path = p_expected_path);
  end if;
  v_ok := coalesce(v_ok, false);

  if v_ok and v_sha is not null then
    update private.photo_hash_queue q
       set status = 'done', done_at = now(), updated_at = now()
     where q.table_name = p_table and q.record_id = p_id and q.photo_path = v_path
       and q.status in ('pending', 'sending');
  end if;
  return v_ok;
end;
$$;

-- Manba: 20261111000001_expenses.sql:2524
create or replace function public.svc_claim_photo_hash_jobs(p_limit integer default 20)
returns table (
  job_id     uuid,
  company_id uuid,
  table_name text,
  record_id  uuid,
  photo_path text,
  attempts   integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  update private.photo_hash_queue q
     set status     = case when x.cur_path = q.photo_path and x.has_hash then 'done' else 'stale' end,
         done_at    = now(),
         updated_at = now()
    from (
      select q2.id as qid,
             coalesce(m.photo_path, p.receipt_photo_path, e.receipt_photo_path,
                      w.photo_path, cp.receipt_photo_path) as cur_path,
             coalesce(m.photo_sha256, p.receipt_photo_sha256, e.receipt_photo_sha256,
                      w.photo_sha256, cp.receipt_photo_sha256) is not null as has_hash,
             coalesce(m.deleted_at, p.deleted_at, e.deleted_at, w.deleted_at, cp.deleted_at) as del,
             (m.id is null and p.id is null and e.id is null and w.id is null and cp.id is null) as missing
        from private.photo_hash_queue q2
        left join public.movements m on q2.table_name = 'movements' and m.id = q2.record_id
        left join public.purchases p on q2.table_name = 'purchases' and p.id = q2.record_id
        left join public.expenses e on q2.table_name = 'expenses' and e.id = q2.record_id
        left join public.work_acceptances w on q2.table_name = 'work_acceptances' and w.id = q2.record_id
        left join public.contractor_payments cp on q2.table_name = 'contractor_payments' and cp.id = q2.record_id
       where q2.status in ('pending', 'sending')
    ) x
   where q.id = x.qid
     and (x.missing or x.del is not null or x.cur_path is distinct from q.photo_path or x.has_hash);

  update private.photo_hash_queue q
     set status = 'failed', last_error = coalesce(q.last_error, 'stuck_in_sending'), updated_at = now()
   where q.status = 'sending'
     and q.updated_at < now() - interval '10 minutes'
     and q.attempts >= 6;

  return query
  with c as (
    select q.id as cid
      from private.photo_hash_queue q
     where (q.status = 'pending' and q.next_attempt_at <= now())
        or (q.status = 'sending' and q.updated_at < now() - interval '10 minutes')
     order by q.next_attempt_at, q.created_at, q.id
     limit least(greatest(coalesce(p_limit, 20), 1), 100)
       for update skip locked
  )
  update private.photo_hash_queue q
     set status = 'sending', attempts = q.attempts + 1, updated_at = now()
    from c
   where q.id = c.cid
  returning q.id, q.company_id, q.table_name, q.record_id, q.photo_path, q.attempts;
end;
$$;

-- Ustalar yozuviga (ish qabuli rasmi / to'lov tilxati) biriktirilgan rasm — o'chirilganlari ham.
-- Yo'l formati barcha jadvallarda bir xil (<firma>/<yyyy>/<mm>/<uuid>.<ext>), shuning uchun
-- jadval yo'ldan emas, biriktirilgan yozuvdan aniqlanadi (photo_path indekslari bor). RLS'siz
-- (security definer): firma bo'yicha ko'ruvchi (taminotchi) uchun ham to'g'ri javob beradi.
create function private.is_contractor_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.work_acceptances w where w.photo_path = p_name)
      or exists (select 1 from public.contractor_payments cp where cp.receipt_photo_path = p_name)
$$;
revoke execute on function private.is_contractor_photo(text) from public, anon;
grant execute on function private.is_contractor_photo(text) to authenticated, service_role;

-- Manba: 20261112000001_audit3_fixes.sql:159. Ustalar (L4): firma bo'yicha ko'ruvchi
-- (is_company_wide — taminotchi ham) ustalar rasmini faqat ustalar bo'limini ko'ra olsa
-- (is_contractor_viewer) ko'radi; prorab — RLS orqali (biriktirilgan obyekt / o'z yozuvi);
-- yuklagan odam — har doim. Boshqa jadvallar rasmi — o'zgarishsiz.
drop policy photos_select on storage.objects;
create policy photos_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'photos'
    and (
      (select private.is_super_admin())
      or (
        (storage.foldername(objects.name))[1] = (select private.my_company_id())::text
        and case
              -- Skrinshot: faqat yuklagan odam va firma admini
              when (storage.foldername(objects.name))[2] = 'bug' then
                (select private.has_role('admin'))
                or objects.owner_id = (select auth.uid())::text
              else
                objects.owner_id = (select auth.uid())::text
                or (
                  not (select private.is_blind_counter())
                  and (
                    ((select private.is_company_wide())
                     and ((select private.is_contractor_viewer())
                          or not private.is_contractor_photo(objects.name)))
                    or exists (select 1 from public.movements m where m.photo_path = objects.name)
                    or exists (select 1 from public.purchases p where p.receipt_photo_path = objects.name)
                    or exists (select 1 from public.expenses e where e.receipt_photo_path = objects.name)
                    or exists (select 1 from public.work_acceptances w where w.photo_path = objects.name)
                    or exists (select 1 from public.contractor_payments cp
                                where cp.receipt_photo_path = objects.name)
                  )
                )
            end
      )
    )
  );

-- Manba: 20261112000001_audit3_fixes.sql:711
create or replace view public.cash_balances
with (security_invoker = true)
as
with ledger as (
  select ca.company_id,
         ca.recipient_id                                                           as profile_id,
         (case when ca.kind = 'berildi' then ca.amount else 0 end)::numeric(18,2)    as issued,
         0::numeric(18,2)                                                          as spent,
         (case when ca.kind = 'qaytarildi' then ca.amount else 0 end)::numeric(18,2) as returned,
         case when ca.kind = 'berildi' then ca.issued_at end                       as issued_ts,
         null::timestamptz                                                         as spent_ts
    from public.cash_advances ca
   where ca.deleted_at is null
  union all
  select p.company_id,
         p.buyer_id,
         0::numeric(18,2),
         p.total_amount,
         0::numeric(18,2),
         null::timestamptz,
         p.purchased_at
    from public.purchases p
   where p.deleted_at is null
     and p.payment_source = 'podotchet'
  union all
  select e.company_id,
         e.payer_id,
         0::numeric(18,2),
         e.amount,
         0::numeric(18,2),
         null::timestamptz,
         e.spent_at
    from public.expenses e
   where e.deleted_at is null
     and e.payment_source = 'podotchet'
  union all
  select cp.company_id,
         cp.payer_id,
         0::numeric(18,2),
         cp.amount,
         0::numeric(18,2),
         null::timestamptz,
         cp.paid_at
    from public.contractor_payments cp
   where cp.deleted_at is null
     and cp.payment_source = 'podotchet'
)
select l.company_id,
       l.profile_id,
       sum(l.issued)::numeric(18,2)                                   as issued_total,
       sum(l.spent)::numeric(18,2)                                    as spent_total,
       (sum(l.issued) - sum(l.returned) - sum(l.spent))::numeric(18,2) as balance,
       max(l.issued_ts)                                               as last_issued_at,
       max(l.spent_ts)                                                as last_spent_at,
       sum(l.returned)::numeric(18,2)                                 as returned_total
  from ledger l
 where not (current_user = 'authenticated' and (select private.is_blind_counter()))
   and (l.profile_id = (select private.my_profile_id())
        or (select private.has_role('super_admin', 'admin', 'direktor', 'buxgalter'))
        or current_user in ('service_role', 'postgres'))
 group by l.company_id, l.profile_id;

-- Manba: 20261111000001_expenses.sql:2682
create or replace function private.cash_position(
  p_company_id uuid,
  p_profile_id uuid,
  out issued_total   numeric,
  out returned_total numeric,
  out spent_total    numeric,
  out balance        numeric,
  out oldest_open_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  select coalesce(sum(ca.amount) filter (where ca.kind = 'berildi'), 0)::numeric(18,2),
         coalesce(sum(ca.amount) filter (where ca.kind = 'qaytarildi'), 0)::numeric(18,2)
    into issued_total, returned_total
    from public.cash_advances ca
   where ca.company_id = p_company_id
     and ca.recipient_id = p_profile_id
     and ca.deleted_at is null;

  select (coalesce((select sum(p.total_amount)
                      from public.purchases p
                     where p.company_id = p_company_id
                       and p.buyer_id = p_profile_id
                       and p.deleted_at is null
                       and p.payment_source = 'podotchet'), 0)
          + coalesce((select sum(e.amount)
                        from public.expenses e
                       where e.company_id = p_company_id
                         and e.payer_id = p_profile_id
                         and e.deleted_at is null
                         and e.payment_source = 'podotchet'), 0)
          + coalesce((select sum(cp.amount)
                        from public.contractor_payments cp
                       where cp.company_id = p_company_id
                         and cp.payer_id = p_profile_id
                         and cp.deleted_at is null
                         and cp.payment_source = 'podotchet'), 0))::numeric(18,2)
    into spent_total;

  balance := (issued_total - returned_total - spent_total)::numeric(18,2);

  if balance > 0 then
    select min(x.issued_at) into oldest_open_at
      from (
        select ca.issued_at,
               sum(ca.amount) over (order by ca.issued_at, ca.id) as cum
          from public.cash_advances ca
         where ca.company_id = p_company_id
           and ca.recipient_id = p_profile_id
           and ca.kind = 'berildi'
           and ca.deleted_at is null
      ) x
     where x.cum > spent_total + returned_total;
  end if;
end;
$$;

-- Manba: 20261111000001_expenses.sql:2737
create or replace function private.evaluate_cash_advances(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r        record;
  v_pos    record;
  v_alert  public.alerts%rowtype;
  v_det    jsonb;
  v_days   integer;
  v_n      integer := 0;
begin
  for r in
    select distinct x.company_id, x.profile_id, c.cash_max_days, pr.full_name
      from (
        select ca.company_id, ca.recipient_id as profile_id from public.cash_advances ca where ca.deleted_at is null
        union
        select p.company_id, p.buyer_id from public.purchases p where p.deleted_at is null
        union
        select e.company_id, e.payer_id from public.expenses e
         where e.deleted_at is null and e.payment_source = 'podotchet'
        union
        select cp.company_id, cp.payer_id from public.contractor_payments cp
         where cp.deleted_at is null and cp.payment_source = 'podotchet'
        union
        select a.company_id, (a.details ->> 'profile_id')::uuid
          from public.alerts a
         where a.details ? 'profile_id'
           and a.type::text in ('podotchet_muddati', 'podotchet_manfiy')
           and a.status in ('yangi', 'korildi')
           and a.deleted_at is null
      ) x
      join public.companies c on c.id = x.company_id and c.is_active and c.deleted_at is null
      join public.profiles pr on pr.company_id = x.company_id and pr.id = x.profile_id
     order by x.company_id, x.profile_id
  loop
    perform private.alert_lock('podotchet:' || r.profile_id::text);
    select * into v_pos from private.cash_position(r.company_id, r.profile_id);

    -- podotchet_muddati
    select a.* into v_alert
      from public.alerts a
     where a.company_id = r.company_id
       and a.type = 'podotchet_muddati'
       and a.details ? 'profile_id'
       and (a.details ->> 'profile_id') = r.profile_id::text
       and a.status in ('yangi', 'korildi')
       and a.deleted_at is null
     limit 1;
    -- FIFO yoshi — Toshkent sanalari farqi; muddati o'tgan: yosh > cash_max_days (teng — yo'q)
    v_days := (p_now at time zone 'Asia/Tashkent')::date
              - (v_pos.oldest_open_at at time zone 'Asia/Tashkent')::date;
    if v_pos.balance > 0 and v_pos.oldest_open_at is not null and v_days > r.cash_max_days then
      v_det := jsonb_build_object(
        'profile_id',     r.profile_id,
        'profile_name',   r.full_name,
        'balance',        v_pos.balance,
        'oldest_open_at', v_pos.oldest_open_at,
        'days_open',      v_days,
        'max_days',       r.cash_max_days);
      if v_alert.id is null then
        insert into public.alerts (company_id, type, severity, details)
        values (r.company_id, 'podotchet_muddati', 'ogohlantirish', v_det);
        v_n := v_n + 1;
      elsif (v_alert.details ->> 'balance')::numeric is distinct from v_pos.balance
         or (v_alert.details ->> 'oldest_open_at')::timestamptz is distinct from v_pos.oldest_open_at
         or (v_alert.details ->> 'max_days')::integer is distinct from r.cash_max_days then
        update public.alerts set details = details || v_det where id = v_alert.id;
      end if;
    elsif v_alert.id is not null then
      perform private.auto_close_alert(v_alert.id, 'within_threshold',
        jsonb_build_object('balance', v_pos.balance));
    end if;

    -- podotchet_manfiy
    select a.* into v_alert
      from public.alerts a
     where a.company_id = r.company_id
       and a.type = 'podotchet_manfiy'
       and a.details ? 'profile_id'
       and (a.details ->> 'profile_id') = r.profile_id::text
       and a.status in ('yangi', 'korildi')
       and a.deleted_at is null
     limit 1;
    if v_pos.balance < 0 then
      v_det := jsonb_build_object(
        'profile_id',   r.profile_id,
        'profile_name', r.full_name,
        'balance',      v_pos.balance);
      if v_alert.id is null then
        insert into public.alerts (company_id, type, severity, details)
        values (r.company_id, 'podotchet_manfiy', 'belgi', v_det);
        v_n := v_n + 1;
      elsif (v_alert.details ->> 'balance')::numeric is distinct from v_pos.balance then
        update public.alerts set details = details || v_det where id = v_alert.id;
      end if;
    elsif v_alert.id is not null then
      perform private.auto_close_alert(v_alert.id, 'within_threshold',
        jsonb_build_object('balance', v_pos.balance));
    end if;
  end loop;
  return v_n;
end;
$$;

-- Manba: 20261112000001_audit3_fixes.sql:290
create or replace function private.enqueue_cash_statements(
  p_date date default (now() at time zone 'Asia/Tashkent')::date
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_end   timestamptz := p_date::timestamp at time zone 'Asia/Tashkent';
  v_start timestamptz := (p_date - 7)::timestamp at time zone 'Asia/Tashkent';
  r       record;
  v_pos   record;
  v_iss   numeric(18,2);
  v_ret   numeric(18,2);
  v_sp    numeric(18,2);
  v_ex    numeric(18,2);
  v_cp    numeric(18,2);
  v_n     integer := 0;
begin
  for r in
    select pr.id, pr.company_id, pr.full_name, c.name as company_name
      from public.profiles pr
      join public.companies c on c.id = pr.company_id and c.is_active and c.deleted_at is null
     where pr.is_active
       and pr.deleted_at is null
       and pr.telegram_chat_id is not null
       and (exists (select 1 from public.cash_advances ca
                     where ca.company_id = pr.company_id and ca.recipient_id = pr.id and ca.deleted_at is null)
            or exists (select 1 from public.purchases p
                        where p.company_id = pr.company_id and p.buyer_id = pr.id and p.deleted_at is null
                          and p.payment_source = 'podotchet')
            or exists (select 1 from public.expenses e
                        where e.company_id = pr.company_id and e.payer_id = pr.id and e.deleted_at is null
                          and e.payment_source = 'podotchet')
            or exists (select 1 from public.contractor_payments cp
                        where cp.company_id = pr.company_id and cp.payer_id = pr.id and cp.deleted_at is null
                          and cp.payment_source = 'podotchet'))
     order by pr.company_id, pr.id
  loop
    select * into v_pos from private.cash_position(r.company_id, r.id);
    select coalesce(sum(ca.amount) filter (where ca.kind = 'berildi'), 0),
           coalesce(sum(ca.amount) filter (where ca.kind = 'qaytarildi'), 0)
      into v_iss, v_ret
      from public.cash_advances ca
     where ca.company_id = r.company_id and ca.recipient_id = r.id and ca.deleted_at is null
       and ca.issued_at >= v_start and ca.issued_at < v_end;
    select coalesce(sum(p.total_amount), 0) into v_sp
      from public.purchases p
     where p.company_id = r.company_id and p.buyer_id = r.id and p.deleted_at is null
       and p.payment_source = 'podotchet'   -- firma to'lagan xarid qo'ldagi pulga kirmaydi (3-tur D5)
       and p.purchased_at >= v_start and p.purchased_at < v_end;
    select coalesce(sum(e.amount), 0) into v_ex
      from public.expenses e
     where e.company_id = r.company_id and e.payer_id = r.id and e.deleted_at is null
       and e.payment_source = 'podotchet'
       and e.spent_at >= v_start and e.spent_at < v_end;
    select coalesce(sum(cp.amount), 0) into v_cp
      from public.contractor_payments cp
     where cp.company_id = r.company_id and cp.payer_id = r.id and cp.deleted_at is null
       and cp.payment_source = 'podotchet'
       and cp.paid_at >= v_start and cp.paid_at < v_end;

    continue when v_pos.balance = 0 and v_iss = 0 and v_ret = 0 and v_sp = 0 and v_ex = 0 and v_cp = 0;

    insert into public.notification_outbox (company_id, kind, report_date, profile_id, payload)
    values (r.company_id, 'cash_statement', p_date, r.id,
            jsonb_build_object(
              'date',             to_char(p_date, 'YYYY-MM-DD'),
              'period_start',     to_char(p_date - 7, 'YYYY-MM-DD'),
              'period_end',       to_char(p_date - 1, 'YYYY-MM-DD'),
              'company_name',     r.company_name,
              'profile_id',       r.id,
              'profile_name',     r.full_name,
              'issued_week',      v_iss::text,
              'spent_week',       (v_sp + v_ex + v_cp)::numeric(18,2)::text,
              'expenses_week',    v_ex::text,
              'contractor_week',  v_cp::text,
              'returned_week',    v_ret::text,
              'issued_total',     v_pos.issued_total::numeric(18,2)::text,
              'returned_total',   v_pos.returned_total::numeric(18,2)::text,
              'spent_total',      v_pos.spent_total::numeric(18,2)::text,
              'balance',          v_pos.balance::numeric(18,2)::text,
              'oldest_open_date', to_char(v_pos.oldest_open_at at time zone 'Asia/Tashkent', 'YYYY-MM-DD'),
              'days_open',        case when v_pos.oldest_open_at is not null then
                                    (p_date - (v_pos.oldest_open_at at time zone 'Asia/Tashkent')::date) end))
    on conflict (profile_id, report_date) where kind = 'cash_statement' do nothing;
    if found then
      v_n := v_n + 1;
    end if;
  end loop;

  if v_n > 0 then
    perform private.wake_dispatch();
  end if;
  return v_n;
end;
$$;

-- Manba: 20261113000001_audit3_review_fixes.sql:64
create or replace function public.dashboard_summary(
  p_from date, p_to date, p_object_id uuid default null, p_company_id uuid default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_period    record;
  v_company   uuid;
  v_kirim     integer;
  v_chiqim    integer;
  v_p_count   integer;
  v_p_sum     numeric(18,2);
  v_cash_iss  numeric(18,2);
  v_cash_ret  numeric(18,2);
  v_cash_hand numeric(18,2);
  v_cash_pos  numeric(18,2);
  v_cash_neg  numeric(18,2);
  v_al_open   integer;
  v_al_ser    integer;
  v_al_new    integer;
  v_unrec     integer;
  v_tr_pend   integer;
  v_rq_pend   integer;
  v_over      integer;
  v_e_count   integer;
  v_e_sum     numeric(18,2);
  v_e_by_cat  jsonb;
  v_ct_paid   numeric(18,2);
  v_ct_acc    numeric(18,2);
  v_ct_debt   numeric(18,2);
  v_ct_over   numeric(18,2);
  v_ct_over_n integer;
begin
  select * into v_period from private.report_period(p_from, p_to);
  -- ko'r-ko'rona sanash: tekshiruvchiga qoldiq / harakat / xarid / pul hisoblanmaydi
  if private.is_blind_counter() then
    return private.dashboard_blind_summary();
  end if;
  v_company := private.report_company(p_object_id, p_company_id);

  select count(*) filter (where m.type = 'kirim'),
         count(*) filter (where m.type = 'chiqim')
    into v_kirim, v_chiqim
    from public.movements m
   where m.company_id = v_company
     and m.deleted_at is null
     and m.type in ('kirim', 'chiqim')
     and m.occurred_at >= v_period.o_start and m.occurred_at < v_period.o_end
     and (p_object_id is null or m.object_id = p_object_id);

  select count(*), coalesce(sum(p.total_amount), 0)
    into v_p_count, v_p_sum
    from public.purchases p
   where p.company_id = v_company
     and p.deleted_at is null
     and p.purchased_at >= v_period.o_start and p.purchased_at < v_period.o_end
     and (p_object_id is null or p.object_id = p_object_id);

  select count(*), coalesce(sum(e.amount), 0)
    into v_e_count, v_e_sum
    from public.expenses e
   where e.company_id = v_company
     and e.deleted_at is null
     and e.spent_at >= v_period.o_start and e.spent_at < v_period.o_end
     and (p_object_id is null or e.object_id = p_object_id);

  select coalesce(jsonb_agg(jsonb_build_object(
           'category_id', x.category_id, 'category_name', x.name,
           'sum', x.s::numeric(18,2)::text, 'count', x.n) order by x.s desc, x.n desc, x.name, x.category_id), '[]'::jsonb)
    into v_e_by_cat
    from (
      select e.category_id, c.name, sum(e.amount) as s, count(*)::integer as n
        from public.expenses e
        join public.expense_categories c on c.company_id = e.company_id and c.id = e.category_id
       where e.company_id = v_company
         and e.deleted_at is null
         and e.spent_at >= v_period.o_start and e.spent_at < v_period.o_end
         and (p_object_id is null or e.object_id = p_object_id)
       group by e.category_id, c.name
       order by sum(e.amount) desc, count(*) desc, c.name, e.category_id
       limit 5
    ) x;

  select coalesce(sum(ca.amount) filter (where ca.kind = 'berildi'), 0),
         coalesce(sum(ca.amount) filter (where ca.kind = 'qaytarildi'), 0)
    into v_cash_iss, v_cash_ret
    from public.cash_advances ca
   where ca.company_id = v_company
     and ca.deleted_at is null
     and ca.issued_at >= v_period.o_start and ca.issued_at < v_period.o_end;

  -- Ustalar (20261115000001): davr — to'langan / qabul qilingan; joriy — usta + obyekt
  -- (contractor_balances qatori) bo'yicha musbat balanslar yig'indisi (firma qarzi) va manfiy
  -- balanslar moduli (ortiqcha avans), manfiy qatorlar soni. RLS (invoker) — prorab o'z obyektlari.
  select coalesce(sum(cp.amount), 0)
    into v_ct_paid
    from public.contractor_payments cp
   where cp.company_id = v_company
     and cp.deleted_at is null
     and cp.paid_at >= v_period.o_start and cp.paid_at < v_period.o_end
     and (p_object_id is null or cp.object_id = p_object_id);
  select coalesce(sum(w.amount), 0)
    into v_ct_acc
    from public.work_acceptances w
   where w.company_id = v_company
     and w.deleted_at is null
     and w.accepted_at >= v_period.o_start and w.accepted_at < v_period.o_end
     and (p_object_id is null or w.object_id = p_object_id);
  select coalesce(sum(cb.balance) filter (where cb.balance > 0), 0),
         coalesce(-sum(cb.balance) filter (where cb.balance < 0), 0),
         count(*) filter (where cb.balance < 0)::integer
    into v_ct_debt, v_ct_over, v_ct_over_n
    from public.contractor_balances cb
   where cb.company_id = v_company
     and (p_object_id is null or cb.object_id = p_object_id);

  select coalesce(sum(cb.balance), 0),
         coalesce(sum(cb.balance) filter (where cb.balance > 0), 0),
         coalesce(-sum(cb.balance) filter (where cb.balance < 0), 0)
    into v_cash_hand, v_cash_pos, v_cash_neg
    from public.cash_balances cb
   where cb.company_id = v_company;

  select count(*) filter (where a.status in ('yangi', 'korildi')),
         count(*) filter (where a.status in ('yangi', 'korildi') and a.severity = 'jiddiy')
    into v_al_open, v_al_ser
    from public.alerts a
   where a.company_id = v_company
     and a.deleted_at is null
     and a.severity <> 'belgi'
     and a.status in ('yangi', 'korildi')
     and (p_object_id is null or a.object_id = p_object_id);
  v_al_new := coalesce(private.alerts_new_count(v_company, v_period.o_start, v_period.o_end, p_object_id), 0);

  select count(distinct nu.object_id)
    into v_over
    from public.norm_usage nu
    join public.objects o
      on o.company_id = nu.company_id and o.id = nu.object_id and o.deleted_at is null
   where nu.company_id = v_company
     and nu.consumed_qty_base > nu.allowed_qty_base
     and not exists (select 1 from public.materials mx
                      where mx.company_id = nu.company_id and mx.id = nu.material_id and mx.outside_estimate)
     and (p_object_id is null or nu.object_id = p_object_id);

  select count(*)
    into v_unrec
    from public.purchases p
   where p.company_id = v_company
     and p.deleted_at is null
     and p.purchased_at < now() - interval '24 hours'
     and p.purchased_at >= now() - interval '90 days'
     and (p_object_id is null or p.object_id = p_object_id)
     and not private.purchase_has_receipt(p.company_id, p.id);

  select count(*)
    into v_tr_pend
    from public.transfers t
   where t.company_id = v_company
     and t.deleted_at is null
     and t.status = 'yuborildi'
     and (p_object_id is null or t.from_object_id = p_object_id or t.to_object_id = p_object_id);

  select count(*)
    into v_rq_pend
    from public.material_requests rq
   where rq.company_id = v_company
     and rq.deleted_at is null
     and rq.status = 'kutilmoqda'
     and (p_object_id is null or rq.object_id = p_object_id);

  return jsonb_build_object(
    'kirim_count',                v_kirim,
    'chiqim_count',               v_chiqim,
    'purchases_count',            v_p_count,
    'purchases_sum',              v_p_sum::text,
    'expense_count',              v_e_count,
    'expense_sum',                v_e_sum::text,
    'expense_by_category',        v_e_by_cat,
    'spend_total_sum',            (v_p_sum + v_e_sum)::numeric(18,2)::text,
    'cash_issued_sum',            v_cash_iss::text,
    'cash_returned_sum',          v_cash_ret::text,
    'cash_on_hand_total',         v_cash_hand::text,
    'cash_outstanding_sum',       v_cash_pos::text,
    'cash_owed_to_staff_sum',     v_cash_neg::text,
    'alerts_open',                v_al_open,
    'alerts_serious_open',        v_al_ser,
    'alerts_new_in_period',       v_al_new,
    'unreceived_purchases_count', v_unrec,
    'pending_transfers_count',    v_tr_pend,
    'pending_requests_count',     v_rq_pend,
    'objects_over_norm_count',    v_over,
    'contractor_paid',            v_ct_paid::numeric(18,2)::text,
    'contractor_accepted',        v_ct_acc::numeric(18,2)::text,
    'contractor_debt',            v_ct_debt::numeric(18,2)::text,
    'contractor_overpaid',        v_ct_over::numeric(18,2)::text,
    'contractor_overpaid_count',  v_ct_over_n,
    'telegram_blocked_count',     private.telegram_blocked_count(v_company),
    'telegram_me_blocked',        coalesce((select p.telegram_blocked_at is not null
                                              from public.profiles p
                                             where p.id = private.my_profile_id()), false)
  );
end;
$$;

-- Manba: 20261111000001_expenses.sql:3106
create or replace function private.dashboard_blind_summary()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'kirim_count', 0, 'chiqim_count', 0, 'purchases_count', 0, 'purchases_sum', '0.00',
    'expense_count', 0, 'expense_sum', '0.00', 'expense_by_category', '[]'::jsonb, 'spend_total_sum', '0.00',
    'cash_issued_sum', '0.00', 'cash_returned_sum', '0.00', 'cash_on_hand_total', '0.00',
    'cash_outstanding_sum', '0.00', 'cash_owed_to_staff_sum', '0.00',
    'alerts_open', 0, 'alerts_serious_open', 0, 'alerts_new_in_period', 0,
    'unreceived_purchases_count', 0, 'pending_transfers_count', 0, 'pending_requests_count', 0,
    'objects_over_norm_count', 0,
    'contractor_paid', '0.00', 'contractor_accepted', '0.00', 'contractor_debt', '0.00',
    'contractor_overpaid', '0.00', 'contractor_overpaid_count', 0,
    'telegram_blocked_count', null,
    'telegram_me_blocked', coalesce((select p.telegram_blocked_at is not null from public.profiles p
                                      where p.id = private.my_profile_id()), false))
$$;

-- Manba: 20261111000001_expenses.sql:3125
create or replace function private.daily_report_stats(
  p_company_id    uuid,
  p_period_start  timestamptz,
  p_period_end    timestamptz
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from     timestamptz := p_period_start;
  v_to       timestamptz := p_period_end;
  v_date     date := ((p_period_end - interval '1 microsecond') at time zone 'Asia/Tashkent')::date;
  v_failed   integer;
  v_name     text;
  v_kirim    integer;
  v_chiqim   integer;
  v_p_count  integer;
  v_p_sum    numeric(18,2);
  v_requests integer;
  v_by_type  jsonb;
  v_new      integer;
  v_self     integer;
  v_deleted  integer;
  v_restored integer;
  v_tr_pend  integer;
  v_no_est   integer;
  v_geo_mv   integer;
  v_geo_p    integer;
  v_geo_mv_u integer;
  v_geo_p_u  integer;
  v_back_mv  integer;
  v_back_p   integer;
  v_manual   integer;
  v_pos      numeric(18,2);
  v_neg      numeric(18,2);
  v_e_count  integer;
  v_e_sum    numeric(18,2);
  v_e_geo    integer;
  v_e_geo_u  integer;
  v_back_e   integer;
  v_limit_al integer;
  v_ct_acc_n integer;
  v_ct_acc   numeric(18,2);
  v_ct_geo   integer;
  v_ct_geo_u integer;
  v_ct_pay_n integer;
  v_ct_pay   numeric(18,2);
  v_back_ct  integer;
  v_ct_al    integer;
begin
  select c.name into v_name from public.companies c where c.id = p_company_id;

  select count(*) filter (where m.type = 'kirim'),
         count(*) filter (where m.type = 'chiqim'),
         count(*) filter (where m.type = 'chiqim' and not exists (
           select 1 from public.estimates e
            where e.company_id = m.company_id and e.object_id = m.object_id
              and e.is_current and e.deleted_at is null)
           and not exists (
           select 1 from public.materials mx
            where mx.company_id = m.company_id and mx.id = m.material_id and mx.outside_estimate)),
         count(*) filter (where m.geo_status = 'denied'),
         count(*) filter (where m.geo_status = 'unavailable')
    into v_kirim, v_chiqim, v_no_est, v_geo_mv, v_geo_mv_u
    from public.movements m
   where m.company_id = p_company_id
     and m.deleted_at is null
     and m.occurred_at >= v_from and m.occurred_at < v_to;

  select count(*), coalesce(sum(p.total_amount), 0),
         count(*) filter (where p.geo_status = 'denied'),
         count(*) filter (where p.geo_status = 'unavailable')
    into v_p_count, v_p_sum, v_geo_p, v_geo_p_u
    from public.purchases p
   where p.company_id = p_company_id
     and p.deleted_at is null
     and p.purchased_at >= v_from and p.purchased_at < v_to;

  select count(*), coalesce(sum(e.amount), 0),
         count(*) filter (where e.geo_status = 'denied'),
         count(*) filter (where e.geo_status = 'unavailable')
    into v_e_count, v_e_sum, v_e_geo, v_e_geo_u
    from public.expenses e
   where e.company_id = p_company_id
     and e.deleted_at is null
     and e.spent_at >= v_from and e.spent_at < v_to;
  select count(*) into v_back_e
    from public.expenses e
   where e.company_id = p_company_id
     and e.deleted_at is null
     and e.created_at >= v_from and e.created_at < v_to
     and e.spent_at < v_from;
  select count(*) into v_limit_al
    from public.alerts a
   where a.company_id = p_company_id
     and a.deleted_at is null
     and a.type::text = 'xarajat_limiti'
     and a.created_at >= v_from and a.created_at < v_to;

  -- Ustalar (20261115000001)
  select count(*), coalesce(sum(w.amount), 0),
         count(*) filter (where w.geo_status = 'denied'),
         count(*) filter (where w.geo_status = 'unavailable')
    into v_ct_acc_n, v_ct_acc, v_ct_geo, v_ct_geo_u
    from public.work_acceptances w
   where w.company_id = p_company_id
     and w.deleted_at is null
     and w.accepted_at >= v_from and w.accepted_at < v_to;
  select count(*), coalesce(sum(cp.amount), 0)
    into v_ct_pay_n, v_ct_pay
    from public.contractor_payments cp
   where cp.company_id = p_company_id
     and cp.deleted_at is null
     and cp.paid_at >= v_from and cp.paid_at < v_to;
  select (select count(*) from public.work_acceptances w
           where w.company_id = p_company_id and w.deleted_at is null
             and w.created_at >= v_from and w.created_at < v_to and w.accepted_at < v_from)
       + (select count(*) from public.contractor_payments cp
           where cp.company_id = p_company_id and cp.deleted_at is null
             and cp.created_at >= v_from and cp.created_at < v_to and cp.paid_at < v_from)
    into v_back_ct;
  select count(*) into v_ct_al
    from public.alerts a
   where a.company_id = p_company_id
     and a.deleted_at is null
     and a.type::text in ('usta_avans_ortiq', 'ish_rejadan_ortiq', 'usta_ozi_qabul')
     and a.created_at >= v_from and a.created_at < v_to;

  select count(*) into v_back_mv
    from public.movements m
   where m.company_id = p_company_id
     and m.deleted_at is null
     and m.created_at >= v_from and m.created_at < v_to
     and m.occurred_at < v_from;
  select count(*) into v_back_p
    from public.purchases p
   where p.company_id = p_company_id
     and p.deleted_at is null
     and p.created_at >= v_from and p.created_at < v_to
     and p.purchased_at < v_from;

  select count(*) into v_requests
    from public.material_requests r
   where r.company_id = p_company_id
     and r.deleted_at is null
     and r.created_at >= v_from and r.created_at < v_to;

  select count(*) into v_tr_pend
    from public.transfers t
   where t.company_id = p_company_id
     and t.deleted_at is null
     and t.status = 'yuborildi';

  select coalesce(jsonb_object_agg(x.type, x.n), '{}'::jsonb)
    into v_by_type
    from (
      select a.type::text as type, count(*)::integer as n
        from public.alerts a
       where a.company_id = p_company_id
         and a.deleted_at is null
         and a.created_at >= v_from and a.created_at < v_to
         and private.alert_counts_as_new(a.type::text, a.severity::text)
       group by a.type
    ) x;
  v_new := private.alerts_new_count(p_company_id, v_from, v_to, null);

  select count(*) filter (where a.type::text = 'ozi_qabul_qilgan'),
         count(*) filter (where a.type::text = 'yozuv_ochirildi'),
         count(*) filter (where a.type::text = 'yozuv_tiklandi')
    into v_self, v_deleted, v_restored
    from public.alerts a
   where a.company_id = p_company_id
     and a.deleted_at is null
     and a.created_at >= v_from and a.created_at < v_to;

  select count(*) into v_manual
    from public.alerts a
   where a.company_id = p_company_id
     and a.deleted_at is null
     and a.status = 'yopildi'
     and a.closed_at >= v_from and a.closed_at < v_to
     and a.details ? 'manual_closed_at';

  select count(*) into v_failed
    from public.notification_outbox o
   where o.company_id = p_company_id
     and o.status = 'failed'
     and o.updated_at >= v_from and o.updated_at < v_to;

  select coalesce(sum(y.b) filter (where y.b > 0), 0), coalesce(-sum(y.b) filter (where y.b < 0), 0)
    into v_pos, v_neg
    from (
      select x.pid, sum(x.amt) as b
        from (
          select ca.recipient_id as pid,
                 case when ca.kind = 'berildi' then ca.amount else -ca.amount end as amt
            from public.cash_advances ca
           where ca.company_id = p_company_id and ca.deleted_at is null
          union all
          select p.buyer_id, -p.total_amount
            from public.purchases p
           where p.company_id = p_company_id and p.deleted_at is null
             and p.payment_source = 'podotchet'
          union all
          select e.payer_id, -e.amount
            from public.expenses e
           where e.company_id = p_company_id and e.deleted_at is null
             and e.payment_source = 'podotchet'
          union all
          select cp.payer_id, -cp.amount
            from public.contractor_payments cp
           where cp.company_id = p_company_id and cp.deleted_at is null
             and cp.payment_source = 'podotchet'
        ) x
       group by x.pid
    ) y;

  return jsonb_build_object(
    'date',                to_char(v_date, 'YYYY-MM-DD'),
    'period_start',        to_char(v_from at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'period_end',          to_char(v_to at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'failed_count',        v_failed,
    'company_name',        v_name,
    'kirim_count',         v_kirim,
    'chiqim_count',        v_chiqim,
    'purchases_count',     v_p_count,
    'purchases_sum',       v_p_sum::text,
    'expenses_count',      v_e_count,
    'expenses_sum',        v_e_sum::text,
    'expense_limit_alerts', v_limit_al,
    'contractor_accepted_count', v_ct_acc_n,
    'contractor_accepted_sum',   v_ct_acc::numeric(18,2)::text,
    'contractor_paid_count',     v_ct_pay_n,
    'contractor_paid_sum',       v_ct_pay::numeric(18,2)::text,
    'contractor_alerts',         v_ct_al,
    'requests_count',      v_requests,
    'alerts_new',          v_new,
    'alerts_by_type',      v_by_type,
    'self_received_count', v_self,
    'deleted_count',       v_deleted,
    'restored_count',      v_restored,
    'transfers_pending_count',       v_tr_pend,
    'chiqim_without_estimate_count', v_no_est,
    'low_stock_count',     private.low_stock_count(p_company_id),
    'geo_denied_count',    v_geo_mv + v_geo_p + v_e_geo + v_ct_geo,
    'geo_unavailable_count', v_geo_mv_u + v_geo_p_u + v_e_geo_u + v_ct_geo_u,
    'backdated_count',     v_back_mv + v_back_p + v_back_e + v_back_ct,
    'manual_closed_count', v_manual,
    'stuck_pending_count', private.outbox_stuck_count(p_company_id),
    'failed_7d_count',     private.outbox_failed_7d_count(p_company_id),
    'cash_outstanding_sum',   v_pos::text,
    'cash_owed_to_staff_sum', v_neg::text
  );
end;
$$;

-- Manba: 20261111000001_expenses.sql:4094
create or replace function public.svc_outbox_recipients(p_outbox_id uuid)
returns table (profile_id uuid, chat_id bigint, role text)
language sql
stable
security definer
set search_path = ''
as $$
  with o as (
    select x.* from public.notification_outbox x where x.id = p_outbox_id
  ),
  tr as (
    select t.from_object_id, t.to_object_id
      from o
      join public.transfers t
        on t.company_id = o.company_id
       and t.id = case
                    when (o.payload -> 'details' ->> 'transfer_id')
                         ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                    then (o.payload -> 'details' ->> 'transfer_id')::uuid
                  end
     where o.kind = 'alert'
       and (o.payload ->> 'type') = 'otkazma_farqi'
       and (o.payload -> 'details' ->> 'direction') = 'not_received'
  ),
  wf as (
    -- payload biz yozgan — uuid formati kafolatlangan
    select case
             when o.kind in ('transfer_sent', 'transfer_cancelled') then (o.payload ->> 'to_object_id')::uuid
             when o.kind in ('purchase_for_object', 'purchase_deleted', 'request_approved')
               then (o.payload ->> 'object_id')::uuid
           end as object_id,
           case
             when o.kind in ('purchase_for_object', 'purchase_deleted') then (o.payload ->> 'buyer_id')::uuid
             when o.kind = 'transfer_cancelled' then (o.payload ->> 'cancelled_by_id')::uuid
           end as exclude_id
      from o
     where o.kind in ('transfer_sent', 'transfer_cancelled', 'purchase_for_object', 'purchase_deleted',
                      'request_approved')
  )
  select distinct on (p.telegram_chat_id)
         p.id, p.telegram_chat_id, p.role::text
    from o
    join public.companies c on c.id = o.company_id
    join public.profiles p
      on p.company_id = o.company_id
      or (o.kind = 'bug_report' and p.role = 'super_admin')
    join public.companies pc on pc.id = p.company_id
   where c.is_active
     and c.deleted_at is null
     and pc.is_active
     and pc.deleted_at is null
     and p.is_active
     and p.deleted_at is null
     and p.telegram_chat_id is not null
     and p.telegram_blocked_at is null
     and (o.kind not in ('request_created', 'request_decided', 'request_approved', 'transfer_sent',
                         'purchase_for_object', 'transfer_cancelled', 'transfer_received',
                         'purchase_deleted', 'inventory_applied')
          or p.notify_workflow)
     and case
           when o.kind in ('cash_statement', 'login_changed', 'request_decided', 'transfer_received',
                           'purchase_on_your_name', 'expense_on_your_name', 'contractor_on_your_name',
                           'inventory_applied')
             then p.id = o.profile_id
           when o.kind = 'request_overdue' then p.company_id = o.company_id and p.role in ('taminotchi', 'admin')
           when o.kind = 'bug_report'      then p.role = 'super_admin'
           when o.kind = 'request_created' then p.company_id = o.company_id and p.role = 'admin'
           when o.kind = 'request_approved'
             then p.company_id = o.company_id
                  and (p.role = 'taminotchi'
                       or (p.role = 'haydovchi'
                           and exists (select 1 from wf
                                         join public.object_members om on om.object_id = wf.object_id
                                        where om.profile_id = p.id and om.deleted_at is null)))
           when o.kind in ('transfer_sent', 'transfer_cancelled', 'purchase_for_object', 'purchase_deleted')
             then p.company_id = o.company_id
                  and p.role in ('prorab', 'omborchi')
                  and exists (select 1 from wf
                                join public.object_members om on om.object_id = wf.object_id
                               where om.profile_id = p.id and om.deleted_at is null
                                 and p.id is distinct from wf.exclude_id)
           else p.company_id = o.company_id
                and (p.role in ('direktor', 'admin')
                     or (p.role = 'prorab' and exists (
                           select 1
                             from tr
                             join public.object_members om
                               on om.object_id in (tr.from_object_id, tr.to_object_id)
                            where om.profile_id = p.id
                              and om.deleted_at is null)))
         end
   order by p.telegram_chat_id, p.role, p.id;
$$;
