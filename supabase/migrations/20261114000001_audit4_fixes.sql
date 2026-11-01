-- ============================================================================
-- Audit (4-tur) — bazadagi tasdiqlangan topilmalar (docs/audit-fixes.md → "4-tur").
-- Oldingi migratsiyalar o'zgartirilmaydi; funksiyalar oxirgi ta'riflardan aynan
-- ko'chirilgan, faqat izohda aytilgan joylar o'zgargan.
--
--   F1  profiles: telefon boshqa firmada (tirik yoki auth bog'langan profil) — 23505
--       phone_in_other_company (BEFORE INSERT / UPDATE trigger, telefon bo'yicha qulf).
--   F2  Xarid xaridori almashsa — payment_source yangi xaridor bo'yicha qayta aniqlanadi.
--   F3  Chek keshida topilsa — receipt_total va seller_tin faqat keshdan (null ham).
--   F4  open_purchases_for_my_objects(p_company_id default null) — super_admin faol firmasi.
--   F5  private.report_company(uuid) — ishlatilmaydigan eski variant o'chirildi.
--   F6  purchase_unlinked_qty / purchase_receipt_stats / purchase_has_receipt — firma
--       xaridning o'zidan olinadi (argument faqat tekshiriladi).
--   F8  evaluate_due_purchases — 60 kunlik oyna greatest(purchased_at, created_at) bo'yicha.
--   F9  photos_insert — super_admin istalgan (mavjud) firma papkasiga yuklaydi.
--   F10 auth.users: Telegram (app_metadata.kind = 'tg') akkauntiga parol o'rnatib bo'lmaydi.
--   (F7 — supabase/seed/demo.sql telefonlari, migratsiya emas.)
-- ============================================================================

-- ============================================================================
-- F1. Telefon — firmalar orasida yagona. profiles_company_phone_key faqat firma ichida;
--   veb panel profilni bevosita qo'shadi / o'zgartiradi, shuning uchun boshqa firmadagi
--   (hali bog'lanmagan) xodim raqami ikkinchi firmaga ham kiritilishi mumkin edi va tg-bot
--   ikkalasini ham bog'lamas edi (multipleCompanies). Shart svc_phone_in_other_company
--   bilan bir xil: boshqa firmadagi tirik profil yoki auth akkaunti bog'langan (o'chirilgan)
--   profil. Tekshiriladi: INSERT; telefon yoki firma o'zgarsa; o'chirilgan profil tiklansa.
--   Poyga: bir raqam uchun tranzaksiya qulfi (ikki firma bir vaqtda qo'shsa — ikkinchisi
--   birinchisi commit bo'lgach tekshiradi).
-- ============================================================================
create function private.tg_profiles_phone_other_company()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
begin
  if new.phone is null then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and new.phone is not distinct from old.phone
     and new.company_id is not distinct from old.company_id
     and not (old.deleted_at is not null and new.deleted_at is null) then
    return new;
  end if;
  -- O'chirilgan, auth akkauntsiz profil hech kimga xalaqit bermaydi
  if new.deleted_at is not null and new.auth_user_id is null then
    return new;
  end if;

  v_phone := coalesce(private.normalize_phone(new.phone), btrim(new.phone));
  perform pg_advisory_xact_lock(hashtextextended('terron.phone:' || v_phone, 0));

  if exists (
    select 1
      from public.profiles p
     where p.phone = v_phone
       and p.company_id is distinct from new.company_id
       and p.id <> new.id
       and (p.deleted_at is null or p.auth_user_id is not null)
  ) then
    raise exception 'Bu telefon raqami boshqa firmada ro''yxatdan o''tgan'
      using errcode = '23505', hint = 'phone_in_other_company';
  end if;
  return new;
end;
$$;
revoke execute on function private.tg_profiles_phone_other_company() from public, anon, authenticated;

-- "zz" — ruxsat qo'riqchilaridan (b_profiles_protect, b_profiles_protect_ins) keyin:
-- ruxsatsiz o'zgartirish avval profile_protected bilan rad etiladi.
create trigger b_profiles_zz_phone_other_company
  before insert or update of phone, company_id, deleted_at on public.profiles
  for each row execute function private.tg_profiles_phone_other_company();

-- ============================================================================
-- F2. Xarid xaridori almashsa (admin) va payment_source o'zgartirilmasa — manba yangi
--   xaridorning 'berildi' podotchetlari bo'yicha qayta aniqlanadi (INSERT qoidasi bilan
--   bir xil; xarajatlardagi 3-tur D11 ning xarid versiyasi).
-- ============================================================================
-- Manba: 20261109000001_audit2_fixes.sql:752
create or replace function private.tg_purchases_buyer_guard()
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
  -- faqat admin / super_admin boshqa xaridorni tanlay oladi (boshqalarni RLS rad etadi);
  -- boshqa firma / mavjud bo'lmagan profil — kompozit FK (23503) o'zi rad etadi
  if v_user and new.deleted_at is null
     and private.has_role('super_admin', 'admin')
     and new.buyer_id is distinct from new.created_by
     and (tg_op = 'INSERT' or new.buyer_id is distinct from old.buyer_id)
     and exists (select 1 from public.profiles pr where pr.company_id = new.company_id and pr.id = new.buyer_id)
     and not exists (
       select 1 from public.profiles pr
        where pr.company_id = new.company_id
          and pr.id = new.buyer_id
          and pr.deleted_at is null
          and pr.is_active
          and pr.role in ('haydovchi', 'taminotchi', 'prorab', 'admin')) then
    raise exception 'Xaridor faqat faol haydovchi, ta''minotchi, prorab yoki administrator bo''lishi mumkin'
      using errcode = '23514', hint = 'purchase_buyer_invalid';
  end if;

  if tg_op = 'UPDATE' and v_user and not v_admin then
    new.payment_source := old.payment_source;
    return new;
  end if;
  if tg_op = 'UPDATE' and new.payment_source is null then
    new.payment_source := old.payment_source;
  end if;
  -- Admin xaridorni almashtirdi, manbani esa o'zgartirmadi — manba yangi xaridor bo'yicha
  -- qayta aniqlanadi (xarajatlardagi 3-tur D11 bilan bir xil; 4-tur).
  if tg_op = 'UPDATE' and new.buyer_id is distinct from old.buyer_id
     and new.payment_source is not distinct from old.payment_source then
    new.payment_source := case
      when exists (select 1 from public.cash_advances ca
                    where ca.company_id = new.company_id and ca.recipient_id = new.buyer_id
                      and ca.kind = 'berildi' and ca.deleted_at is null) then 'podotchet'
      else 'firma'
    end;
  end if;
  if tg_op = 'INSERT' and (new.payment_source is null or (v_user and not v_admin)) then
    if not v_user then
      v_rule := 'podotchet';
    elsif exists (select 1 from public.cash_advances ca
                   where ca.company_id = new.company_id and ca.recipient_id = new.buyer_id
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

-- ============================================================================
-- F3. Chek qo'riqchilari: foydalanuvchi sessiyasida fiskal belgi keshda topilsa —
--   receipt_total va seller_tin faqat keshdan, null bo'lsa ham (avval kesh null bo'lsa
--   klient yuborgan qiymat qolar edi va "tasdiqlangan, summasi ma'lum chek" sifatida
--   rasm majburiyatidan ozod qilar edi).
-- ============================================================================
-- Manba: 20261112000001_audit3_fixes.sql:766
create or replace function private.tg_purchases_auto_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_revived  boolean := false;
  v_merge    boolean := coalesce(current_setting('terron.merge_rpc', true), '') = 'on';
  v_lookup   record;
  v_found    boolean;
  v_other    record;
  v_limit    numeric;
  v_mat_req  boolean;
  v_check    boolean;
  v_r        record;
  v_items    jsonb;
  v_n        integer := 0;
  v_multi    boolean := false;
  v_ok       boolean := false;
begin
  if tg_op = 'UPDATE' then
    v_revived := old.deleted_at is not null and new.deleted_at is null;
  end if;

  -- (1)
  if new.receipt_photo_path is null then
    new.receipt_photo_sha256 := null;
  end if;
  if new.receipt_photo_sha256 is not null then
    new.receipt_photo_sha256 := nullif(lower(btrim(new.receipt_photo_sha256)), '');
    if new.receipt_photo_sha256 is not null and new.receipt_photo_sha256 !~ '^[0-9a-f]{64}$' then
      raise exception 'Rasm xeshi noto''g''ri formatda (SHA-256, 64 ta hex belgi)'
        using errcode = '23514', hint = 'photo_sha256_invalid';
    end if;
  end if;

  -- (2)
  new.receipt_fiscal_sign := nullif(btrim(new.receipt_fiscal_sign), '');
  new.receipt_terminal_id := nullif(btrim(new.receipt_terminal_id), '');
  new.receipt_no          := nullif(btrim(new.receipt_no), '');
  new.seller_tin          := nullif(btrim(new.seller_tin), '');

  if tg_op = 'UPDATE' and v_merge then
    new.receipt_verified := old.receipt_verified;
    new.receipt_total    := old.receipt_total;
    new.seller_tin       := old.seller_tin;
  elsif new.receipt_fiscal_sign is null then
    new.receipt_verified := false;
    if auth.uid() is not null then
      new.receipt_total := null;
      new.seller_tin    := null;
    end if;
  else
    select l.total, l.seller_tin, l.receipt_at, l.payload into v_lookup
      from public.receipt_lookups l
     where l.company_id = new.company_id
       and l.fiscal_sign = new.receipt_fiscal_sign
       and l.deleted_at is null;
    v_found := found;
    if v_found then
      v_items := case when jsonb_typeof(v_lookup.payload -> 'items') = 'array'
                      then v_lookup.payload -> 'items' else '[]'::jsonb end;
      v_n := jsonb_array_length(v_items);
      v_multi := v_n > 1;
      v_ok := (
                (v_lookup.total is not null and abs(v_lookup.total - new.total_amount) <= 1)
                or exists (
                     select 1 from jsonb_array_elements(v_items) e
                      where jsonb_typeof(e) = 'object'
                        and (e ->> 'sum') ~ '^-?[0-9]+(\.[0-9]+)?$'
                        and abs((e ->> 'sum')::numeric - new.total_amount) <= 1)
              )
              and v_lookup.receipt_at is not null
              and abs(extract(epoch from (v_lookup.receipt_at - new.purchased_at))) <= 3 * 86400;
    end if;
    if auth.uid() is not null then
      new.receipt_verified := coalesce(v_found and v_ok, false);
      if v_found then
        -- Faqat keshdagi qiymatlar (null ham) — klient yuborgan summa / STIR saqlanmaydi (4-tur)
        new.receipt_total := v_lookup.total;
        new.seller_tin    := v_lookup.seller_tin;
      else
        -- Kesh yo'q: chek summasi va STIR faqat serverdan (soliq.uz) keladi (3-tur D8)
        new.receipt_total := null;
        new.seller_tin    := null;
      end if;
    elsif v_found then
      new.receipt_total := coalesce(new.receipt_total, v_lookup.total);
      new.seller_tin    := coalesce(new.seller_tin, v_lookup.seller_tin);
    end if;
  end if;

  -- (3)
  if new.receipt_fiscal_sign is not null and new.deleted_at is null
     and (tg_op = 'INSERT' or v_revived or new.receipt_fiscal_sign is distinct from old.receipt_fiscal_sign) then
    perform pg_advisory_xact_lock(hashtextextended(
      'terron.receipt:' || new.company_id::text || ':' || new.receipt_fiscal_sign, 0));
    select p.created_at, pr.full_name into v_other
      from public.purchases p
      left join public.profiles pr on pr.company_id = p.company_id and pr.id = p.buyer_id
     where p.company_id = new.company_id
       and p.receipt_fiscal_sign = new.receipt_fiscal_sign
       and p.deleted_at is null
       and p.id <> new.id
     order by p.created_at
     limit 1;
    if not found then
      select e.created_at, pr.full_name into v_other
        from public.expenses e
        left join public.profiles pr on pr.company_id = e.company_id and pr.id = e.payer_id
       where e.company_id = new.company_id
         and e.receipt_fiscal_sign = new.receipt_fiscal_sign
         and e.deleted_at is null
       order by e.created_at
       limit 1;
    end if;
    if found then
      raise exception 'Bu chek allaqachon ishlatilgan: %, %',
        coalesce(v_other.full_name, '—'),
        to_char(v_other.created_at at time zone 'Asia/Tashkent', 'DD.MM.YYYY HH24:MI')
        using errcode = '23505', hint = 'receipt_already_used';
    end if;
  end if;

  -- (4) rasm: tasdiqlangan, bir qatorli va summasi ma'lum chek — ozod
  if new.deleted_at is null and new.receipt_photo_path is null
     and not (new.receipt_verified and not v_multi and new.receipt_total is not null)
     and not v_merge then
    if tg_op = 'INSERT' then
      v_check := true;
    else
      v_check := new.total_amount is distinct from old.total_amount
              or new.material_id is distinct from old.material_id
              or old.receipt_photo_path is not null
              or new.receipt_verified is distinct from old.receipt_verified;
    end if;
    if v_check then
      select c.photo_required_amount into v_limit from public.companies c where c.id = new.company_id;
      select m.photo_required into v_mat_req
        from public.materials m
       where m.company_id = new.company_id and m.id = new.material_id;
      if (v_limit is not null and new.total_amount >= v_limit) or coalesce(v_mat_req, false) then
        raise exception 'Chek rasmi majburiy (summa chegaradan katta yoki material uchun rasm talab qilinadi)'
          using errcode = '23514', hint = 'photo_required';
      end if;
    end if;
  end if;

  -- (5)
  if new.request_id is not null and new.deleted_at is null
     and (tg_op = 'INSERT' or v_revived
          or new.request_id is distinct from old.request_id
          or new.object_id is distinct from old.object_id
          or new.material_id is distinct from old.material_id) then
    select r.object_id, r.material_id, r.status, r.deleted_at into v_r
      from public.material_requests r
     where r.company_id = new.company_id and r.id = new.request_id;
    if not found or v_r.deleted_at is not null then
      raise exception 'So''rov topilmadi yoki o''chirilgan'
        using errcode = '23503', hint = 'purchase_request_invalid';
    end if;
    if v_r.object_id is distinct from new.object_id or v_r.material_id is distinct from new.material_id then
      raise exception 'So''rov boshqa obyekt yoki materialga tegishli'
        using errcode = '23514', hint = 'purchase_request_invalid';
    end if;
    if v_r.status not in ('tasdiqlandi', 'xarid_qilindi') then
      raise exception 'Faqat tasdiqlangan so''rov bo''yicha xarid qilish mumkin'
        using errcode = '23514', hint = 'purchase_request_invalid';
    end if;
  end if;
  return new;
end;
$$;

-- Manba: 20261112000001_audit3_fixes.sql:942
create or replace function private.tg_expenses_auto_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_revived boolean := false;
  v_merge   boolean := coalesce(current_setting('terron.merge_rpc', true), '') = 'on';
  v_lookup  record;
  v_found   boolean;
  v_other   record;
  v_limit   numeric;
  v_cat_req boolean;
  v_check   boolean;
  v_items   jsonb;
  v_n       integer := 0;
  v_multi   boolean := false;
  v_ok      boolean := false;
begin
  if tg_op = 'UPDATE' then
    v_revived := old.deleted_at is not null and new.deleted_at is null;
  end if;

  if new.receipt_photo_path is null then
    new.receipt_photo_sha256 := null;
  end if;
  if new.receipt_photo_sha256 is not null then
    new.receipt_photo_sha256 := nullif(lower(btrim(new.receipt_photo_sha256)), '');
    if new.receipt_photo_sha256 is not null and new.receipt_photo_sha256 !~ '^[0-9a-f]{64}$' then
      raise exception 'Rasm xeshi noto''g''ri formatda (SHA-256, 64 ta hex belgi)'
        using errcode = '23514', hint = 'photo_sha256_invalid';
    end if;
  end if;

  new.receipt_fiscal_sign := nullif(btrim(new.receipt_fiscal_sign), '');
  new.receipt_terminal_id := nullif(btrim(new.receipt_terminal_id), '');
  new.receipt_no          := nullif(btrim(new.receipt_no), '');
  new.seller_tin          := nullif(btrim(new.seller_tin), '');

  if tg_op = 'UPDATE' and v_merge then
    new.receipt_verified := old.receipt_verified;
    new.receipt_total    := old.receipt_total;
    new.seller_tin       := old.seller_tin;
  elsif new.receipt_fiscal_sign is null then
    new.receipt_verified := false;
    if auth.uid() is not null then
      new.receipt_total := null;
      new.seller_tin    := null;
    end if;
  else
    select l.total, l.seller_tin, l.receipt_at, l.payload into v_lookup
      from public.receipt_lookups l
     where l.company_id = new.company_id
       and l.fiscal_sign = new.receipt_fiscal_sign
       and l.deleted_at is null;
    v_found := found;
    if v_found then
      v_items := case when jsonb_typeof(v_lookup.payload -> 'items') = 'array'
                      then v_lookup.payload -> 'items' else '[]'::jsonb end;
      v_n := jsonb_array_length(v_items);
      v_multi := v_n > 1;
      v_ok := (
                (v_lookup.total is not null and abs(v_lookup.total - new.amount) <= 1)
                or exists (
                     select 1 from jsonb_array_elements(v_items) e
                      where jsonb_typeof(e) = 'object'
                        and (e ->> 'sum') ~ '^-?[0-9]+(\.[0-9]+)?$'
                        and abs((e ->> 'sum')::numeric - new.amount) <= 1)
              )
              and v_lookup.receipt_at is not null
              and abs(extract(epoch from (v_lookup.receipt_at - new.spent_at))) <= 3 * 86400;
    end if;
    if auth.uid() is not null then
      new.receipt_verified := coalesce(v_found and v_ok, false);
      if v_found then
        -- Faqat keshdagi qiymatlar (null ham) — klient yuborgan summa / STIR saqlanmaydi (4-tur)
        new.receipt_total := v_lookup.total;
        new.seller_tin    := v_lookup.seller_tin;
      else
        -- Kesh yo'q: chek summasi va STIR faqat serverdan (soliq.uz) keladi (3-tur D8)
        new.receipt_total := null;
        new.seller_tin    := null;
      end if;
    elsif v_found then
      new.receipt_total := coalesce(new.receipt_total, v_lookup.total);
      new.seller_tin    := coalesce(new.seller_tin, v_lookup.seller_tin);
    end if;
  end if;

  -- Bitta chek — bitta tirik yozuv (xaridlar va xarajatlar birga)
  if new.receipt_fiscal_sign is not null and new.deleted_at is null
     and (tg_op = 'INSERT' or v_revived or new.receipt_fiscal_sign is distinct from old.receipt_fiscal_sign) then
    perform pg_advisory_xact_lock(hashtextextended(
      'terron.receipt:' || new.company_id::text || ':' || new.receipt_fiscal_sign, 0));
    select x.created_at, x.full_name into v_other
      from (
        select p.created_at, pr.full_name
          from public.purchases p
          left join public.profiles pr on pr.company_id = p.company_id and pr.id = p.buyer_id
         where p.company_id = new.company_id
           and p.receipt_fiscal_sign = new.receipt_fiscal_sign
           and p.deleted_at is null
        union all
        select e.created_at, pr.full_name
          from public.expenses e
          left join public.profiles pr on pr.company_id = e.company_id and pr.id = e.payer_id
         where e.company_id = new.company_id
           and e.receipt_fiscal_sign = new.receipt_fiscal_sign
           and e.deleted_at is null
           and e.id <> new.id
      ) x
     order by x.created_at
     limit 1;
    if found then
      raise exception 'Bu chek allaqachon ishlatilgan: %, %',
        coalesce(v_other.full_name, '—'),
        to_char(v_other.created_at at time zone 'Asia/Tashkent', 'DD.MM.YYYY HH24:MI')
        using errcode = '23505', hint = 'receipt_already_used';
    end if;
  end if;

  -- Rasm: summa chegarasi yoki tur bayrog'i; tasdiqlangan, bir qatorli, summasi ma'lum chek — ozod
  if new.deleted_at is null and new.receipt_photo_path is null
     and not (new.receipt_verified and not v_multi and new.receipt_total is not null)
     and not v_merge then
    if tg_op = 'INSERT' then
      v_check := true;
    else
      v_check := new.amount is distinct from old.amount
              or new.category_id is distinct from old.category_id
              or old.receipt_photo_path is not null
              or new.receipt_verified is distinct from old.receipt_verified;
    end if;
    if v_check then
      select c.photo_required_amount into v_limit from public.companies c where c.id = new.company_id;
      select ec.photo_required into v_cat_req
        from public.expense_categories ec
       where ec.company_id = new.company_id and ec.id = new.category_id;
      if (v_limit is not null and new.amount >= v_limit) or coalesce(v_cat_req, false) then
        raise exception 'Chek rasmi majburiy (summa chegaradan katta yoki xarajat turi uchun rasm talab qilinadi)'
          using errcode = '23514', hint = 'photo_required';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- ============================================================================
-- F4. Mini App "Qabul kutilmoqda": super_admin faol firmasi (p_company_id; boshqa
--   rollar uchun e'tiborsiz — o'z firmasi). Eski 0 argumentli variant o'chiriladi
--   (overload qolmasin). Qolgani 20261112000001_audit3_fixes.sql:1651 bilan bir xil.
-- ============================================================================
drop function public.open_purchases_for_my_objects();

create function public.open_purchases_for_my_objects(p_company_id uuid default null)
returns table (
  purchase_id        uuid,
  object_id          uuid,
  object_name        text,
  material_id        uuid,
  material_name      text,
  base_unit          text,
  qty_base           numeric,
  received_qty_base  numeric,
  remaining_qty_base numeric,
  purchased_at       timestamptz,
  buyer_id           uuid,
  buyer_name         text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select r.purchase_id,
         r.object_id,
         o.name,
         r.material_id,
         mt.name,
         mt.base_unit,
         r.qty_base,
         r.received_qty_base,
         r.remaining_qty_base,
         r.purchased_at,
         r.buyer_id,
         pd.full_name
    from public.purchase_receipts r
    join public.objects o on o.company_id = r.company_id and o.id = r.object_id and o.deleted_at is null
    join public.materials mt on mt.company_id = r.company_id and mt.id = r.material_id
    left join public.profile_directory pd on pd.company_id = r.company_id and pd.id = r.buyer_id
   where r.company_id = (select private.scope_company(p_company_id))
     and not (select private.is_blind_counter())
     and r.remaining_qty_base > 0
     and r.purchased_at >= now() - interval '60 days'
     and (
       (select private.has_role('super_admin', 'admin'))
       or ((select private.has_role('prorab', 'omborchi')) and r.object_id in (select private.my_object_ids()))
     )
   order by o.name, r.object_id, r.purchased_at desc, r.purchase_id;
$$;
revoke execute on function public.open_purchases_for_my_objects(uuid) from public, anon;
grant execute on function public.open_purchases_for_my_objects(uuid) to authenticated;

-- ============================================================================
-- F5. private.report_company(uuid) — barcha hisobot RPC'lari 3-tur tekshiruvida
--   report_company(p_object_id, p_company_id) ga o'tgan; eski variant ishlatilmaydi.
-- ============================================================================
drop function private.report_company(uuid);

-- ============================================================================
-- F6. Xarid qabul yordamchilari (security definer): firma chaqiruvchi bergan argumentdan
--   emas, xaridning o'zidan olinadi; argument mos kelmasa — natija bo'sh (nol / null).
--   Imzolar o'zgarmagan (purchase_receipts view va hisobotlar ishlatadi).
-- ============================================================================
-- Manba: 20261029000001_purchases.sql:347
create or replace function private.purchase_receipt_stats(p_company_id uuid, p_purchase_id uuid)
returns table (received_qty_base numeric, receipt_count bigint, last_received_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(m.qty_base), 0)::numeric(20,6),
         count(m.id),
         max(m.occurred_at)
    from public.purchases p
    join public.movements m
      on m.company_id = p.company_id
     and m.purchase_id = p.id
     and m.type = 'kirim'
     and m.deleted_at is null
   where p.id = p_purchase_id
     and p.company_id = p_company_id
     and (auth.uid() is null or private.can_access_company(p.company_id));
$$;

-- Manba: 20261112000001_audit3_fixes.sql:1605
create or replace function private.purchase_unlinked_qty(p_company_id uuid, p_purchase_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(c.qty_base), 0)::numeric(20,6)
    from public.purchases p
    cross join lateral private.receipt_candidates(p.id) c
   where p.id = p_purchase_id
     and p.company_id = p_company_id
     and (auth.uid() is null or private.can_access_company(p.company_id));
$$;

-- Manba: 20261102000001_reports.sql:96 (ruxsat bo'lmasa yoki argument mos kelmasa — null)
create or replace function private.purchase_has_receipt(p_company_id uuid, p_purchase_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (
      select 1 from public.purchases p
       where p.id = p_purchase_id
         and p.company_id = p_company_id
         and (p.company_id = private.my_company_id() or private.is_super_admin())
    ) then
      exists (
        select 1 from public.movements m
         where m.company_id = p_company_id
           and m.purchase_id = p_purchase_id
           and m.type = 'kirim'
           and m.deleted_at is null
      )
  end
$$;

-- ============================================================================
-- F8. Qoida 1 soatlik tekshiruvi: 60 kunlik oyna greatest(purchased_at, created_at)
--   bo'yicha — admin ~59 kun orqaga sanalab kiritgan xarid 24 soatlik kutishdan keyin
--   ham baholanadi (avval purchased_at bo'yicha oynadan chiqib qolardi).
-- ============================================================================
-- Manba: 20261112000001_audit3_fixes.sql:564
create or replace function private.evaluate_due_purchases(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_n  integer := 0;
begin
  for v_id in
    select x.id
      from (
        select p.id, p.company_id, p.qty_base,
               c.receipt_mismatch_pct as threshold,
               (select coalesce(sum(m.qty_base), 0)::numeric(20,6)
                  from public.movements m
                 where m.company_id = p.company_id
                   and m.purchase_id = p.id
                   and m.type = 'kirim'
                   and m.deleted_at is null) as received
          from public.purchases p
          join public.companies c on c.id = p.company_id
         where p.deleted_at is null
           and c.deleted_at is null
           and c.is_active
           and greatest(p.purchased_at, p.created_at) <= p_now - interval '24 hours'
           -- orqa sanali (admin kiritgan) xarid ham baholanadi: oyna kiritilgan vaqtdan ham (4-tur)
           and greatest(p.purchased_at, p.created_at) >= p_now - interval '60 days'
      ) x
      left join lateral (
        select a.details
          from public.alerts a
         where a.company_id = x.company_id
           and a.purchase_id = x.id
           and a.type = 'xarid_qabul_farqi'
           and a.status in ('yangi', 'korildi')
           and a.deleted_at is null
      ) o on true
     where case
             when o.details is not null then
               -- ochiq alert: faqat raqamlar o'zgargan bo'lsa
               (o.details ->> 'received_qty_base')::numeric is distinct from x.received
               or (o.details ->> 'purchased_qty_base')::numeric is distinct from x.qty_base
             else
               round(abs(x.received - x.qty_base) * 100 / x.qty_base, 2) > x.threshold
               and not exists (
                 select 1 from public.alerts a
                  where a.company_id = x.company_id
                    and a.purchase_id = x.id
                    and a.type = 'xarid_qabul_farqi'
                    and a.status = 'yopildi'
                    and a.deleted_at is null
                    and coalesce((a.details ->> 'auto_closed')::boolean, false) = false
                    and (a.details ->> 'purchased_qty_base')::numeric = x.qty_base
                    and (a.details ->> 'received_qty_base')::numeric = x.received
               )
           end
     order by x.id
  loop
    perform private.evaluate_purchase_receipt(v_id, p_now);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- ============================================================================
-- F9. Rasm yuklash: super_admin (veb, faol firma) — istalgan mavjud firma papkasiga,
--   faqat oddiy rasm yo'li formatida (xatolik skrinshoti — o'z firmasida, avvalgidek).
--   Ko'rish (photos_select) super_admin uchun allaqachon barcha firmalar; UPDATE /
--   DELETE siyosatlari yo'q (hech kim o'zgartirmaydi / o'chirmaydi) — simmetriya saqlanadi.
-- ============================================================================
-- Manba: 20261111000001_expenses.sql:2590
drop policy photos_insert on storage.objects;
create policy photos_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'photos'
    and (
      (
        (storage.foldername(name))[1] = (select private.my_company_id())::text
        and (
          (
            name ~ '^[0-9a-f-]{36}/[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
            and (select private.has_role('super_admin', 'admin', 'prorab', 'omborchi', 'haydovchi', 'taminotchi',
                                         'buxgalter'))
          )
          -- Xatolik skrinshoti: istalgan faol foydalanuvchi (my_company_id() null emas)
          or name ~ '^[0-9a-f-]{36}/bug/[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
        )
      )
      -- Tizim egasi: boshqa (mavjud, o'chirilmagan) firma papkasi
      or (
        (select private.is_super_admin())
        and name ~ '^[0-9a-f-]{36}/[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
        and exists (
          select 1 from public.companies c
           where c.id::text = (storage.foldername(objects.name))[1]
             and c.deleted_at is null
        )
      )
    )
  );

-- ============================================================================
-- F10. Telegram akkaunti (tg-auth yaratgan, app_metadata.kind = 'tg') parol o'rnatolmaydi.
--   tg-auth sessiyasi bilan supabase.auth.updateUser({ password }) chaqirilsa, keyin
--   email + parol bilan kirib initData tekshiruvini chetlab o'tish mumkin edi.
--   Tekshiriladi YANGI qatorning kind'i: admin-users set_login Telegram akkauntini veb
--   loginga aylantirganda avval app_metadata.kind = 'web' yozadi, keyin parolni.
--   Parolni o'chirish (null / bo'sh) va o'chirilgan akkaunt — ruxsat (hujum emas).
--   tg-auth: createUser (INSERT — trigger faqat UPDATE'da) va magiclink + verifyOtp
--   (encrypted_password'ga tegmaydi) — ta'sir qilmaydi.
-- ============================================================================
create function private.tg_auth_users_block_tg_password()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text := coalesce(new.raw_app_meta_data ->> 'kind', '');
begin
  -- kind = 'tg'; yoki kind yo'q, lekin tg_user_id bor (ehtiyot uchun: eski / qo'lda yaratilgan)
  if (v_kind = 'tg' or (v_kind = '' and nullif(new.raw_app_meta_data ->> 'tg_user_id', '') is not null))
     and coalesce(new.encrypted_password, '') <> ''
     and new.deleted_at is null then
    raise exception 'Telegram akkaunti uchun parol o''rnatib bo''lmaydi'
      using errcode = '42501', hint = 'tg_password_forbidden';
  end if;
  return new;
end;
$$;
revoke execute on function private.tg_auth_users_block_tg_password() from public, anon, authenticated;

create trigger terron_block_tg_password
  before update of encrypted_password on auth.users
  for each row
  when (old.encrypted_password is distinct from new.encrypted_password)
  execute function private.tg_auth_users_block_tg_password();
