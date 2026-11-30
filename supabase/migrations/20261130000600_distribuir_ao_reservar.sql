-- =====================================================================
-- Distribuição automática enquanto o prazo está aberto.
-- Se a viagem já tem ônibus escolhido, cada reserva nova (ou cancelada, ou
-- com troca de ponto) redistribui os alunos nos ônibus, agrupando por ponto.
-- Com o prazo aberto ninguém é avisado (alocar_viagem_interno só avisa depois
-- do fechamento); o "Seu ônibus" continua saindo quando o prazo fecha.
-- =====================================================================

create or replace function public.redistribuir_ao_reservar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_viagem uuid;
begin
  for v_viagem in
    select distinct x from unnest(array[
      case when tg_op <> 'DELETE' then new.viagem_dia_id end,
      case when tg_op <> 'INSERT' then old.viagem_dia_id end]) as x
    where x is not null
  loop
    if exists (select 1 from public.viagens_dia where id = v_viagem and status = 'agendada')
       and exists (select 1 from public.viagem_dia_onibus where viagem_dia_id = v_viagem) then
      perform public.alocar_viagem_interno(v_viagem);
    end if;
  end loop;
  return null;
end;
$$;

drop trigger if exists reservas_redistribuir on public.reservas;
create trigger reservas_redistribuir
  after insert or update of status, ponto_id, viagem_dia_id or delete on public.reservas
  for each row execute function public.redistribuir_ao_reservar();
