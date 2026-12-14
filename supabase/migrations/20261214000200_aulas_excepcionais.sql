-- =====================================================================
-- Aulas excepcionais (14/12/2026): a SEMTRANSP libera sábados e domingos
-- (sábado letivo, ENEM, prova) para as linhas escolhidas, só naquela data.
--
--  * Na data liberada a viagem existe mesmo fora dos dias da semana da linha, e
--    os "dias com transporte" do aluno não impedem a reserva.
--  * Quem reserva: os alunos que já têm a rota, ou (para_todos) todos os alunos
--    com alguma rota na mesma cidade.
--  * Retirar a liberação cancela as reservas, sem falta, e avisa os alunos.
-- =====================================================================

create table if not exists public.aulas_excepcionais (
  id uuid primary key default gen_random_uuid(),
  data date not null unique check (extract(isodow from data) in (6, 7)),
  motivo text not null,
  viagens uuid[] not null check (cardinality(viagens) > 0),
  para_todos boolean not null default false,
  criado_por uuid references public.usuarios (id) on delete set null,
  criado_em timestamptz not null default now()
);
alter table public.aulas_excepcionais enable row level security;
drop policy if exists aulas_excepcionais_ler on public.aulas_excepcionais;
create policy aulas_excepcionais_ler on public.aulas_excepcionais for select to authenticated using (true);
drop trigger if exists aulas_excepcionais_auditoria on public.aulas_excepcionais;
create trigger aulas_excepcionais_auditoria after insert or update or delete on public.aulas_excepcionais
  for each row execute function public.registrar_auditoria();

-- A viagem acontece nesta data? Dia da semana dela ou aula excepcional.
create or replace function public.viagem_opera_em(p_modelo uuid, p_data date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.viagens_modelo m
                  where m.id = p_modelo and public.dia_semana_iso(p_data) = any (m.dias_semana))
      or exists (select 1 from public.aulas_excepcionais e where e.data = p_data and p_modelo = any (e.viagens));
$$;


-- Geração das viagens do dia: também as datas liberadas.
create or replace function public.gerar_viagens_dia(p_dias int default 2)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  d date;
  m public.viagens_modelo;
  v_id uuid;
  v_total int := 0;
  v_dias_antes int := public.parametro_num('reserva_abertura_dias_antes', 1)::int;
  v_hora_abertura time := public.parametro_texto('reserva_abertura_hora', '00:00')::time;
begin
  perform public.exigir_operacao();
  for d in select generate_series(public.hoje_sp(), public.hoje_sp() + p_dias, interval '1 day')::date loop
    -- Feriado/recesso geral: não há viagens.
    continue when exists (select 1 from public.calendario
                           where instituicao_id is null and data = d and tipo in ('feriado', 'recesso'));
    for m in
      select * from public.viagens_modelo
       where ativa and not condicional and public.viagem_opera_em(id, d)
    loop
      insert into public.viagens_dia
        (viagem_modelo_id, data, cidade, sentido, nome, saida_em, duracao_min, abertura_em, prazo_em, bloqueia_ao_lotar)
      values (
        m.id, d, m.cidade, m.sentido, m.nome,
        (d + m.hora_saida) at time zone 'America/Sao_Paulo',
        m.duracao_min,
        case when m.sentido <> 'deslocamento_vazio'
          then ((d - v_dias_antes) + v_hora_abertura) at time zone 'America/Sao_Paulo' end,
        public.calcular_prazo(d, m.prazo_tipo, m.prazo_hora),
        m.bloqueia_ao_lotar)
      on conflict (viagem_modelo_id, data) do nothing
      returning id into v_id;
      if v_id is not null then
        perform public.copiar_escala_para_dia(v_id);
        v_total := v_total + 1;
        v_id := null;
      end if;
    end loop;
  end loop;
  return v_total;
end;
$$;

-- Mudança na linha: não apaga a viagem de uma data liberada.
create or replace function public.sincronizar_viagens_do_modelo(p_modelo uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.viagens_modelo;
  v public.viagens_dia;
  d date;
  v_id uuid;
  v_dias_antes int := public.parametro_num('reserva_abertura_dias_antes', 1)::int;
  v_hora_abertura time := public.parametro_texto('reserva_abertura_hora', '00:00')::time;
  v_opera boolean;
  v_prazo timestamptz;
begin
  select * into m from public.viagens_modelo where id = p_modelo;

  -- 1) Dias já gerados que ainda não aconteceram.
  for v in
    select * from public.viagens_dia
     where viagem_modelo_id = p_modelo and data >= public.hoje_sp()
       and status in ('agendada', 'prazo_fechado')
     for update
  loop
    v_opera := m.id is not null and m.ativa and not m.condicional
               and public.viagem_opera_em(m.id, v.data);
    if not v_opera then
      if not exists (select 1 from public.reservas where viagem_dia_id = v.id and status = 'ativa') then
        delete from public.viagens_dia where id = v.id;
      end if;
      continue;
    end if;

    v_prazo := public.calcular_prazo(v.data, m.prazo_tipo, m.prazo_hora);
    update public.viagens_dia set
      cidade = m.cidade,
      sentido = m.sentido,
      nome = m.nome,
      saida_em = (v.data + m.hora_saida) at time zone 'America/Sao_Paulo',
      duracao_min = m.duracao_min,
      abertura_em = case when m.sentido <> 'deslocamento_vazio'
                      then ((v.data - v_dias_antes) + v_hora_abertura) at time zone 'America/Sao_Paulo' end,
      prazo_em = v_prazo,
      bloqueia_ao_lotar = m.bloqueia_ao_lotar,
      -- Prazo empurrado para o futuro: a reserva reabre.
      status = case when v.status = 'prazo_fechado' and v_prazo is not null and v_prazo > public.agora()
                 then 'agendada' else v.status end
     where id = v.id;
  end loop;

  -- 2) Dias que faltam (mesma janela da rotina: hoje até 2 dias à frente).
  if m.id is null or not m.ativa or m.condicional then return; end if;
  for d in select generate_series(public.hoje_sp(), public.hoje_sp() + 2, interval '1 day')::date loop
    continue when not public.viagem_opera_em(m.id, d);
    continue when exists (select 1 from public.calendario
                           where instituicao_id is null and data = d and tipo in ('feriado', 'recesso'));
    insert into public.viagens_dia
      (viagem_modelo_id, data, cidade, sentido, nome, saida_em, duracao_min, abertura_em, prazo_em, bloqueia_ao_lotar)
    values (
      m.id, d, m.cidade, m.sentido, m.nome,
      (d + m.hora_saida) at time zone 'America/Sao_Paulo',
      m.duracao_min,
      case when m.sentido <> 'deslocamento_vazio'
        then ((d - v_dias_antes) + v_hora_abertura) at time zone 'America/Sao_Paulo' end,
      public.calcular_prazo(d, m.prazo_tipo, m.prazo_hora),
      m.bloqueia_ao_lotar)
    on conflict (viagem_modelo_id, data) do nothing
    returning id into v_id;
    if v_id is not null then
      perform public.copiar_escala_para_dia(v_id);
      v_id := null;
    end if;
  end loop;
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
  ae public.aulas_excepcionais;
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
  -- Aula excepcional: data liberada para esta viagem (para todos da cidade, se marcado).
  select * into ae from public.aulas_excepcionais where data = v.data and v.viagem_modelo_id = any (viagens);
  if ae.para_todos and exists (select 1 from public.aluno_viagens av join public.viagens_modelo x on x.id = av.viagem_modelo_id
                                where av.aluno_id = p_aluno and x.cidade = v.cidade) then
    v_na_rota := true;
  end if;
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
  if ae.id is null and a.dias_semana is not null and not (public.dia_semana_iso(v.data) = any (a.dias_semana))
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

create or replace function public.minhas_viagens(p_data date)
returns table (
  sentido public.sentido,
  viagem_dia_id uuid,
  nome text,
  cidade public.cidade,
  saida_em timestamptz,
  abertura_em timestamptz,
  prazo_em timestamptz,
  status_viagem public.status_viagem,
  reserva_id uuid,
  onibus_prefixo text,
  ponto_nome text,
  motivo text,
  mensagem text,
  pode_cancelar boolean,
  embarcado boolean,
  embarque_de timestamptz,
  embarque_ate timestamptz,
  resultado public.resultado_frequencia,
  ponto_embarque_id uuid,
  ponto_desembarque_id uuid,
  ponto_desembarque_nome text,
  onibus_placa text,
  motorista_nome text
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_aluno uuid := auth.uid();
  v_dia smallint := public.dia_semana_iso(p_data);
  m record;
  ex public.excecoes;
  v public.viagens_dia;
  r public.reservas;
  v_motivo text;
  v_antes int := public.parametro_num('qr_janela_antes_min', 60)::int;
begin
  if v_aluno is null then return; end if;
  select * into ex from public.excecoes where aluno_id = v_aluno and data = p_data and status = 'aprovada';

  for m in
    select vm.* from public.viagens_modelo vm
     where (vm.id in (
             select g.viagem_ida_modelo_id from public.grade_semanal g where g.aluno_id = v_aluno and g.dia_semana = v_dia
             union
             select g.viagem_volta_modelo_id from public.grade_semanal g where g.aluno_id = v_aluno and g.dia_semana = v_dia
             union
             select x.id from public.aluno_viagens av
               join public.viagens_modelo x on public.mesmo_horario(x.id, av.viagem_modelo_id)
              where av.aluno_id = v_aluno and x.ativa and not x.condicional and public.viagem_opera_em(x.id, p_data)
             union
             -- Aula excepcional liberada para todos os alunos da cidade.
             select x.id from public.aulas_excepcionais ae join public.viagens_modelo x on x.id = any (ae.viagens)
              where ae.data = p_data and ae.para_todos and x.ativa and not x.condicional
                and x.cidade in (select y.cidade from public.aluno_viagens av join public.viagens_modelo y on y.id = av.viagem_modelo_id
                                  where av.aluno_id = v_aluno)
             union
             select vd.viagem_modelo_id from public.reservas rr join public.viagens_dia vd on vd.id = rr.viagem_dia_id
              where rr.aluno_id = v_aluno and rr.status = 'ativa' and vd.data = p_data)
            -- Exceção aprovada: no sentido dela, a viagem da exceção substitui as outras (RN19).
            and not (ex.id is not null and (
                  (vm.sentido = 'ida' and ex.viagem_ida_modelo_id is not null and vm.id <> ex.viagem_ida_modelo_id)
               or (vm.sentido = 'volta' and ex.viagem_volta_modelo_id is not null and not public.mesmo_horario(vm.id, ex.viagem_volta_modelo_id)))
                 and not exists (select 1 from public.reservas rr join public.viagens_dia vd on vd.id = rr.viagem_dia_id
                                  where rr.aluno_id = v_aluno and rr.status = 'ativa' and vd.data = p_data and vd.viagem_modelo_id = vm.id)))
        or vm.id = ex.viagem_ida_modelo_id or vm.id = ex.viagem_volta_modelo_id
        or (vm.ativa and public.mesmo_horario(vm.id, ex.viagem_volta_modelo_id))
     order by vm.hora_saida, vm.sentido, vm.cidade
  loop
    select * into v from public.viagens_dia where viagem_modelo_id = m.id and data = p_data;
    r := null;
    if v.id is not null then
      select * into r from public.reservas
       where aluno_id = v_aluno and viagem_dia_id = v.id and status = 'ativa';
      v_motivo := public.motivo_bloqueio(v_aluno, v.id);
    elsif exists (select 1 from public.calendario
                   where instituicao_id is null and data = p_data and tipo in ('feriado', 'recesso')) then
      v_motivo := 'sem_operacao';
    else
      v_motivo := 'nao_gerada';
    end if;

    sentido := m.sentido;
    viagem_dia_id := v.id;
    nome := m.nome;
    cidade := m.cidade;
    saida_em := coalesce(v.saida_em, (p_data + m.hora_saida) at time zone 'America/Sao_Paulo');
    abertura_em := v.abertura_em;
    prazo_em := v.prazo_em;
    status_viagem := v.status;
    reserva_id := r.id;
    select o.prefixo, o.placa, mu.nome into onibus_prefixo, onibus_placa, motorista_nome
      from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id
      left join public.usuarios mu on mu.id = x.motorista_id
     where x.id = r.viagem_dia_onibus_id;
    if not found then
      onibus_prefixo := null; onibus_placa := null; motorista_nome := null;
    end if;
    ponto_embarque_id := coalesce(r.ponto_id, case when v.id is not null then public.ponto_do_aluno(v_aluno, v.id) end);
    ponto_nome := (select p.nome from public.pontos p where p.id = ponto_embarque_id);
    ponto_desembarque_id := r.ponto_desembarque_id;
    ponto_desembarque_nome := (select p.nome from public.pontos p where p.id = r.ponto_desembarque_id);
    motivo := v_motivo;
    mensagem := case when v_motivo is null then null else public.mensagem_motivo(v_motivo) end;
    pode_cancelar := r.id is not null and v.status = 'agendada' and public.agora() < v.prazo_em;
    embarcado := r.id is not null and exists (select 1 from public.embarques e where e.reserva_id = r.id);
    embarque_de := coalesce(public.inicio_embarque(v.id, v_antes), saida_em - make_interval(mins => v_antes));
    -- Até o motorista encerrar o trecho do ônibus do aluno (ou o encerramento automático).
    embarque_ate := public.fim_embarque(r.viagem_dia_onibus_id, saida_em);
    resultado := (select f.resultado from public.frequencia f where f.reserva_id = r.id);
    return next;
  end loop;
end;
$$;

create or replace function public.pedir_excecao(p_data date, p_ida uuid, p_volta uuid, p_motivo text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aluno uuid := auth.uid();
  a public.alunos;
  i public.viagens_modelo;
  vo public.viagens_modelo;
  v_max int := public.parametro_num('excecao_antecedencia_max_dias', 60)::int;
  v_id uuid;
begin
  if v_aluno is null or not public.eh_perfil('aluno') then
    raise exception 'Entre como aluno para pedir a troca de horário.' using errcode = 'P0001';
  end if;
  select * into a from public.alunos where usuario_id = v_aluno;
  if not found or a.situacao <> 'ativo' then
    raise exception 'Seu cadastro precisa estar ativo para pedir troca de horário.' using errcode = 'P0001';
  end if;
  if p_data is null or p_data < public.hoje_sp() then
    raise exception 'Escolha uma data de hoje em diante.' using errcode = 'P0001';
  end if;
  if p_data > public.hoje_sp() + v_max then
    raise exception 'Só dá para pedir com até % dias de antecedência.', v_max using errcode = 'P0001';
  end if;
  if p_ida is null and p_volta is null then
    raise exception 'Escolha a ida, a volta ou as duas.' using errcode = 'P0001';
  end if;
  if p_ida is not null then
    select * into i from public.viagens_modelo where id = p_ida and sentido = 'ida' and ativa and not condicional;
    if not found then raise exception 'Ida inválida.' using errcode = 'P0001'; end if;
    if not public.viagem_opera_em(i.id, p_data) then
      raise exception 'A ida escolhida não acontece nesse dia.' using errcode = 'P0001';
    end if;
  end if;
  if p_volta is not null then
    select * into vo from public.viagens_modelo where id = p_volta and sentido = 'volta' and ativa and not condicional;
    if not found then raise exception 'Volta inválida.' using errcode = 'P0001'; end if;
    if not public.viagem_opera_em(vo.id, p_data) then
      raise exception 'A volta escolhida não acontece nesse dia.' using errcode = 'P0001';
    end if;
  end if;
  if p_ida is not null and p_volta is not null then
    if i.cidade <> vo.cidade then
      raise exception 'A ida e a volta precisam ser da mesma cidade.' using errcode = 'P0001';
    end if;
    if vo.hora_saida <= i.hora_saida then
      raise exception 'A volta precisa sair depois da ida.' using errcode = 'P0001';
    end if;
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Explique o motivo do pedido (ex.: prova no turno da manhã).' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.excecoes where aluno_id = v_aluno and data = p_data and status in ('pendente', 'aprovada')) then
    raise exception 'Você já tem um pedido para esta data. Desista dele para pedir outro.' using errcode = 'P0001';
  end if;
  insert into public.excecoes (aluno_id, data, viagem_ida_modelo_id, viagem_volta_modelo_id, motivo)
  values (v_aluno, p_data, p_ida, p_volta, trim(p_motivo))
  returning id into v_id;
  return v_id;
end;
$$;

-- Deixa as viagens já criadas da data iguais à liberação.
create or replace function public.aplicar_aula_excepcional(p_data date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.viagens_dia;
  v_marca constant text := 'Liberação do dia retirada';
begin
  for v in
    select * from public.viagens_dia
     where data = p_data and status in ('agendada', 'prazo_fechado') and viagem_modelo_id is not null
       and not public.viagem_opera_em(viagem_modelo_id, p_data)
     for update
  loop
    if not exists (select 1 from public.reservas where viagem_dia_id = v.id)
       and not exists (select 1 from public.viagem_dia_onibus where viagem_dia_id = v.id) then
      delete from public.viagens_dia where id = v.id;
      continue;
    end if;
    insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
    select r.aluno_id, 'viagem_cancelada', 'Viagem cancelada: ' || v.nome,
           'Não haverá esta viagem em ' || to_char(v.data, 'DD/MM') || '. Sua reserva das '
             || to_char(v.saida_em at time zone 'America/Sao_Paulo', 'HH24:MI') || ' foi cancelada, sem falta.',
           jsonb_build_object('viagem_dia_id', v.id)
      from public.reservas r where r.viagem_dia_id = v.id and r.status = 'ativa';
    update public.viagens_dia set status = 'cancelada', ocorrencia_descricao = v_marca where id = v.id;
    update public.reservas set status = 'cancelada', cancelada_em = public.agora() where viagem_dia_id = v.id and status = 'ativa';
  end loop;

  -- Liberada de novo: reabre o que a retirada tinha cancelado.
  update public.viagens_dia set status = 'agendada', ocorrencia_descricao = null
   where data = p_data and status = 'cancelada' and ocorrencia_descricao = v_marca and prazo_em > public.agora()
     and public.viagem_opera_em(viagem_modelo_id, p_data);

  -- Dentro da janela da rotina (7 dias), a viagem já nasce agora.
  if p_data <= public.hoje_sp() + 7 then
    perform public.gerar_viagens_dia(p_data - public.hoje_sp());
  end if;
end;
$$;

create or replace function public.liberar_aulas_excepcionais(p_datas date[], p_motivo text, p_viagens uuid[], p_para_todos boolean default false)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  d date;
  v_viagens uuid[];
  v_n int := 0;
begin
  perform public.exigir_operacao();
  if coalesce(cardinality(p_datas), 0) = 0 then
    raise exception 'Escolha pelo menos um sábado ou domingo.' using errcode = 'P0001';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo (ex.: sábado letivo, ENEM).' using errcode = 'P0001';
  end if;
  select array_agg(id) into v_viagens from public.viagens_modelo
   where id = any (p_viagens) and ativa and not condicional and sentido in ('ida', 'volta');
  if v_viagens is null then
    raise exception 'Escolha pelo menos uma viagem.' using errcode = 'P0001';
  end if;
  for d in select distinct x from unnest(p_datas) x order by x loop
    if d < public.hoje_sp() then
      raise exception '% já passou.', to_char(d, 'DD/MM/YYYY') using errcode = 'P0001';
    end if;
    if public.dia_semana_iso(d) not in (6, 7) then
      raise exception '% não é sábado nem domingo.', to_char(d, 'DD/MM/YYYY') using errcode = 'P0001';
    end if;
    if exists (select 1 from public.calendario where instituicao_id is null and data = d and tipo in ('feriado', 'recesso')) then
      raise exception '% está como feriado ou recesso. Peça à Secretaria de Educação para tirar o feriado antes de liberar.',
        to_char(d, 'DD/MM/YYYY') using errcode = 'P0001';
    end if;
    insert into public.aulas_excepcionais (data, motivo, viagens, para_todos, criado_por)
    values (d, trim(p_motivo), v_viagens, coalesce(p_para_todos, false), auth.uid())
    on conflict (data) do update set motivo = excluded.motivo, viagens = excluded.viagens, para_todos = excluded.para_todos;
    perform public.aplicar_aula_excepcional(d);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

create or replace function public.retirar_aula_excepcional(p_data date)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.exigir_operacao();
  if p_data < public.hoje_sp() then
    raise exception 'Este dia já passou.' using errcode = 'P0001';
  end if;
  delete from public.aulas_excepcionais where data = p_data;
  perform public.aplicar_aula_excepcional(p_data);
end;
$$;


create or replace function public.tabelas_auditoria_do_perfil()
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.eh_perfil('semeduc') then array[
      'alunos', 'aluno_vinculos', 'aluno_viagens', 'aluno_pontos_volta', 'grade_semanal', 'anotacoes_aluno',
      'instituicoes', 'semestres', 'calendario', 'pre_cadastros', 'justificativas', 'excecoes', 'renovacoes_matricula', 'frequencia', 'usuarios']
    when public.eh_perfil('semtransp') then array[
      'onibus', 'motoristas', 'pontos', 'viagem_pontos', 'viagens_modelo', 'escala_modelo', 'aulas_excepcionais', 'parametros', 'viagens_dia',
      'viagem_dia_onibus', 'embarques', 'usuarios']
    else array[]::text[]
  end;
$$;

revoke execute on function public.viagem_opera_em(uuid, date), public.aplicar_aula_excepcional(date),
  public.liberar_aulas_excepcionais(date[], text, uuid[], boolean), public.retirar_aula_excepcional(date) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.viagem_opera_em(uuid, date), public.aplicar_aula_excepcional(date),
      public.liberar_aulas_excepcionais(date[], text, uuid[], boolean), public.retirar_aula_excepcional(date) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke execute on function public.viagem_opera_em(uuid, date), public.aplicar_aula_excepcional(date) from authenticated';
    execute 'grant execute on function public.liberar_aulas_excepcionais(date[], text, uuid[], boolean), public.retirar_aula_excepcional(date) to authenticated';
  end if;
end;
$$;
