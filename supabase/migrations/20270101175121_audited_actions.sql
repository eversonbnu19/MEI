-- v50: ações da Empresa com auditoria no banco, saída esquecida e fechamento sem sobreposição.
-- Aplicar ANTES do frontend v50. O v49 continua funcionando com esta migração.

-- O lançamento em aberto precisa aparecer para o MEI mesmo depois da virada do mês.
drop policy hour_read on public.mei_hour_entries;
create policy hour_read on public.mei_hour_entries for select to authenticated using (
  (mei_id=auth.uid() and closure_id is null and (
    ended_at is null
    or date_trunc('month',started_at at time zone 'America/Sao_Paulo')=date_trunc('month',now() at time zone 'America/Sao_Paulo')))
  or exists (select 1 from public.mei_contracts c where c.id=mei_hour_entries.contract_id
    and (public.mei_is_company_user(c.company_id) or public.mei_is_company_auditor(c.company_id)))
);

create function public.mei_create_contract(
  p_company uuid,p_mei uuid,p_code text,p_model text,p_service text,p_start date,p_end date,p_hour_rate numeric
) returns public.mei_contracts language plpgsql security definer set search_path=public as $$
declare c public.mei_contracts;
begin
  if not public.mei_is_company_user(p_company) then raise exception 'Empresa não autorizada.'; end if;
  if not exists(select 1 from public.mei_company_meis where company_id=p_company and user_id=p_mei) then raise exception 'Selecione um MEI ativo desta empresa.'; end if;
  if nullif(btrim(p_code),'') is null or nullif(btrim(p_service),'') is null then raise exception 'Informe o código e o serviço do contrato.'; end if;
  if p_model is null or p_model not in ('hour','piece') then raise exception 'Modelo de contrato inválido.'; end if;
  if p_start is null then raise exception 'Informe a data de início.'; end if;
  if p_end<p_start then raise exception 'A data final não pode ser anterior ao início.'; end if;
  if coalesce(p_hour_rate,0)<0 or (p_model='hour' and coalesce(p_hour_rate,0)=0) then raise exception 'Informe um valor por hora maior que zero.'; end if;
  begin
    insert into public.mei_contracts(company_id,mei_id,code,model,service,start_date,end_date,hour_rate,created_by)
    values(p_company,p_mei,btrim(p_code),p_model,btrim(p_service),p_start,p_end,coalesce(p_hour_rate,0),auth.uid()) returning * into c;
  exception when unique_violation then raise exception 'Já existe um contrato com este código.';
  end;
  perform public.mei_audit('contract_created','contract',c.id::text,jsonb_build_object('code',c.code,'model',c.model,'hour_rate',c.hour_rate,'start_date',c.start_date,'end_date',c.end_date));
  return c;
end $$;

create function public.mei_add_piece_rate(p_contract uuid,p_piece_name text,p_unit_rate numeric)
returns public.mei_piece_rates language plpgsql security definer set search_path=public as $$
declare r public.mei_piece_rates;
begin
  if not exists(select 1 from public.mei_contracts c where c.id=p_contract and c.model='piece' and public.mei_is_company_user(c.company_id)) then
    raise exception 'Contrato por peça não autorizado.';
  end if;
  if nullif(btrim(p_piece_name),'') is null or p_unit_rate is null or p_unit_rate<=0 or p_unit_rate='NaN'::numeric then
    raise exception 'Informe o nome da peça e um valor maior que zero.';
  end if;
  insert into public.mei_piece_rates(contract_id,piece_name,unit_rate) values(p_contract,btrim(p_piece_name),p_unit_rate) returning * into r;
  perform public.mei_audit('piece_rate_created','piece_rate',r.id::text,jsonb_build_object('contract_id',p_contract,'piece',r.piece_name,'unit_rate',r.unit_rate));
  return r;
end $$;

create or replace function public.mei_cancel_contract(p_contract uuid,p_cancel_date date,p_reason text)
returns public.mei_contracts language plpgsql security definer set search_path=public as $$
declare c public.mei_contracts;
begin
  if auth.uid() is null then raise exception 'Sessao invalida.'; end if;
  if p_cancel_date is null then raise exception 'Informe a data do cancelamento.'; end if;
  if nullif(btrim(p_reason),'') is null then raise exception 'Informe o motivo do cancelamento.'; end if;
  select * into c from public.mei_contracts where id=p_contract and public.mei_is_company_user(company_id) for update;
  if c.id is null then raise exception 'Contrato nao encontrado para esta empresa.'; end if;
  if c.status='cancelled' then raise exception 'Contrato ja cancelado.'; end if;
  if p_cancel_date<c.start_date then raise exception 'A data de cancelamento nao pode ser anterior ao inicio do contrato.'; end if;
  update public.mei_contracts set status='cancelled',cancelled_at=p_cancel_date,cancellation_reason=btrim(p_reason)
   where id=c.id returning * into c;
  perform public.mei_audit('contract_cancelled','contract',c.id::text,jsonb_build_object('code',c.code,'cancel_date',p_cancel_date,'reason',c.cancellation_reason));
  return c;
end $$;

-- Um lançamento novo dentro de período fechado nunca mais poderia ser fechado.
-- A trava no contrato evita corrida com mei_close_period.
create function public.mei_require_open_day(p_contract uuid,p_day date)
returns void language plpgsql security definer set search_path=public as $$
begin
  perform 1 from public.mei_contracts where id=p_contract for update;
  if exists(select 1 from public.mei_closures where contract_id=p_contract and p_day between period_start and period_end) then
    raise exception 'O dia % já pertence a um período fechado. Use uma data ainda aberta.',to_char(p_day,'DD/MM/YYYY');
  end if;
end $$;

-- Saída esquecida: a Empresa encerra com motivo, em até 24 horas da entrada.
create function public.mei_company_end_hour(p_entry uuid,p_ended_at timestamptz,p_reason text)
returns public.mei_hour_entries language plpgsql security definer set search_path=public as $$
declare e public.mei_hour_entries;
begin
  if nullif(btrim(p_reason),'') is null then raise exception 'Informe o motivo.'; end if;
  select h.* into e from public.mei_hour_entries h join public.mei_contracts c on c.id=h.contract_id
   where h.id=p_entry and public.mei_is_company_user(c.company_id);
  if e.id is null then raise exception 'Lançamento não autorizado para esta empresa.'; end if;
  if p_ended_at is null or p_ended_at<=e.started_at then raise exception 'A saída deve ser posterior à entrada.'; end if;
  if p_ended_at>now() then raise exception 'A saída não pode estar no futuro.'; end if;
  if p_ended_at>e.started_at+interval '24 hours' then raise exception 'A saída deve ocorrer em até 24 horas da entrada.'; end if;
  perform public.mei_require_open_day(e.contract_id,(p_ended_at at time zone 'America/Sao_Paulo')::date);
  update public.mei_hour_entries set ended_at=p_ended_at,adjusted_at=now(),adjustment_reason=btrim(p_reason),adjusted_by=auth.uid()
   where id=e.id and ended_at is null returning * into e;
  if not found then raise exception 'Este lançamento já foi encerrado.'; end if;
  perform public.mei_audit('hour_entry_ended_by_company','hour_entry',e.id::text,jsonb_build_object('reason',btrim(p_reason),'started_at',e.started_at,'ended_at',e.ended_at,'minutes_worked',e.minutes_worked,'total_value',e.total_value));
  return e;
end $$;

create or replace function public.mei_company_add_hour_entry(
  p_contract uuid,p_started_at timestamptz,p_ended_at timestamptz,p_reason text
) returns void language plpgsql security definer set search_path=public as $$
declare v_contract public.mei_contracts%rowtype; v_entry public.mei_hour_entries;
begin
  if auth.uid() is null then raise exception 'Sessão inválida'; end if;
  select * into v_contract from public.mei_contracts where id=p_contract;
  if v_contract.id is null or not public.mei_is_company_user(v_contract.company_id) then raise exception 'Contrato não autorizado'; end if;
  if p_reason is null or btrim(p_reason)='' or p_ended_at is null or p_started_at is null or p_ended_at<=p_started_at then raise exception 'Informe horários válidos e motivo'; end if;
  perform public.mei_require_open_day(p_contract,(p_ended_at at time zone 'America/Sao_Paulo')::date);
  insert into public.mei_hour_entries(contract_id,mei_id,started_at,ended_at,start_hour_rate,adjustment_reason,adjusted_at,adjusted_by,entry_origin)
  values(p_contract,v_contract.mei_id,p_started_at,p_ended_at,v_contract.hour_rate,trim(p_reason),now(),auth.uid(),'manual') returning * into v_entry;
  perform public.mei_audit('hour_entry_added','hour_entry',v_entry.id::text,jsonb_build_object('origin','manual','reason',trim(p_reason),'entry',jsonb_build_object('started_at',v_entry.started_at,'ended_at',v_entry.ended_at,'minutes_worked',v_entry.minutes_worked,'total_value',v_entry.total_value)));
end $$;

create or replace function public.mei_company_add_piece_entry(
  p_contract uuid,p_piece_rate uuid,p_lot text,p_quantity numeric,p_produced_at timestamptz,p_reason text
) returns void language plpgsql security definer set search_path=public as $$
declare v_contract public.mei_contracts%rowtype; v_rate public.mei_piece_rates%rowtype; v_entry public.mei_piece_entries;
begin
  if auth.uid() is null then raise exception 'Sessão inválida'; end if;
  select * into v_contract from public.mei_contracts where id=p_contract;
  select * into v_rate from public.mei_piece_rates where id=p_piece_rate and contract_id=p_contract and active=true;
  if v_contract.id is null or v_rate.id is null or not public.mei_is_company_user(v_contract.company_id) then raise exception 'Contrato ou peça não autorizada'; end if;
  if p_reason is null or btrim(p_reason)='' or coalesce(btrim(p_lot),'')='' or p_quantity<=0 then raise exception 'Informe lote, quantidade e motivo'; end if;
  perform public.mei_require_open_day(p_contract,(p_produced_at at time zone 'America/Sao_Paulo')::date);
  insert into public.mei_piece_entries(contract_id,mei_id,piece_rate_id,piece_name,lot_number,quantity,unit_rate,produced_at,adjustment_reason,adjusted_at,adjusted_by,entry_origin)
  values(p_contract,v_contract.mei_id,v_rate.id,v_rate.piece_name,trim(p_lot),p_quantity,v_rate.unit_rate,p_produced_at,trim(p_reason),now(),auth.uid(),'manual') returning * into v_entry;
  perform public.mei_audit('piece_entry_added','piece_entry',v_entry.id::text,jsonb_build_object('origin','manual','reason',trim(p_reason),'entry',jsonb_build_object('produced_at',v_entry.produced_at,'quantity',v_entry.quantity,'unit_rate',v_entry.unit_rate,'total_value',v_entry.total_value)));
end $$;

create or replace function public.mei_add_piece(p_contract uuid,p_piece_rate uuid,p_lot text,p_quantity numeric,p_session uuid default null)
returns public.mei_piece_entries language plpgsql security definer set search_path=public as $$
declare c public.mei_contracts; pr public.mei_piece_rates; e public.mei_piece_entries;
begin
  select * into c from public.mei_contracts where id=p_contract and mei_id=auth.uid() and model='piece' and status='active';
  if not found then raise exception 'Contrato não autorizado'; end if;
  select * into pr from public.mei_piece_rates where id=p_piece_rate and contract_id=c.id and active=true;
  if not found then raise exception 'Tipo de peça inválido'; end if;
  if nullif(trim(p_lot),'') is null then raise exception 'Lote obrigatório'; end if;
  perform public.mei_require_open_day(c.id,(now() at time zone 'America/Sao_Paulo')::date);
  insert into public.mei_piece_entries(contract_id,mei_id,piece_rate_id,piece_name,lot_number,quantity,unit_rate,session_id)
  values(c.id,auth.uid(),pr.id,pr.piece_name,trim(p_lot),p_quantity,pr.unit_rate,p_session) returning * into e;
  perform public.mei_audit('piece_registered','piece_entry',e.id::text,jsonb_build_object('lot',e.lot_number,'quantity',e.quantity,'piece',e.piece_name));
  return e;
end $$;

create or replace function public.mei_close_period(p_contract uuid,p_start date,p_end date)
returns public.mei_closures language plpgsql security definer set search_path=public as $$
declare c public.mei_contracts; cl public.mei_closures; n integer; th numeric:=0; tp numeric:=0; tv numeric:=0;
begin
  select * into c from public.mei_contracts where id=p_contract and public.mei_is_company_user(company_id) for update;
  if not found then raise exception 'Contrato nao autorizado'; end if;
  if p_start is null or p_end is null or p_end<p_start then raise exception 'Periodo invalido'; end if;
  if exists(select 1 from public.mei_closures x where x.contract_id=c.id and x.period_start<=p_end and x.period_end>=p_start) then
    raise exception 'Este período se sobrepõe a outro já fechado para o contrato.';
  end if;
  if exists(select 1 from public.mei_hour_entries where contract_id=c.id and ended_at is null and is_voided=false
      and (started_at at time zone 'America/Sao_Paulo')::date<=p_end) then
    raise exception 'Há lançamento sem saída até o fim do período. Encerre-o antes de fechar.';
  end if;
  insert into public.mei_closures(contract_id,company_id,mei_id,period_start,period_end,model,closed_by)
  values(c.id,c.company_id,c.mei_id,p_start,p_end,c.model,auth.uid()) returning * into cl;
  if c.model='hour' then
    update public.mei_hour_entries set closure_id=cl.id
     where contract_id=c.id and ended_at is not null and closure_id is null and is_voided=false
       and (ended_at at time zone 'America/Sao_Paulo')::date between p_start and p_end;
    get diagnostics n=row_count;
    select coalesce(sum(minutes_worked)/60.0,0),coalesce(sum(total_value),0) into th,tv from public.mei_hour_entries where closure_id=cl.id;
  else
    update public.mei_piece_entries set closure_id=cl.id
     where contract_id=c.id and closure_id is null and is_voided=false
       and (produced_at at time zone 'America/Sao_Paulo')::date between p_start and p_end;
    get diagnostics n=row_count;
    select coalesce(sum(quantity),0),coalesce(sum(total_value),0) into tp,tv from public.mei_piece_entries where closure_id=cl.id;
  end if;
  if n=0 then raise exception 'Não há lançamentos para fechar neste período.'; end if;
  update public.mei_closures set total_hours=round(th,2),total_pieces=tp,total_value=round(tv,2) where id=cl.id returning * into cl;
  perform public.mei_audit('closure_created','closure',cl.id::text,jsonb_build_object('period_start',p_start,'period_end',p_end,'total_value',cl.total_value));
  return cl;
end $$;

-- Nenhuma função privilegiada é chamada sem login.
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef and p.proname like 'mei\_%'
  loop
    -- Quem só tinha acesso por PUBLIC continua com ele depois do login.
    if has_function_privilege('authenticated',f,'execute') then execute format('grant execute on function %s to authenticated',f); end if;
    execute format('revoke execute on function %s from public,anon',f);
  end loop;
end $$;
-- Uso interno: outras funções e o gatilho de cadastro continuam funcionando.
revoke execute on function public.mei_recalc_closure(uuid) from authenticated;
revoke execute on function public.mei_handle_new_user() from authenticated;
revoke execute on function public.mei_require_open_day(uuid,date) from authenticated;
