alter table public.mei_notifications
  add column manual_request_id uuid,
  add column manual_requested_by uuid,
  add constraint mei_notifications_manual_notice_check check (
    (manual_request_id is null and manual_requested_by is null)
    or (manual_request_id is not null and manual_requested_by is not null
      and event = 'sent_to_payment' and recipient_role = 'auditor')
  );

-- A request can send once per recipient, even when the automatic notice was sent.
create unique index mei_notifications_manual_request_unique
  on public.mei_notifications (closure_id, event, email, manual_request_id)
  where manual_request_id is not null;

drop index public.mei_notifications_active_delivery_unique;
create unique index mei_notifications_active_delivery_unique
  on public.mei_notifications (closure_id, event, email)
  where manual_request_id is null and status in ('pending', 'sent');
