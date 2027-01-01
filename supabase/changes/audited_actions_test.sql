-- Teste das migrações 20270101190000 e 20270101191000 em banco local vazio, nunca em produção:
--   psql -v ON_ERROR_STOP=1 -d BANCO_LOCAL -f supabase/changes/audited_actions_test.sql
-- Cria uma base mínima, aplica as duas migrações e desfaz tudo no final.
begin;
do $$ begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create schema auth;
grant usage on schema auth to anon,authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create table public.mei_company_users(company_id uuid,user_id uuid);
create table public.mei_company_meis(company_id uuid,user_id uuid);
create table public.mei_company_auditors(company_id uuid,user_id uuid);
create table public.mei_contracts(id uuid primary key default gen_random_uuid(),company_id uuid not null,mei_id uuid not null,code text not null,
  model text not null,service text not null,start_date date not null,end_date date,hour_rate numeric not null default 0,status text not null default 'active',
  created_by uuid,cancelled_at date,cancellation_reason text,unique(company_id,code));
create table public.mei_piece_rates(id uuid primary key default gen_random_uuid(),contract_id uuid not null,piece_name text not null,unit_rate numeric not null check(unit_rate>=0),active boolean not null default true);
create table public.mei_closures(id uuid primary key default gen_random_uuid(),contract_id uuid not null,company_id uuid not null,mei_id uuid not null,
  period_start date not null,period_end date not null,model text not null,total_hours numeric not null default 0,total_pieces numeric not null default 0,
  total_value numeric not null default 0,status text not null default 'awaiting_invoice',closed_by uuid not null,unique(contract_id,period_start,period_end));
create table public.mei_hour_entries(id uuid primary key default gen_random_uuid(),contract_id uuid not null,mei_id uuid not null,started_at timestamptz not null default now(),
  ended_at timestamptz,start_hour_rate numeric not null,
  minutes_worked integer generated always as (case when ended_at is null then null else greatest(0,floor(extract(epoch from ended_at-started_at)/60)::integer) end) stored,
  total_value numeric generated always as (case when ended_at is null then null else round(greatest(0,extract(epoch from ended_at-started_at)/3600)*start_hour_rate,2) end) stored,
  closure_id uuid,is_voided boolean not null default false,adjusted_at timestamptz,adjustment_reason text,adjusted_by uuid,entry_origin text not null default 'automatic');
create table public.mei_piece_entries(id uuid primary key default gen_random_uuid(),contract_id uuid not null,mei_id uuid not null,piece_rate_id uuid,piece_name text,lot_number text,
  quantity numeric not null,unit_rate numeric not null,total_value numeric generated always as (round(quantity*unit_rate,2)) stored,produced_at timestamptz not null default now(),
  session_id uuid,closure_id uuid,is_voided boolean not null default false,adjusted_at timestamptz,adjustment_reason text,adjusted_by uuid,entry_origin text not null default 'automatic');
create table public.mei_invoices(id uuid primary key default gen_random_uuid(),closure_id uuid);
create table public.mei_invoice_sequence_alerts(id uuid primary key default gen_random_uuid(),company_id uuid);
create table public.mei_audit_events(actor_id uuid,event_type text,entity_type text,entity_id text,details jsonb);
create function public.mei_is_company_user(cid uuid) returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from public.mei_company_users where company_id=cid and user_id=auth.uid())$$;
create function public.mei_is_company_auditor(cid uuid) returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from public.mei_company_auditors where company_id=cid and user_id=auth.uid())$$;
create function public.mei_audit(event_type text,entity_type text,entity_id text,details jsonb default '{}') returns void language sql security definer set search_path=public as $$insert into public.mei_audit_events values(auth.uid(),event_type,entity_type,entity_id,details)$$;
create function public.mei_recalc_closure(uuid) returns void language sql security definer as $$select$$;
create function public.mei_handle_new_user() returns trigger language plpgsql security definer as $$begin return new; end$$;
-- Como em produção: authenticated tem permissão explícita nas funções que já existem.
grant execute on all functions in schema public to authenticated;
grant all on all tables in schema public to anon,authenticated;
alter table public.mei_contracts enable row level security;
alter table public.mei_piece_rates enable row level security;
alter table public.mei_closures enable row level security;
alter table public.mei_hour_entries enable row level security;
alter table public.mei_invoices enable row level security;
alter table public.mei_invoice_sequence_alerts enable row level security;
create policy contracts_read on public.mei_contracts for select using(mei_id=auth.uid() or public.mei_is_company_user(company_id) or public.mei_is_company_auditor(company_id));
create policy contracts_company_write on public.mei_contracts using(public.mei_is_company_user(company_id)) with check(public.mei_is_company_user(company_id));
create policy piece_rates_company_write on public.mei_piece_rates using(true);
create policy closures_read on public.mei_closures for select using(mei_id=auth.uid() or public.mei_is_company_user(company_id));
create policy closures_company_update on public.mei_closures for update using(public.mei_is_company_user(company_id));
create policy invoices_company_update on public.mei_invoices for update using(true);
create policy invoices_mei_insert on public.mei_invoices for insert with check(true);
create policy invoice_sequence_alerts_company_update on public.mei_invoice_sequence_alerts for update using(true);
create policy hour_read on public.mei_hour_entries for select using(false);

\ir ../migrations/20270101190000_audited_actions.sql
\ir ../migrations/20270101191000_block_direct_writes.sql

-- empresa e1/dono d1, MEI a1; empresa e2/dono d2.
insert into public.mei_company_users values('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000d1'),('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000d2');
insert into public.mei_company_meis values('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000a1');
create function pg_temp.fails(command text,expected text) returns void language plpgsql as $$
begin
  begin execute command; exception when others then
    if sqlerrm not ilike '%'||expected||'%' then raise exception 'Erro inesperado em [%]: %',command,sqlerrm; end if;
    return;
  end;
  raise exception 'Deveria falhar: %',command;
end $$;
create function pg_temp.ok(condition boolean,message text) returns void language plpgsql as $$begin if condition is not true then raise exception 'FALHOU: %',message; end if; end$$;
create temp table t(k text primary key,id uuid);
grant all on t to authenticated;

set local role anon;
select pg_temp.fails($q$select public.mei_close_period(gen_random_uuid(),'2026-01-01','2026-01-31')$q$,'permission denied');

reset role; set local test.uid='00000000-0000-0000-0000-0000000000d1'; set local role authenticated;
insert into t select 'hour',(public.mei_create_contract('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000a1',' C1 ','hour','Serviço','2026-01-01',null,10)).id;
insert into t select 'piece',(public.mei_create_contract('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000a1','C2','piece','Peças','2026-01-01',null,null)).id;
select pg_temp.fails($q$select public.mei_create_contract('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000a1','C1','hour','S','2026-01-01',null,10)$q$,'Já existe um contrato');
select pg_temp.fails($q$select public.mei_create_contract('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000d2','C3','hour','S','2026-01-01',null,10)$q$,'Selecione um MEI');
select pg_temp.fails($q$select public.mei_create_contract('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000a1','C3','hour','S','2026-01-01',null,10)$q$,'não autorizada');
select pg_temp.fails($q$update public.mei_contracts set hour_rate=999$q$,'permission denied');
select pg_temp.fails($q$update public.mei_closures set total_value=999$q$,'permission denied');
select pg_temp.fails($q$insert into public.mei_invoices default values$q$,'permission denied');
select pg_temp.fails($q$delete from public.mei_audit_events$q$,'permission denied');
select pg_temp.fails($q$select public.mei_recalc_closure(gen_random_uuid())$q$,'permission denied');
select pg_temp.fails($q$select public.mei_require_open_day(gen_random_uuid(),'2026-01-01')$q$,'permission denied');
insert into t select 'rate',(public.mei_add_piece_rate((select id from t where k='piece'),'Peça A',2.5)).id;
select pg_temp.fails($q$select public.mei_add_piece_rate((select id from t where k='hour'),'Peça A',2.5)$q$,'não autorizado');
select pg_temp.fails($q$select public.mei_add_piece_rate((select id from t where k='piece'),'Peça A','NaN')$q$,'maior que zero');

-- Saída esquecida no último dia do mês.
reset role;
with e as (insert into public.mei_hour_entries(contract_id,mei_id,started_at,start_hour_rate) select id,'00000000-0000-0000-0000-0000000000a1','2026-01-31T18:00-03',10 from t where k='hour' returning id) insert into t select 'open',id from e;
set local test.uid='00000000-0000-0000-0000-0000000000a1'; set local role authenticated;
select pg_temp.ok((select count(*)=1 from public.mei_hour_entries),'MEI vê o lançamento aberto do mês anterior');
select pg_temp.fails($q$select public.mei_company_end_hour((select id from t where k='open'),'2026-01-31T20:00-03','x')$q$,'não autorizado');
reset role; set local test.uid='00000000-0000-0000-0000-0000000000d1'; set local role authenticated;
select pg_temp.fails($q$select public.mei_close_period((select id from t where k='hour'),'2026-01-01','2026-01-31')$q$,'sem saída');
select pg_temp.fails($q$select public.mei_company_end_hour((select id from t where k='open'),'2026-02-02T20:00-03','x')$q$,'24 horas');
select pg_temp.fails($q$select public.mei_company_end_hour((select id from t where k='open'),'2026-01-31T20:00-03',' ')$q$,'motivo');
select pg_temp.ok((public.mei_company_end_hour((select id from t where k='open'),'2026-01-31T20:00-03','Esqueceu')).total_value=20,'Empresa encerra e o valor é calculado');
select pg_temp.fails($q$select public.mei_company_end_hour((select id from t where k='open'),'2026-01-31T20:00-03','x')$q$,'já foi encerrado');

-- Fechamento: total correto, sem período vazio, sobreposto ou com lançamento novo dentro dele.
select pg_temp.ok((public.mei_close_period((select id from t where k='hour'),'2026-01-01','2026-01-31')).total_value=20,'Total do fechamento');
select pg_temp.fails($q$select public.mei_close_period((select id from t where k='hour'),'2026-01-15','2026-02-15')$q$,'sobrepõe');
select pg_temp.fails($q$select public.mei_close_period((select id from t where k='hour'),'2026-02-01','2026-02-28')$q$,'Não há lançamentos');
select pg_temp.ok((select count(*)=1 from public.mei_closures),'Fechamento vazio não fica gravado');
select pg_temp.fails($q$select public.mei_company_add_hour_entry((select id from t where k='hour'),'2026-01-20T08:00-03','2026-01-20T09:00-03','x')$q$,'20/01/2026 já pertence');
select public.mei_company_add_hour_entry((select id from t where k='hour'),'2026-02-02T08:00-03','2026-02-02T09:30-03','x');
select public.mei_company_add_piece_entry((select id from t where k='piece'),(select id from t where k='rate'),'L1',4,'2026-02-02T09:30-03','x');
select pg_temp.ok((public.mei_close_period((select id from t where k='piece'),'2026-02-01','2026-02-28')).total_value=10,'Fechamento por peça');
reset role; set local test.uid='00000000-0000-0000-0000-0000000000a1'; set local role authenticated;
select pg_temp.ok((public.mei_add_piece((select id from t where k='piece'),(select id from t where k='rate'),'L2',2)).total_value=5,'MEI registra peça em dia aberto');

reset role; set local test.uid='00000000-0000-0000-0000-0000000000d2'; set local role authenticated;
select pg_temp.fails($q$select public.mei_cancel_contract((select id from t where k='hour'),'2026-03-01','x')$q$,'nao encontrado');
reset role; set local test.uid='00000000-0000-0000-0000-0000000000d1'; set local role authenticated;
select pg_temp.ok((public.mei_cancel_contract((select id from t where k='hour'),'2026-03-01','Fim')).status='cancelled','Cancelamento');
reset role;
select pg_temp.ok((select count(*)=1 from public.mei_audit_events where event_type='contract_cancelled'),'Cancelamento auditado uma vez');
select pg_temp.ok((select count(*)=2 from public.mei_audit_events where event_type='contract_created'),'Criação auditada');
select pg_temp.ok((select count(*)=1 from public.mei_audit_events where event_type='hour_entry_ended_by_company'),'Saída pela Empresa auditada');
rollback;
\echo 'OK - ações auditadas, saída esquecida, fechamento e bloqueio de gravação direta.'
