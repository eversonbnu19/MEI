-- v47: logo por empresa para o relatório de tempo. client_id nulo é a Empresa principal.
create table public.mei_time_logos (
  company_id uuid not null references public.mei_companies(id) on delete cascade,
  client_id uuid references public.mei_time_clients(id) on delete cascade,
  logo text not null check (length(logo) <= 300000 and logo ~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$'),
  updated_by uuid not null references public.mei_profiles(id),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (company_id, client_id)
);

-- Sem políticas: leitura e escrita passam somente pelas funções abaixo.
alter table public.mei_time_logos enable row level security;
revoke all on public.mei_time_logos from anon, authenticated;

-- A Empresa vê todas. As demais pessoas veem a da Empresa principal e a das empresas que atendem ou já atenderam.
create function public.mei_time_logo_list(p_company uuid)
returns table(client_id uuid, logo text)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.mei_user_in_company(auth.uid(), p_company) then
    raise exception 'Empresa não autorizada' using errcode='42501';
  end if;
  return query
    select l.client_id, l.logo from public.mei_time_logos l
    where l.company_id=p_company and (l.client_id is null or public.mei_is_company_user(p_company)
      or exists(select 1 from public.mei_time_client_users u where u.client_id=l.client_id and u.user_id=auth.uid())
      or exists(select 1 from public.mei_time_sessions s where s.client_id=l.client_id and s.user_id=auth.uid()));
end $$;

-- p_logo nulo remove a logo.
create function public.mei_time_set_logo(p_company uuid, p_client uuid, p_logo text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.mei_time_is_owner(p_company) then
    raise exception 'Somente a Empresa principal pode configurar o controle de tempo' using errcode='42501';
  end if;
  if p_client is not null and not exists(
    select 1 from public.mei_time_clients t where t.id=p_client and t.company_id=p_company
  ) then raise exception 'Empresa atendida não encontrada'; end if;
  if p_logo is null then
    delete from public.mei_time_logos where company_id=p_company and client_id is not distinct from p_client;
  else
    if length(p_logo)>300000 or p_logo !~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$' then raise exception 'Imagem inválida'; end if;
    insert into public.mei_time_logos(company_id, client_id, logo, updated_by)
    values(p_company, p_client, p_logo, auth.uid())
    on conflict(company_id, client_id) do update
      set logo=excluded.logo, updated_by=excluded.updated_by, updated_at=now();
  end if;
  perform public.mei_audit(case when p_logo is null then 'time_logo_removed' else 'time_logo_saved' end,
    'time_logo', coalesce(p_client, p_company)::text, jsonb_build_object('company_id', p_company));
end $$;

revoke execute on function public.mei_time_logo_list(uuid), public.mei_time_set_logo(uuid,uuid,text) from public, anon;
grant execute on function public.mei_time_logo_list(uuid), public.mei_time_set_logo(uuid,uuid,text) to authenticated;
