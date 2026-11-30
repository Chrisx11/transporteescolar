-- O Admin pode entrar por qualquer página de login e usar a área da SEMEDUC
-- ou da SEMTRANSP: nas regras do banco, ele passa onde a secretaria passa.
create or replace function public.eh_perfil(variadic p_perfis public.perfil[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    public.meu_perfil() = any (p_perfis)
    or (public.meu_perfil() = 'admin' and p_perfis && array['semeduc', 'semtransp']::public.perfil[]),
    false);
$$;
