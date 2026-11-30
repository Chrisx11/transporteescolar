-- =====================================================================
-- Juntar viagens do mesmo horário (ex.: as idas das 17:00 de Itaperuna
-- quando há poucos alunos em cada uma).
--
-- Depois que o prazo fecha, a SEMTRANSP escolhe a viagem que fica e traz
-- para ela os alunos das outras (mesmo dia, cidade e sentido, saída com até
-- 30 minutos de diferença). As reservas passam para a viagem que fica, os
-- ônibus das outras são liberados e elas ficam canceladas como "unidas"
-- (sem falta para ninguém). Os alunos são distribuídos nos ônibus e avisados.
-- =====================================================================

create or replace function public.juntar_viagens(p_destino uuid, p_origens uuid[])
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.viagens_dia;
  o public.viagens_dia;
  v_movidos int := 0;
  v_n int;
  v_id uuid;
begin
  perform public.exigir_operacao();
  if p_origens is null or coalesce(array_length(p_origens, 1), 0) = 0 then
    raise exception 'Escolha pelo menos uma viagem para juntar.' using errcode = 'P0001';
  end if;
  select * into d from public.viagens_dia where id = p_destino for update;
  if not found then raise exception 'Viagem não encontrada.' using errcode = 'P0001'; end if;
  if d.status <> 'prazo_fechado' then
    raise exception 'Só dá para juntar viagens depois que o prazo fecha e antes de a viagem começar.' using errcode = 'P0001';
  end if;

  foreach v_id in array p_origens loop
    continue when v_id = p_destino;
    select * into o from public.viagens_dia where id = v_id for update;
    if not found then raise exception 'Viagem não encontrada.' using errcode = 'P0001'; end if;
    if o.data <> d.data or o.cidade <> d.cidade or o.sentido <> d.sentido
       or abs(extract(epoch from (o.saida_em - d.saida_em))) > 30 * 60 then
      raise exception '"%" não é do mesmo dia, cidade, sentido e horário.', o.nome using errcode = 'P0001';
    end if;
    if o.status <> 'prazo_fechado' then
      raise exception '"%" já começou, foi encerrada ou cancelada.', o.nome using errcode = 'P0001';
    end if;
    if exists (select 1 from public.viagem_dia_onibus where viagem_dia_id = o.id and iniciada_em is not null) then
      raise exception '"%" já foi iniciada pelo motorista.', o.nome using errcode = 'P0001';
    end if;

    -- Avisa quem muda de viagem (o "Seu ônibus" vem logo depois, na distribuição).
    insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
    select r.aluno_id, 'viagem_unida', 'Sua viagem foi unida a outra',
           o.nome || ' (' || to_char(o.saida_em at time zone 'America/Sao_Paulo', 'HH24:MI') || ') vai junto com '
             || d.nome || '. Seu ponto de embarque continua o mesmo.',
           jsonb_build_object('viagem_dia_id', d.id, 'de', o.id)
      from public.reservas r
     where r.viagem_dia_id = o.id and r.status = 'ativa';

    update public.reservas
       set viagem_dia_id = d.id, viagem_dia_onibus_id = null
     where viagem_dia_id = o.id and status = 'ativa';
    get diagnostics v_n = row_count;
    v_movidos := v_movidos + v_n;

    -- Libera os ônibus da viagem que saiu e a marca como unida.
    delete from public.viagem_dia_onibus where viagem_dia_id = o.id;
    update public.viagens_dia
       set status = 'cancelada',
           ocorrencia_descricao = 'Unida à viagem "' || d.nome || '" (mesmo horário).'
     where id = o.id;
  end loop;

  perform public.alocar_viagem_interno(d.id);
  return v_movidos;
end;
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.juntar_viagens(uuid, uuid[]) from anon';
  end if;
end;
$$;
