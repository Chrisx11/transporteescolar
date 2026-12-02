-- =====================================================================
-- Dias com transporte de cada aluno (02/12/2026)
--
-- As planilhas do sistema antigo traziam os dias em que o aluno tem direito ao
-- transporte ("Seg, Ter, Qua"). Agora o cadastro do aluno guarda esses dias
-- (alunos.dias_semana; vazio = todos os dias em que a viagem opera):
--  * fora deles o aluno não reserva (a viagem nem aparece no app), a não ser com
--    exceção de data aprovada naquele sentido;
--  * a Educação marca os dias na ficha do aluno;
--  * o pedido de passe (planilha ou cadastro novo) leva os dias e a aprovação copia;
--  * os alunos já aprovados recebem os dias do pedido deles;
--  * a previsão de lotação só conta o aluno nos dias dele.
-- =====================================================================

alter table public.alunos add column if not exists dias_semana smallint[];
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'alunos_dias_semana_validos') then
    alter table public.alunos add constraint alunos_dias_semana_validos
      check (dias_semana is null or (dias_semana <@ '{1,2,3,4,5,6,7}'::smallint[] and cardinality(dias_semana) > 0));
  end if;
end;
$$;
comment on column public.alunos.dias_semana is 'Dias da semana com transporte (1 = segunda … 7 = domingo); nulo = todos.';

-- "Seg, Ter, Qua" → {1,2,3} (texto das planilhas e do cadastro). Sem nenhum dia reconhecido: nulo.
create or replace function public.dias_do_texto(p_texto text)
returns smallint[]
language sql
immutable
set search_path = public
as $$
  select nullif(array(
    select distinct d from (
      select case lower(left(translate(trim(x), 'ÁáÉéÍíÓóÚúÂâÊêÔôÃãÕõÇç', 'AaEeIiOoUuAaEeOoAaOoCc'), 3))
               when 'seg' then 1 when 'ter' then 2 when 'qua' then 3 when 'qui' then 4
               when 'sex' then 5 when 'sab' then 6 when 'dom' then 7 end::smallint as d
        from unnest(string_to_array(coalesce(p_texto, ''), ',')) as x) t
     where d is not null
     order by d), '{}');
$$;

-- Alunos já aprovados: os dias do pedido de passe deles.
update public.alunos a
   set dias_semana = public.dias_do_texto(p.dias)
  from public.pre_cadastros p
 where p.aluno_id = a.usuario_id and p.status = 'aprovado' and a.dias_semana is null
   and public.dias_do_texto(p.dias) is not null;

create or replace function public.mensagem_motivo(p_motivo text)
returns text
language sql
immutable
as $$
  select case p_motivo
    when 'cadastro_pendente' then 'Seu cadastro ainda está em análise pela Secretaria de Educação.'
    when 'cadastro_inativo' then 'Seu cadastro está inativo. Procure a Secretaria de Educação.'
    when 'matricula_sem_validade' then 'Sua matrícula ainda não foi conferida pela Secretaria de Educação.'
    when 'matricula_vencida' then 'Sua matrícula estará vencida nesta data. Envie um comprovante novo.'
    when 'fora_da_grade' then 'Esta viagem não está na sua grade para este dia.'
    when 'fora_dos_dias' then 'Você não tem transporte neste dia da semana. Para um dia diferente, peça uma troca de horário.'
    when 'sem_operacao' then 'Não há transporte nesta data (feriado ou recesso).'
    when 'sem_aula' then 'Não há aula na sua instituição nesta data.'
    when 'fora_do_semestre' then 'Esta data está fora do semestre letivo da sua instituição.'
    when 'nao_gerada' then 'Esta viagem ainda não está disponível.'
    when 'nao_reservavel' then 'Esta viagem não aceita reservas.'
    when 'viagem_cancelada' then 'Esta viagem foi cancelada.'
    when 'ainda_nao_abriu' then 'A reserva desta viagem ainda não abriu.'
    when 'prazo_encerrado' then 'O prazo para reservar ou cancelar já terminou.'
    when 'lotada' then 'Esta viagem está lotada.'
    else 'Não é possível reservar esta viagem.'
  end;
$$;

create or replace function public.motivo_bloqueio(p_aluno uuid, p_viagem uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  a public.alunos;
  v public.viagens_dia;
  g public.grade_semanal;
  v_na_grade boolean;
  v_na_rota boolean;
  v_instituicao uuid;
  v_capacidade int;
  v_reservas int;
  ex public.excecoes;
  v_exc uuid;
begin
  select * into a from public.alunos where usuario_id = p_aluno;
  if not found or a.situacao = 'pendente' then return 'cadastro_pendente'; end if;
  if a.situacao = 'inativo' then return 'cadastro_inativo'; end if;

  select * into v from public.viagens_dia where id = p_viagem;
  if not found then return 'nao_gerada'; end if;
  if v.sentido = 'deslocamento_vazio' then return 'nao_reservavel'; end if;

  if a.matricula_validade is null then return 'matricula_sem_validade'; end if;
  if a.matricula_validade < v.data then return 'matricula_vencida'; end if;

  select * into g from public.grade_semanal
   where aluno_id = p_aluno and dia_semana = public.dia_semana_iso(v.data);
  v_na_grade := found and v.viagem_modelo_id is not distinct from
       (case when v.sentido = 'ida' then g.viagem_ida_modelo_id else g.viagem_volta_modelo_id end);
  -- Volta: liberar um horário libera as voltas de todas as linhas daquele horário.
  v_na_rota := exists (select 1 from public.aluno_viagens where aluno_id = p_aluno and public.mesmo_horario(viagem_modelo_id, v.viagem_modelo_id));
  -- Exceção aprovada para a data: no sentido dela, só vale a viagem da exceção (RN19).
  select * into ex from public.excecoes where aluno_id = p_aluno and data = v.data and status = 'aprovada';
  if found then
    v_exc := case when v.sentido = 'ida' then ex.viagem_ida_modelo_id else ex.viagem_volta_modelo_id end;
    if v_exc is not null then
      if not public.mesmo_horario(v.viagem_modelo_id, v_exc) then return 'fora_da_grade'; end if;
      v_na_rota := true;
      v_na_grade := false;
    end if;
  end if;
  if not (v_na_grade or v_na_rota) then return 'fora_da_grade'; end if;
  -- Dias com transporte do aluno (vindos da planilha ou do cadastro): fora deles, só com
  -- exceção de data aprovada naquele sentido.
  if a.dias_semana is not null and not (public.dia_semana_iso(v.data) = any (a.dias_semana))
     and (ex.id is null or (case when v.sentido = 'ida' then ex.viagem_ida_modelo_id else ex.viagem_volta_modelo_id end) is null) then
    return 'fora_dos_dias';
  end if;

  if exists (select 1 from public.calendario
              where instituicao_id is null and data = v.data and tipo in ('feriado', 'recesso')) then
    return 'sem_operacao';
  end if;

  v_instituicao := case when v_na_grade and g.instituicao_id is not null then g.instituicao_id
                        else public.instituicao_do_aluno(p_aluno, v.cidade) end;
  if v_instituicao is not null then
    if exists (select 1 from public.calendario where instituicao_id = v_instituicao and data = v.data) then
      return 'sem_aula';
    end if;
    if exists (select 1 from public.semestres where instituicao_id = v_instituicao)
       and not exists (select 1 from public.semestres
                        where instituicao_id = v_instituicao and v.data between inicio and fim) then
      return 'fora_do_semestre';
    end if;
  end if;

  if v.status = 'cancelada' then return 'viagem_cancelada'; end if;
  if v.status <> 'agendada' then return 'prazo_encerrado'; end if;
  if public.agora() < v.abertura_em then return 'ainda_nao_abriu'; end if;
  if public.agora() >= v.prazo_em then return 'prazo_encerrado'; end if;

  -- Lotação: ida nunca bloqueia; volta só se a viagem modelo mandar.
  if v.sentido = 'volta' and v.bloqueia_ao_lotar then
    select coalesce(sum(o.capacidade), 0) into v_capacidade
      from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id
     where x.viagem_dia_id = v.id;
    select count(*) into v_reservas from public.reservas where viagem_dia_id = v.id and status = 'ativa';
    if v_reservas >= v_capacidade and not exists (
         select 1 from public.reservas where viagem_dia_id = v.id and aluno_id = p_aluno and status = 'ativa') then
      return 'lotada';
    end if;
  end if;

  return null;
end;
$$;

create or replace function public.relatorio_previsao(p_cidade text default null)
returns table (cidade public.cidade, viagem text, sentido public.sentido, hora_saida time, dia_semana smallint,
               alunos bigint, capacidade bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.eh_perfil('semtransp', 'admin') then
    raise exception 'Relatório da Secretaria de Transportes.' using errcode = 'P0001';
  end if;
  return query
  with dias as (
    select m.*, unnest(m.dias_semana) as dia
      from public.viagens_modelo m
     where m.ativa and not m.condicional and m.sentido in ('ida', 'volta')
       and (p_cidade is null or m.cidade::text = p_cidade)
  ),
  ativos as (
    select a.usuario_id, a.dias_semana from public.alunos a join public.usuarios u on u.id = a.usuario_id
     where a.situacao = 'ativo' and u.ativo and a.matricula_validade >= public.hoje_sp()
  )
  select d.cidade, d.nome, d.sentido, d.hora_saida, d.dia,
         (select count(*) from ativos t
           where (t.dias_semana is null or d.dia = any (t.dias_semana)) and (exists (select 1 from public.aluno_viagens av where av.aluno_id = t.usuario_id and av.viagem_modelo_id = d.id)
              or exists (select 1 from public.grade_semanal g where g.aluno_id = t.usuario_id and g.dia_semana = d.dia
                           and d.id = case when d.sentido = 'ida' then g.viagem_ida_modelo_id else g.viagem_volta_modelo_id end))),
         (select coalesce(sum(o.capacidade), 0) from public.escala_modelo e join public.onibus o on o.id = e.onibus_id
           where e.viagem_modelo_id = d.id and e.dia_semana = d.dia and o.situacao = 'ativo')::bigint
    from dias d
   order by d.cidade, d.hora_saida, d.sentido, d.dia;
end;
$$;
