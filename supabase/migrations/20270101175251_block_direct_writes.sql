-- v50: contrato, preço, lançamento, fechamento e NFSe só mudam pelas funções auditadas.
-- Aplicar DEPOIS do frontend v50: o v49 cria contrato e preço de peça gravando direto na tabela.
-- A policy contracts_company_write também dava leitura; contracts_read já cobre a Empresa.
drop policy contracts_company_write on public.mei_contracts;
drop policy piece_rates_company_write on public.mei_piece_rates;
drop policy closures_company_update on public.mei_closures;
drop policy invoices_company_update on public.mei_invoices;
drop policy invoices_mei_insert on public.mei_invoices;
drop policy invoice_sequence_alerts_company_update on public.mei_invoice_sequence_alerts;
revoke insert,update,delete,truncate on
  public.mei_contracts,public.mei_piece_rates,public.mei_hour_entries,public.mei_piece_entries,
  public.mei_closures,public.mei_invoices,public.mei_invoice_sequence_alerts,public.mei_audit_events
from anon,authenticated;
