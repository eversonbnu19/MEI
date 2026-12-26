-- v45: tempo separado por empresa atendida. Só nome e CNPJ, para análise de tempo; não cria acesso, contratos nem notas.
create table public.mei_time_clients (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.mei_companies(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  cnpj text check (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  active boolean not null default true,
  updated_by uuid not null references public.mei_profiles(id),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index mei_time_clients_name on public.mei_time_clients(company_id, lower(name));

create table public.mei_time_client_users (
  client_id uuid not null references public.mei_time_clients(id) on delete cascade,
  user_id uuid not null references public.mei_profiles(id) on delete cascade,
  primary key (client_id, user_id)
);

-- Sem empresa atendida (nulo), o período pertence à Empresa principal, como na v44.
alter table public.mei_time_sessions add column client_id uuid references public.mei_time_clients(id);
create index mei_time_sessions_client on public.mei_time_sessions(client_id) where client_id is not null;

-- Sem políticas: leitura e escrita passam somente pelas funções abaixo.
alter table public.mei_time_clients enable row level security;
alter table public.mei_time_client_users enable row level security;
revoke all on public.mei_time_clients, public.mei_time_client_users from anon, authenticated;

create function public.mei_time_client_list(p_company uuid)
returns table(id uuid, name text, cnpj text, active boolean, user_ids uuid[])
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.mei_is_company_user(p_company) then
    raise exception 'Empresa não autorizada' using errcode='42501';
  end if;
  return query
    select t.id, t.name, t.cnpj, t.active,
      array(select u.user_id from public.mei_time_client_users u where u.client_id=t.id)
    from public.mei_time_clients t where t.company_id=p_company order by t.active desc, lower(t.name);
end $$;

create function public.mei_time_save_client(p_company uuid, p_client uuid, p_name text, p_cnpj text, p_active boolean, p_users uuid[])
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;
  v_name text:=trim(coalesce(p_name,''));
  v_cnpj text:=nullif(upper(regexp_replace(coalesce(p_cnpj,''), '[./[:space:]-]', '', 'g')), '');
  v_users uuid[]:=coalesce(p_users, array[]::uuid[]);
begin
  if not public.mei_time_is_owner(p_company) then
    raise exception 'Somente a Empresa principal pode configurar o controle de tempo' using errcode='42501';
  end if;
  if v_name='' then raise exception 'Informe o nome da empresa'; end if;
  if length(v_name)>120 then raise exception 'O nome da empresa deve ter até 120 caracteres'; end if;
  if v_cnpj is not null and v_cnpj !~ '^[0-9A-Z]{12}[0-9]{2}$' then raise exception 'CNPJ inválido'; end if;
  if exists(select 1 from public.mei_time_clients t
    where t.company_id=p_company and lower(t.name)=lower(v_name) and t.id is distinct from p_client) then
    raise exception 'Já existe uma empresa com este nome';
  end if;
  if exists(select 1 from unnest(v_users) x(uid) where not public.mei_time_eligible(p_company, x.uid)
    and not exists(select 1 from public.mei_time_client_users u where u.client_id=p_client and u.user_id=x.uid)) then
    raise exception 'Há um usuário que não pode usar o controle de tempo';
  end if;
  if p_client is null then
    insert into public.mei_time_clients(company_id, name, cnpj, active, updated_by)
    values(p_company, v_name, v_cnpj, coalesce(p_active,true), auth.uid()) returning id into v_id;
  else
    update public.mei_time_clients set name=v_name, cnpj=v_cnpj, active=coalesce(p_active,true),
      updated_by=auth.uid(), updated_at=now()
      where id=p_client and company_id=p_company returning id into v_id;
    if v_id is null then raise exception 'Empresa atendida não encontrada'; end if;
  end if;
  delete from public.mei_time_client_users where client_id=v_id and not (user_id=any(v_users));
  insert into public.mei_time_client_users(client_id, user_id)
    select distinct v_id, x.uid from unnest(v_users) x(uid) on conflict do nothing;
  perform public.mei_audit(case when p_client is null then 'time_client_created' else 'time_client_updated' end,
    'time_client', v_id::text, jsonb_build_object('company_id', p_company, 'name', v_name, 'cnpj', v_cnpj,
      'active', coalesce(p_active,true), 'users', to_jsonb(v_users)));
  return v_id;
end $$;

-- Situação do próprio usuário, agora com as empresas que ele pode escolher ao iniciar.
create or replace function public.mei_time_status()
returns jsonb language sql stable security definer set search_path='' as $$
  with setting as (
    select t.company_id from public.mei_time_settings t
    where t.user_id=auth.uid() and t.enabled and public.mei_time_eligible(t.company_id, t.user_id)
    order by t.updated_at limit 1
  )
  select jsonb_build_object(
    'enabled', exists(select 1 from setting),
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.id is not null, lower(o.name))
      from (
        select null::uuid id, c.name from public.mei_companies c join setting on setting.company_id=c.id
        union all
        select t.id, t.name from public.mei_time_clients t
          join setting on setting.company_id=t.company_id
          join public.mei_time_client_users u on u.client_id=t.id and u.user_id=auth.uid()
          where t.active
      ) o), '[]'::jsonb),
    'open', (select jsonb_build_object('id', s.id, 'started_at', s.started_at, 'paused_at', s.paused_at,
        'worked_seconds', public.mei_time_worked_seconds(s), 'client_id', s.client_id,
        'company_name', coalesce((select t.name from public.mei_time_clients t where t.id=s.client_id),
        (select c.name from public.mei_companies c where c.id=s.company_id)))
      from public.mei_time_sessions s
      where s.user_id=auth.uid() and s.ended_at is null and not s.is_voided));
$$;

-- As três funções abaixo mudam de assinatura. Os novos parâmetros têm padrão, então a v44 continua funcionando.
drop function public.mei_time_action(text);
create function public.mei_time_action(p_action text, p_client uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.mei_time_sessions; v_company uuid;
begin
  if auth.uid() is null then raise exception 'Sessão inválida' using errcode='42501'; end if;
  if p_action is null or p_action not in ('start','pause','resume','stop') then raise exception 'Ação inválida'; end if;
  perform pg_advisory_xact_lock(hashtextextended('time-session:'||auth.uid()::text, 0));
  select * into s from public.mei_time_sessions
    where user_id=auth.uid() and ended_at is null and not is_voided for update;

  if p_action='start' then
    if s.id is not null then raise exception 'Já existe uma contagem em andamento'; end if;
    select t.company_id into v_company from public.mei_time_settings t
      where t.user_id=auth.uid() and t.enabled and public.mei_time_eligible(t.company_id, t.user_id)
      order by t.updated_at limit 1;
    if v_company is null then raise exception 'O controle de tempo não está ligado para este usuário' using errcode='42501'; end if;
    if p_client is not null and not exists(
      select 1 from public.mei_time_clients t join public.mei_time_client_users u on u.client_id=t.id
      where t.id=p_client and t.company_id=v_company and t.active and u.user_id=auth.uid()
    ) then raise exception 'Você não está vinculado a esta empresa' using errcode='42501'; end if;
    insert into public.mei_time_sessions(company_id, user_id, client_id)
    values(v_company, auth.uid(), p_client) returning * into s;
  else
    if s.id is null then raise exception 'Não há contagem em andamento'; end if;
    if p_action='pause' then
      if s.paused_at is not null then raise exception 'A contagem já está pausada'; end if;
      update public.mei_time_sessions set paused_at=now() where id=s.id returning * into s;
    else
      if p_action='resume' and s.paused_at is null then raise exception 'A contagem não está pausada'; end if;
      -- Arredonda a pausa para cima, para não contar pausa como trabalho.
      update public.mei_time_sessions set
        paused_seconds=paused_seconds+case when paused_at is null then 0
          else ceil(extract(epoch from now()-paused_at))::integer end,
        paused_at=null,
        ended_at=case when p_action='stop' then now() end
        where id=s.id returning * into s;
    end if;
  end if;
  perform public.mei_audit('time_'||p_action, 'time_session', s.id::text, jsonb_build_object('server_time', now()));
  return public.mei_time_status();
end $$;

drop function public.mei_time_adjust(uuid,timestamptz,timestamptz,text,boolean);
create function public.mei_time_adjust(p_session uuid, p_started_at timestamptz, p_ended_at timestamptz,
  p_reason text, p_void boolean default false, p_change_client boolean default false, p_client uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare s public.mei_time_sessions; old_row jsonb; v_paused integer;
begin
  select * into s from public.mei_time_sessions where id=p_session for update;
  if s.id is null or not public.mei_is_company_user(s.company_id) then
    raise exception 'Período não encontrado para esta empresa' using errcode='42501';
  end if;
  if nullif(trim(p_reason),'') is null then raise exception 'Informe o motivo da correção'; end if;
  if s.is_voided then raise exception 'Este período já foi anulado'; end if;
  if p_change_client and p_client is not null and not exists(
    select 1 from public.mei_time_clients t where t.id=p_client and t.company_id=s.company_id
  ) then raise exception 'Empresa atendida não encontrada'; end if;
  old_row:=to_jsonb(s);
  if coalesce(p_void,false) then
    update public.mei_time_sessions set is_voided=true, ended_at=coalesce(ended_at,paused_at,now()), paused_at=null, adjusted_at=now(), adjusted_by=auth.uid(),
      adjustment_reason=trim(p_reason) where id=s.id returning * into s;
  else
    if p_started_at is null or p_ended_at is null then raise exception 'Informe o início e o fim'; end if;
    if p_ended_at<=p_started_at then raise exception 'O fim deve ser posterior ao início'; end if;
    if p_ended_at>now() then raise exception 'O fim não pode estar no futuro'; end if;
    v_paused:=s.paused_seconds+case when s.paused_at is not null and p_ended_at>s.paused_at
      then ceil(extract(epoch from p_ended_at-s.paused_at))::integer else 0 end;
    if v_paused>=extract(epoch from p_ended_at-p_started_at) then
      raise exception 'As pausas registradas (% min) não cabem nesse intervalo', ceil(v_paused/60.0);
    end if;
    update public.mei_time_sessions set started_at=p_started_at, ended_at=p_ended_at, paused_at=null,
      client_id=case when p_change_client then p_client else client_id end,
      paused_seconds=v_paused, adjusted_at=now(), adjusted_by=auth.uid(), adjustment_reason=trim(p_reason)
      where id=s.id returning * into s;
  end if;
  perform public.mei_audit(case when p_void then 'time_session_voided' else 'time_session_adjusted' end,
    'time_session', s.id::text, jsonb_build_object('reason', trim(p_reason), 'before', old_row, 'after', to_jsonb(s)));
end $$;

-- As notas lançadas no ERP são da Empresa principal: não entram em períodos de outra empresa.
drop function public.mei_time_list(date,date,uuid);
create function public.mei_time_list(p_from date, p_to date, p_company uuid default null)
returns table(id uuid, user_id uuid, user_name text, started_at timestamptz, ended_at timestamptz,
  paused_at timestamptz, paused_seconds integer, worked_seconds integer, is_voided boolean,
  adjusted_at timestamptz, adjustment_reason text, notes jsonb,
  client_id uuid, company_name text)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Sessão inválida' using errcode='42501'; end if;
  if p_company is not null and not public.mei_is_company_user(p_company) then
    raise exception 'Empresa não autorizada' using errcode='42501';
  end if;
  return query
    select s.id, s.user_id, p.name, s.started_at, s.ended_at, s.paused_at, s.paused_seconds,
      public.mei_time_worked_seconds(s), s.is_voided, s.adjusted_at, s.adjustment_reason,
      coalesce((select jsonb_agg(jsonb_build_object('closure_id', e.closure_id, 'number',
          (select i.invoice_number from public.mei_invoices i where i.closure_id=e.closure_id limit 1)) order by e.posted_at)
        from public.mei_erp_postings e join public.mei_closures c on c.id=e.closure_id
        where e.posted_by=s.user_id and c.company_id=s.company_id and not s.is_voided and s.client_id is null
          and e.posted_at>=s.started_at and e.posted_at<=coalesce(s.ended_at, now())), '[]'::jsonb),
      s.client_id, coalesce((select t.name from public.mei_time_clients t where t.id=s.client_id),
        (select c.name from public.mei_companies c where c.id=s.company_id))
    from public.mei_time_sessions s join public.mei_profiles p on p.id=s.user_id
    where s.started_at>=(p_from::timestamp at time zone 'America/Sao_Paulo')
      and s.started_at<((p_to+1)::timestamp at time zone 'America/Sao_Paulo')
      and case when p_company is null then s.user_id=auth.uid() else s.company_id=p_company end
    order by s.started_at desc;
end $$;

revoke execute on function public.mei_time_client_list(uuid), public.mei_time_save_client(uuid,uuid,text,text,boolean,uuid[]),
  public.mei_time_action(text,uuid), public.mei_time_adjust(uuid,timestamptz,timestamptz,text,boolean,boolean,uuid),
  public.mei_time_list(date,date,uuid) from public, anon;
grant execute on function public.mei_time_client_list(uuid), public.mei_time_save_client(uuid,uuid,text,text,boolean,uuid[]),
  public.mei_time_action(text,uuid), public.mei_time_adjust(uuid,timestamptz,timestamptz,text,boolean,boolean,uuid),
  public.mei_time_list(date,date,uuid) to authenticated;
