-- v51: nome, e-mail e CNPJ do perfil só mudam pela Empresa (funções mei-create-user e mei-manage-user).
-- Antes, cada pessoa podia gravar qualquer texto como e-mail direto na tabela.
drop policy profiles_update_self on public.mei_profiles;
revoke insert,update,delete,truncate on public.mei_profiles from anon,authenticated;
