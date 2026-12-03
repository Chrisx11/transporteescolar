-- Caixa de entrada do aluno (tela Notificações): lidas e não lidas, marcar como lida e limpar.
-- Limpar só esconde da caixa (oculta_em): o registro do aviso continua guardado.

alter table public.notificacoes add column if not exists oculta_em timestamptz;

create index if not exists notificacoes_caixa_idx on public.notificacoes (usuario_id, criado_em desc) where oculta_em is null;

create or replace function public.marcar_aviso_lido(p_id bigint)
returns void
language sql
security definer
set search_path = public
as $$
  update public.notificacoes set lida_em = public.agora()
   where id = p_id and usuario_id = auth.uid() and lida_em is null;
$$;

create or replace function public.limpar_avisos()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_qtd int;
begin
  update public.notificacoes
     set oculta_em = public.agora(), lida_em = coalesce(lida_em, public.agora())
   where usuario_id = auth.uid() and oculta_em is null;
  get diagnostics v_qtd = row_count;
  return v_qtd;
end;
$$;

revoke all on function public.marcar_aviso_lido(bigint) from public, anon;
revoke all on function public.limpar_avisos() from public, anon;
grant execute on function public.marcar_aviso_lido(bigint) to authenticated;
grant execute on function public.limpar_avisos() to authenticated;
