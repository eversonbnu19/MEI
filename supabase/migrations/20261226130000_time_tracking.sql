-- v44: controle de tempo por período, somente para análise. Não altera horas pagas, fechamentos nem valores.
create table public.mei_time_settings (
  company_id uuid not null references public.mei_companies(id) on delete cascade,
  user_id uuid not null references public.mei_profiles(id) on delete cascade,
  enabled boolean not null default false,
  updated_by uuid not null references public.mei_profiles(id),
  updated_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

create table public.mei_time_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.mei_companies(id) on delete cascade,
  user_id uuid not null references public.mei_profiles(id),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  paused_at timestamptz,
  paused_seconds integer not null default 0 check (paused_seconds >= 0),
  is_voided boolean not null default false,
  adjusted_at timestamptz,
  adjusted_by uuid references public.mei_profiles(id),
  adjustment_reason text,
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at > started_at),
  check (ended_at is null or paused_at is null)
);

create unique index mei_time_sessions_one_open on public.mei_time_sessions(user_id) where ended_at is null and not is_voided;
create index mei_time_sessions_company_start on public.mei_time_sessions(company_id, started_at);

-- Sem políticas: leitura e escrita passam somente pelas funções abaixo.
alter table public.mei_time_settings enable row level security;
alter table public.mei_time_sessions enable row level security;
revoke all on public.mei_time_settings, public.mei_time_sessions from anon, authenticated;

create function public.mei_time_worked_seconds(s public.mei_time_sessions)
returns integer language sql stable set search_path='' as $$
  select greatest(0, floor(extract(epoch from coalesce(s.ended_at, s.paused_at, now()) - s.started_at))::integer - s.paused_seconds);
$$;

create function public.mei_time_is_owner(p_company uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.mei_email_owners o
    join public.mei_profiles p on p.id=o.user_id and p.role='company'
    where o.company_id=p_company and o.user_id=auth.uid());
$$;

-- Auditoria sempre pode ser medida. MEI precisa de contrato ativo por peça; por hora já registra entrada e saída.
create function public.mei_time_eligible(p_company uuid, p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.mei_company_auditors a where a.company_id=p_company and a.user_id=p_user)
    or (exists(select 1 from public.mei_company_meis m where m.company_id=p_company and m.user_id=p_user)
      and exists(select 1 from public.mei_contracts c
        where c.company_id=p_company and c.mei_id=p_user and c.model='piece' and c.status='active'));
$$;

create function public.mei_time_people(p_company uuid)
returns table(user_id uuid, name text, email text, role text, eligible boolean, enabled boolean)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.mei_time_is_owner(p_company) then
    raise exception 'Somente a Empresa principal pode configurar o controle de tempo' using errcode='42501';
  end if;
  return query
    select p.id, p.name, p.email, p.role, public.mei_time_eligible(p_company, p.id), coalesce(s.enabled, false)
    from public.mei_profiles p
    left join public.mei_time_settings s on s.company_id=p_company and s.user_id=p.id
    where exists(select 1 from public.mei_company_auditors a where a.company_id=p_company and a.user_id=p.id)
       or exists(select 1 from public.mei_company_meis m where m.company_id=p_company and m.user_id=p.id)
    order by p.role, p.name;
end $$;

create function public.mei_time_set_enabled(p_company uuid, p_user uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.mei_time_is_owner(p_company) then
    raise exception 'Somente a Empresa principal pode configurar o controle de tempo' using errcode='42501';
  end if;
  if p_enabled is null then raise exception 'Informe se o controle fica ligado ou desligado'; end if;
  if p_enabled and not public.mei_time_eligible(p_company, p_user) then
    raise exception 'Este usuário não pode usar o controle de tempo';
  end if;
  if not p_enabled and not exists(
    select 1 from public.mei_time_settings where company_id=p_company and user_id=p_user
  ) then return; end if;
  insert into public.mei_time_settings(company_id, user_id, enabled, updated_by)
  values(p_company, p_user, p_enabled, auth.uid())
  on conflict(company_id, user_id) do update
    set enabled=excluded.enabled, updated_by=excluded.updated_by, updated_at=now();
  perform public.mei_audit(case when p_enabled then 'time_tracking_enabled' else 'time_tracking_disabled' end,
    'time_setting', p_user::text, jsonb_build_object('company_id', p_company));
end $$;

-- Situação do próprio usuário: controle ligado e período aberto, se houver.
create function public.mei_time_status()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'enabled', exists(select 1 from public.mei_time_settings s
      where s.user_id=auth.uid() and s.enabled and public.mei_time_eligible(s.company_id, s.user_id)),
    'open', (select jsonb_build_object('id', s.id, 'started_at', s.started_at, 'paused_at', s.paused_at,
        'worked_seconds', public.mei_time_worked_seconds(s))
      from public.mei_time_sessions s
      where s.user_id=auth.uid() and s.ended_at is null and not s.is_voided));
$$;

create function public.mei_time_action(p_action text)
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
    insert into public.mei_time_sessions(company_id, user_id) values(v_company, auth.uid()) returning * into s;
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

-- A Empresa corrige início e fim, inclusive de contagem esquecida aberta, ou anula o período.
create function public.mei_time_adjust(p_session uuid, p_started_at timestamptz, p_ended_at timestamptz,
  p_reason text, p_void boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare s public.mei_time_sessions; old_row jsonb; v_paused integer;
begin
  select * into s from public.mei_time_sessions where id=p_session for update;
  if s.id is null or not public.mei_is_company_user(s.company_id) then
    raise exception 'Período não encontrado para esta empresa' using errcode='42501';
  end if;
  if nullif(trim(p_reason),'') is null then raise exception 'Informe o motivo da correção'; end if;
  if s.is_voided then raise exception 'Este período já foi anulado'; end if;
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
      paused_seconds=v_paused, adjusted_at=now(), adjusted_by=auth.uid(), adjustment_reason=trim(p_reason)
      where id=s.id returning * into s;
  end if;
  perform public.mei_audit(case when p_void then 'time_session_voided' else 'time_session_adjusted' end,
    'time_session', s.id::text, jsonb_build_object('reason', trim(p_reason), 'before', old_row, 'after', to_jsonb(s)));
end $$;

-- Com p_company: visão da Empresa. Sem p_company: somente os períodos do próprio usuário.
create function public.mei_time_list(p_from date, p_to date, p_company uuid default null)
returns table(id uuid, user_id uuid, user_name text, started_at timestamptz, ended_at timestamptz,
  paused_at timestamptz, paused_seconds integer, worked_seconds integer, is_voided boolean,
  adjusted_at timestamptz, adjustment_reason text, notes jsonb)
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
        where e.posted_by=s.user_id and c.company_id=s.company_id and not s.is_voided
          and e.posted_at>=s.started_at and e.posted_at<=coalesce(s.ended_at, now())), '[]'::jsonb)
    from public.mei_time_sessions s join public.mei_profiles p on p.id=s.user_id
    where s.started_at>=(p_from::timestamp at time zone 'America/Sao_Paulo')
      and s.started_at<((p_to+1)::timestamp at time zone 'America/Sao_Paulo')
      and case when p_company is null then s.user_id=auth.uid() else s.company_id=p_company end
    order by s.started_at desc;
end $$;

revoke execute on function public.mei_time_worked_seconds(public.mei_time_sessions), public.mei_time_is_owner(uuid),
  public.mei_time_eligible(uuid,uuid) from public, anon, authenticated;
revoke execute on function public.mei_time_people(uuid), public.mei_time_set_enabled(uuid,uuid,boolean),
  public.mei_time_status(), public.mei_time_action(text),
  public.mei_time_adjust(uuid,timestamptz,timestamptz,text,boolean), public.mei_time_list(date,date,uuid) from public, anon;
grant execute on function public.mei_time_people(uuid), public.mei_time_set_enabled(uuid,uuid,boolean),
  public.mei_time_status(), public.mei_time_action(text),
  public.mei_time_adjust(uuid,timestamptz,timestamptz,text,boolean), public.mei_time_list(date,date,uuid) to authenticated;
