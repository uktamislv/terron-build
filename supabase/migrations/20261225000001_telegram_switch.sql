
-- ============================================================================
-- Firma bo'yicha Telegram xabarlari o'chirgichi.
--
--   1. companies.telegram_enabled (standart true). false — firmaga hech qanday Telegram
--      xabari yuborilmaydi: ogohlantirish, eslatma, kunlik hisobot, ish xabarlari.
--      O'zgarishi — boshqa sozlamalar kabi sozlama_ozgardi (zz_settings_alert).
--   2. notification_outbox.status ∪ 'skipped' — o'chiq paytda navbatga tushgan xabar.
--      Xato emas (failed hisoblagichlariga kirmaydi) va qayta yoqilganda yuborilmaydi.
--   3. svc_claim_notifications — navbatdan olishdan oldin o'chiq firmalarning kutayotgan
--      xabarlari 'skipped' ga o'tkaziladi. Yagona nuqta: barcha xabar turlari shu yerdan
--      o'tadi (tg-dispatch). Qolgan qismi 20261109000001_audit2_fixes.sql:3869 dan aynan.
-- Bot javoblari (/start, kontakt ulash, tugmalar) va Mini App'ga kirish o'zgarmaydi.
-- Oldingi migratsiyalar o'zgartirilmaydi.
-- ============================================================================

alter table public.companies
  add column telegram_enabled boolean not null default true;

comment on column public.companies.telegram_enabled is
  'false — firmaga Telegram xabarlari yuborilmaydi (navbatdagi xabarlar skipped bo''ladi).';

alter table public.notification_outbox
  drop constraint notification_outbox_status_check;
alter table public.notification_outbox
  add constraint notification_outbox_status_check
  check (status in ('pending', 'sending', 'sent', 'failed', 'skipped'));

create or replace function public.svc_claim_notifications(p_limit integer default 20)
returns setof public.notification_outbox
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Firma Telegram xabarlarini o'chirgan — yuborilmaydi va keyin ham yuborilmaydi
  update public.notification_outbox o
     set status = 'skipped'
    from public.companies c
   where c.id = o.company_id
     and not c.telegram_enabled
     and o.status in ('pending', 'sending');

  update public.notification_outbox o
     set status     = 'failed',
         last_error = 'expired'
   where o.status in ('pending', 'sending')
     and o.kind in ('daily_report', 'request_overdue', 'alert_reminder', 'cash_statement')
     and o.created_at < now() - interval '36 hours';

  update public.notification_outbox o
     set status     = 'failed',
         last_error = coalesce(o.last_error, 'stuck_in_sending')
   where o.status = 'sending'
     and o.updated_at < now() - interval '10 minutes'
     and o.attempts >= 6;

  update public.notification_outbox o
     set next_attempt_at = q.until
    from (
      select x.id, private.quiet_until(c.quiet_hours_start, c.quiet_hours_end, now()) as until
        from public.notification_outbox x
        join public.companies c on c.id = x.company_id
       where x.status = 'pending'
         and x.next_attempt_at <= now()
         and (
           (x.kind in ('alert', 'alert_reminder')
            and coalesce(x.payload ->> 'severity', '') <> 'jiddiy'
            and coalesce(x.payload ->> 'type', '') not in
                ('sozlama_ozgardi', 'login_ozgardi', 'yozuv_ozgartirildi', 'xarid_boshqa_nomidan'))
           or x.kind in ('alerts_digest', 'request_created', 'request_decided', 'request_approved',
                         'transfer_sent', 'transfer_cancelled', 'transfer_received',
                         'purchase_for_object', 'purchase_deleted', 'inventory_applied')
         )
    ) q
   where o.id = q.id
     and q.until is not null;

  return query
  with c as (
    select o.id
      from public.notification_outbox o
     where (o.status = 'pending' and o.next_attempt_at <= now())
        or (o.status = 'sending' and o.updated_at < now() - interval '10 minutes')
     order by o.next_attempt_at, o.created_at, o.id
     limit least(greatest(coalesce(p_limit, 20), 1), 100)
       for update skip locked
  )
  update public.notification_outbox o
     set status   = 'sending',
         attempts = o.attempts + 1
    from c
   where o.id = c.id
  returning o.*;
end;
$$;

revoke execute on function public.svc_claim_notifications(integer) from public, anon, authenticated;
grant execute on function public.svc_claim_notifications(integer) to service_role;
