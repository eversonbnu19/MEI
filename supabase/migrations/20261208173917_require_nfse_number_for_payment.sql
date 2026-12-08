create function public.mei_check_payment_invoice_number()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' and old.status = new.status then
    return new;
  end if;

  -- Lock the invoice while checking the transition. Keep historical rows readable.
  perform 1
  from public.mei_invoices i
  where i.closure_id = new.id
    and btrim(i.invoice_number, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''
  for share;

  if not found then
    raise exception 'A NFSe precisa ter um número registrado para encaminhar o pagamento.'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

revoke execute on function public.mei_check_payment_invoice_number() from public, anon, authenticated;

create trigger mei_require_invoice_number_for_payment
before insert or update of status on public.mei_closures
for each row when (new.status = 'sent_to_payment')
execute function public.mei_check_payment_invoice_number();

update public.mei_email_defaults
set body = $template$Olá, {{nome_destino}}.

NFSe liberada para conferência final e lançamento no ERP.

**Contrato:** {{contrato_codigo}} — {{contrato_servico}}
**Período:** {{periodo_inicio}} a {{periodo_fim}}
**Valor do fechamento:** {{valor_total}}
**NFSe:** {{numero_nfse}}

{{link_fechamento_nfse}}

Esta mensagem foi gerada automaticamente pelo sistema Gestão de Contratos.$template$
where event = 'sent_to_payment' and recipient_role = 'auditor';
