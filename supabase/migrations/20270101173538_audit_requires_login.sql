-- v49: o histórico de auditoria só aceita registros de quem fez login.
-- As funções do banco que chamam mei_audit rodam como dona (postgres) e não são afetadas.
revoke execute on function public.mei_audit(text,text,text,jsonb) from public, anon;
grant execute on function public.mei_audit(text,text,text,jsonb) to authenticated, service_role;
