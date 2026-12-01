-- =====================================================================
-- Uma volta para cada linha (01/12/2026)
--
-- Cada linha (ida) tem a SUA volta: a volta das 22:00 de Itaperuna vira
-- três voltas, uma da UNIG, uma da REDENTOR E IPE e uma da FUNDAÇÃO E SENAI,
-- com o nome da linha, prazo, cancelamento e ocorrência próprios.
--
--  * Para o aluno, as voltas do mesmo horário e cidade são uma só escolha
--    ("Volta 22:00"): liberar uma volta na rota do aluno libera as do mesmo
--    horário, a exceção de data vale pelo horário e, ao reservar, o ponto de
--    embarque escolhido decide a linha (reservar_no_horario). Se o ponto está
--    em mais de uma linha, vai para a que tem mais lugares livres.
--  * Juntar linhas num ônibus (Compartilhar) vale para a ida e a volta: se o
--    ônibus não couber na volta, a ida também não junta.
--  * Volta 20:30: as contas usam todas as voltas das 22:00 de Itaperuna. Ao
--    confirmar, o ônibus da linha deixa as 22:00; quem ficou na volta dessa
--    linha passa para as outras linhas das 22:00.
-- =====================================================================

-- O nome da volta é o nome da linha: o nome é único por cidade e sentido.
do $$
declare
  c text;
begin
  for c in
    select con.conname from pg_constraint con
     where con.conrelid = 'public.viagens_modelo'::regclass and con.contype = 'u'
       and (select array_agg(att.attname::text order by att.attname)
              from unnest(con.conkey) k join pg_attribute att on att.attrelid = con.conrelid and att.attnum = k) = array['cidade', 'nome']
  loop
    execute format('alter table public.viagens_modelo drop constraint %I', c);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'viagens_modelo_cidade_sentido_nome_key') then
    alter table public.viagens_modelo add constraint viagens_modelo_cidade_sentido_nome_key unique (cidade, sentido, nome);
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- O ônibus da ida também faz a volta da linha (agora uma volta por linha).
-- Compartilhado na ida = compartilhado na volta; se não couber na volta,
-- a ida também não junta.
-- ---------------------------------------------------------------------
create or replace function public.parear_onibus_da_linha()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.viagens_dia;
begin
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.onibus_id <> new.onibus_id) then
    w := public.volta_da_linha_no_dia(old.viagem_dia_id);
    if w.id is not null then
      delete from public.viagem_dia_onibus where viagem_dia_id = w.id and onibus_id = old.onibus_id and iniciada_em is null;
      if found and exists (select 1 from public.reservas where viagem_dia_id = w.id and status = 'ativa') then
        perform public.alocar_viagem_interno(w.id);
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and old.onibus_id <> new.onibus_id) then
    w := public.volta_da_linha_no_dia(new.viagem_dia_id);
    if w.id is null then return null; end if;
    begin
      insert into public.viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado)
      values (w.id, new.onibus_id, new.motorista_id, new.compartilhado)
      on conflict (viagem_dia_id, onibus_id) do nothing;
    exception when sqlstate 'P0001' then
      if new.compartilhado then
        raise exception 'Na volta das % (%): %', public.hora_sp(w.saida_em), w.nome, sqlerrm using errcode = 'P0001';
      end if;
      return null; -- conflito de horário na volta: a ida fica; o painel mostra a volta sem ônibus
    end;
    if exists (select 1 from public.reservas where viagem_dia_id = w.id and status = 'ativa') then
      perform public.alocar_viagem_interno(w.id);
    end if;
  elsif tg_op = 'UPDATE' and (new.motorista_id is distinct from old.motorista_id or new.compartilhado is distinct from old.compartilhado) then
    w := public.volta_da_linha_no_dia(new.viagem_dia_id);
    if w.id is not null then
      begin
        update public.viagem_dia_onibus
           set motorista_id = case when motorista_id is not distinct from old.motorista_id then new.motorista_id else motorista_id end,
               compartilhado = new.compartilhado
         where viagem_dia_id = w.id and onibus_id = new.onibus_id and iniciada_em is null;
      exception when sqlstate 'P0001' then
        if new.compartilhado and not old.compartilhado then
          raise exception 'Na volta das % (%): %', public.hora_sp(w.saida_em), w.nome, sqlerrm using errcode = 'P0001';
        end if;
      end;
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists viagem_dia_onibus_linha on public.viagem_dia_onibus;
create trigger viagem_dia_onibus_linha
  after insert or delete or update of onibus_id, motorista_id, compartilhado on public.viagem_dia_onibus
  for each row execute function public.parear_onibus_da_linha();

-- ---------------------------------------------------------------------
-- Dados: cada linha ganha a sua volta (cópia da volta que dividia, com os
-- mesmos pontos e as mesmas rotas liberadas) e a volta leva o nome da linha.
-- ---------------------------------------------------------------------
do $$
declare
  vol public.viagens_modelo;
  ida public.viagens_modelo;
  novo uuid;
  primeiro boolean;
begin
  for vol in
    select w.* from public.viagens_modelo w
     where w.sentido = 'volta' and (select count(*) from public.viagens_modelo i where i.volta_modelo_id = w.id) > 1
  loop
    primeiro := true;
    for ida in select * from public.viagens_modelo i where i.volta_modelo_id = vol.id order by i.nome loop
      if primeiro then
        primeiro := false;
        continue;
      end if;
      insert into public.viagens_modelo (cidade, nome, sentido, hora_saida, duracao_min, prazo_tipo, prazo_hora, dias_semana,
                                         condicional, bloqueia_ao_lotar, km_estimado, km_retorno_vazio, ativa)
      values (vol.cidade, ida.nome, 'volta', vol.hora_saida, vol.duracao_min, vol.prazo_tipo, vol.prazo_hora, vol.dias_semana,
              false, vol.bloqueia_ao_lotar, vol.km_estimado, vol.km_retorno_vazio, vol.ativa)
      returning id into novo;
      insert into public.viagem_pontos (viagem_modelo_id, ponto_id, tipo, ordem)
      select novo, ponto_id, tipo, ordem from public.viagem_pontos where viagem_modelo_id = vol.id;
      insert into public.aluno_viagens (aluno_id, viagem_modelo_id)
      select aluno_id, novo from public.aluno_viagens where viagem_modelo_id = vol.id
      on conflict do nothing;
      update public.viagens_modelo set volta_modelo_id = novo where id = ida.id;
    end loop;
  end loop;

  -- A volta que dividia fica só com o ônibus da linha dela.
  delete from public.viagem_dia_onibus x
   using public.viagens_dia w
   where x.viagem_dia_id = w.id and w.data >= public.hoje_sp() and w.status in ('agendada', 'prazo_fechado') and x.iniciada_em is null
     and not exists (
       select 1 from public.viagem_dia_onibus y
         join public.viagens_dia vi on vi.id = y.viagem_dia_id
         join public.viagens_modelo mi on mi.id = vi.viagem_modelo_id
        where y.onibus_id = x.onibus_id and vi.data = w.data and mi.volta_modelo_id = w.viagem_modelo_id)
     and exists (
       select 1 from public.viagem_dia_onibus y
         join public.viagens_dia vi on vi.id = y.viagem_dia_id
         join public.viagens_modelo mi on mi.id = vi.viagem_modelo_id
        where y.onibus_id = x.onibus_id and vi.data = w.data and mi.volta_modelo_id is not null
          and mi.volta_modelo_id <> w.viagem_modelo_id);

  -- A volta leva o nome da linha.
  update public.viagens_modelo w set nome = i.nome
    from public.viagens_modelo i
   where i.volta_modelo_id = w.id and w.nome <> i.nome;
end;
$$;

-- Uma volta é de uma linha só.
create unique index if not exists viagens_modelo_volta_da_linha_idx on public.viagens_modelo (volta_modelo_id)
  where volta_modelo_id is not null;

-- ---------------------------------------------------------------------
-- Para o aluno, voltas do mesmo horário e cidade são a mesma escolha.
-- ---------------------------------------------------------------------
create or replace function public.mesmo_horario(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_a = p_b or exists (
    select 1 from public.viagens_modelo a, public.viagens_modelo b
     where a.id = p_a and b.id = p_b and a.sentido = 'volta' and b.sentido = 'volta'
       and not a.condicional and not b.condicional and a.cidade = b.cidade and a.hora_saida = b.hora_saida);
$$;

-- Reserva numa das voltas do mesmo horário: o ponto de embarque decide a linha.
-- Se o ponto está em mais de uma, vai para a com mais lugares livres. Já
-- reservado numa delas e o ponto novo é de outra linha: troca de linha.
create or replace function public.reservar_no_horario(p_viagens uuid[], p_ponto_embarque uuid default null, p_ponto_desembarque uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aluno uuid := auth.uid();
  v_res uuid;
  v_atual uuid;
  v_alvo uuid;
  v_grupos int;
begin
  if v_aluno is null or not public.eh_perfil('aluno', 'admin') then
    raise exception 'Entre como aluno para reservar.' using errcode = 'P0001';
  end if;
  if coalesce(array_length(p_viagens, 1), 0) = 0 then
    raise exception 'Viagem não encontrada.' using errcode = 'P0001';
  end if;
  if array_length(p_viagens, 1) = 1 then
    return public.reservar(p_viagens[1], p_ponto_embarque, p_ponto_desembarque);
  end if;
  select count(distinct (vd.data, vd.cidade, vd.sentido, vd.saida_em)) into v_grupos from public.viagens_dia vd where vd.id = any (p_viagens);
  if v_grupos <> 1 then
    raise exception 'Escolha uma volta de cada vez.' using errcode = 'P0001';
  end if;

  select r.id, r.viagem_dia_id into v_res, v_atual
    from public.reservas r where r.aluno_id = v_aluno and r.status = 'ativa' and r.viagem_dia_id = any (p_viagens)
   limit 1;

  select vd.id into v_alvo
    from public.viagens_dia vd
   where vd.id = any (p_viagens) and vd.status <> 'cancelada'
     and (p_ponto_embarque is null or public.ponto_na_viagem(p_ponto_embarque, vd.viagem_modelo_id, 'embarque'))
     and (p_ponto_desembarque is null or public.ponto_na_viagem(p_ponto_desembarque, vd.viagem_modelo_id, 'desembarque'))
   order by (vd.id = v_atual) desc nulls last,
            (select coalesce(sum(o.capacidade), 0) from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id
              where x.viagem_dia_id = vd.id)
              - (select count(*) from public.reservas r where r.viagem_dia_id = vd.id and r.status = 'ativa') desc,
            (select count(*) from public.reservas r where r.viagem_dia_id = vd.id and r.status = 'ativa'),
            vd.nome
   limit 1;
  if v_alvo is null then
    raise exception 'Escolha um ponto de embarque desta volta.' using errcode = 'P0001';
  end if;
  if v_atual is not null and v_alvo <> v_atual then
    perform public.cancelar_reserva(v_res);
  end if;
  return public.reservar(v_alvo, p_ponto_embarque, p_ponto_desembarque);
end;
$$;
grant execute on function public.reservar_no_horario(uuid[], uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Rotas e exceção do aluno: a volta vale pelo horário.
-- ---------------------------------------------------------------------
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
  v_depois int := public.parametro_num('qr_janela_depois_min', 30)::int;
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
              where av.aluno_id = v_aluno and x.ativa and not x.condicional and v_dia = any (x.dias_semana)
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
    embarque_ate := saida_em + make_interval(mins => v_depois);
    resultado := (select f.resultado from public.frequencia f where f.reserva_id = r.id);
    return next;
  end loop;
end;
$$;

-- A volta é de uma linha só (mensagem clara antes do índice único).
create or replace function public.validar_linha()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.viagens_modelo;
  v_outra text;
begin
  if new.volta_modelo_id is null then
    new.pode_adiantar := false;
    return new;
  end if;
  if new.sentido <> 'ida' then
    raise exception 'Só uma ida pode ter a volta no mesmo ônibus.' using errcode = 'P0001';
  end if;
  select * into w from public.viagens_modelo where id = new.volta_modelo_id;
  if not found or w.sentido <> 'volta' or w.condicional or w.cidade <> new.cidade then
    raise exception 'A volta da linha precisa ser uma volta de % (não condicional).',
      case new.cidade when 'campos' then 'Campos' else 'Itaperuna' end using errcode = 'P0001';
  end if;
  select nome into v_outra from public.viagens_modelo
   where volta_modelo_id = new.volta_modelo_id and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);
  if found then
    raise exception 'Essa volta já é da linha %.', v_outra using errcode = 'P0001';
  end if;
  if new.cidade <> 'itaperuna' then new.pode_adiantar := false; end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Volta 20:30: as contas usam todas as voltas das 22:00 de Itaperuna.
-- ---------------------------------------------------------------------

-- Voltas normais de Itaperuna logo depois da 20:30 (as das 22:00, uma por linha).
create or replace function public.voltas_22_do_dia(p_data date, p_saida_2030 timestamptz)
returns setof public.viagens_dia
language sql
stable
security definer
set search_path = public
as $$
  with c as (
    select vd.* from public.viagens_dia vd
      join public.viagens_modelo m on m.id = vd.viagem_modelo_id
     where vd.data = p_data and vd.cidade = 'itaperuna' and vd.sentido = 'volta' and not m.condicional
       and vd.saida_em > p_saida_2030 and vd.status <> 'cancelada')
  select * from c where saida_em = (select min(saida_em) from c);
$$;

-- Reservas das 22:00, lugares de todos os ônibus das 22:00 e do ônibus que adianta.
create or replace function public.situacao_22(p_data date, p_saida_2030 timestamptz, p_onibus uuid)
returns table (reservas int, capacidade_total int, capacidade_onibus int)
language sql
stable
security definer
set search_path = public
as $$
  with v as (select id from public.voltas_22_do_dia(p_data, p_saida_2030))
  select
    (select count(*) from public.reservas r where r.status = 'ativa' and r.viagem_dia_id in (select id from v))::int,
    (select coalesce(sum(o.capacidade), 0) from public.onibus o
      where o.id in (select x.onibus_id from public.viagem_dia_onibus x where x.viagem_dia_id in (select id from v)))::int,
    (select o.capacidade from public.onibus o
      where o.id = p_onibus and exists (select 1 from public.viagem_dia_onibus x where x.onibus_id = p_onibus and x.viagem_dia_id in (select id from v)))::int;
$$;

create or replace function public.info_volta_2030()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_hoje date := public.hoje_sp();
  m public.viagens_modelo;
  vl public.viagens_dia;
  l public.liberacoes_2030;
  lin record;
  s record;
  v_saida timestamptz;
  v_prefixo text;
  v_placa text;
  v_minimo int;
  v_onibus jsonb := '[]'::jsonb;
  v_pode boolean;
  v_motivo text;
begin
  m := public.modelo_2030(v_hoje);
  if m.id is null then
    return jsonb_build_object('existe', false);
  end if;
  v_saida := (v_hoje + m.hora_saida) at time zone 'America/Sao_Paulo';
  select * into lin from public.linha_adiantar_2030(v_hoje);
  vl := public.volta_da_linha_no_dia(lin.viagem_dia_id);
  select * into l from public.liberacoes_2030 where data = v_hoje;

  v_pode := public.eh_perfil('semtransp', 'admin')
    or (auth.uid() is not null and lin.motorista_id = auth.uid())
    or exists (select 1 from public.viagem_dia_onibus x
                where x.viagem_dia_id = vl.id and x.onibus_id = lin.onibus_id and x.motorista_id = auth.uid())
    or (l.id is not null and l.liberada_por = auth.uid());
  if not coalesce(v_pode, false) then
    return jsonb_build_object('existe', true, 'pode_ver', false);
  end if;

  if l.id is not null then
    return jsonb_build_object(
      'existe', true, 'pode_ver', true, 'saida_em', v_saida, 'reservas_ate', public.fim_reservas_2030(v_saida),
      'linha', lin.nome,
      'liberacao', jsonb_build_object(
        'id', l.id, 'status', l.status, 'vagas', l.vagas_minimas,
        'reservados', (select count(*) from public.reservas_2030 r where r.liberacao_id = l.id and r.status in ('aguardando', 'confirmada')),
        'prefixo', (select prefixo from public.onibus where id = l.onibus_id),
        'liberada_por', (select nome from public.usuarios where id = l.liberada_por),
        'minha', l.liberada_por = auth.uid(),
        'viagem_dia_id', l.viagem_dia_id));
  end if;

  select * into s from public.situacao_22(v_hoje, v_saida, lin.onibus_id);
  if s.capacidade_onibus is not null then
    select prefixo, placa into v_prefixo, v_placa from public.onibus where id = lin.onibus_id;
    v_minimo := greatest(1, s.reservas - (s.capacidade_total - s.capacidade_onibus));
    v_onibus := jsonb_build_array(jsonb_build_object(
      'id', lin.onibus_id, 'prefixo', v_prefixo, 'placa', v_placa, 'capacidade', s.capacidade_onibus,
      'fica', s.capacidade_total - s.capacidade_onibus, 'minimo', v_minimo, 'possivel', v_minimo <= s.capacidade_onibus));
  end if;

  if lin.viagem_dia_id is null then
    v_motivo := 'A logística ainda não deu, no Painel do dia, a permissão para adiantar a rota hoje.';
  elsif lin.onibus_id is null then
    v_motivo := 'A linha ' || lin.nome || ' ainda não tem ônibus hoje.';
  elsif vl.id is null then
    v_motivo := 'A linha ' || lin.nome || ' não tem volta das 22:00 hoje.';
  elsif public.agora() >= public.fim_reservas_2030(v_saida) then
    v_motivo := 'O horário para liberar a volta ' || to_char(v_saida at time zone 'America/Sao_Paulo', 'HH24:MI')
                || ' terminou às ' || to_char(public.fim_reservas_2030(v_saida) at time zone 'America/Sao_Paulo', 'HH24:MI') || '.';
  elsif public.agora() < public.inicio_liberacao_2030(v_saida) then
    v_motivo := 'Dá para liberar a partir das '
                || to_char(public.inicio_liberacao_2030(v_saida) at time zone 'America/Sao_Paulo', 'HH24:MI')
                || ', para ver se dará a quantidade.';
  elsif vl.status = 'agendada' then
    v_motivo := 'Dá para liberar depois que a lista das 22:00 fechar (às '
                || to_char(vl.prazo_em at time zone 'America/Sao_Paulo', 'HH24:MI') || ').';
  elsif vl.status <> 'prazo_fechado' then
    v_motivo := 'A volta das 22:00 já começou.';
  elsif not exists (select 1 from public.viagem_dia_onibus x where x.viagem_dia_id = vl.id and x.onibus_id = lin.onibus_id) then
    v_motivo := 'O ônibus da linha ' || lin.nome || ' não está na volta das 22:00 dela.';
  elsif v_minimo > s.capacidade_onibus then
    v_motivo := 'Hoje não dá: são ' || s.reservas || ' alunos às 22:00 e os outros ônibus têm só '
                || (s.capacidade_total - s.capacidade_onibus) || ' lugares.';
  end if;

  return jsonb_build_object(
    'existe', true, 'pode_ver', true, 'saida_em', v_saida, 'liberacao', null, 'linha', lin.nome,
    'reservas_ate', public.fim_reservas_2030(v_saida), 'liberar_de', public.inicio_liberacao_2030(v_saida),
    'pode_liberar', v_motivo is null, 'motivo', v_motivo,
    'reservas_22', s.reservas, 'capacidade_22', s.capacidade_total, 'onibus', v_onibus);
end;
$$;

create or replace function public.liberar_volta_2030(p_onibus uuid default null, p_vagas int default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hoje date := public.hoje_sp();
  m public.viagens_modelo;
  vl public.viagens_dia;
  lin record;
  s record;
  v_saida timestamptz;
  v_minimo int;
  v_id uuid;
  v_quem text;
begin
  select * into lin from public.linha_adiantar_2030(v_hoje);
  m := public.modelo_2030(v_hoje);
  if m.id is null then raise exception 'Não há volta 20:30 hoje.' using errcode = 'P0001'; end if;
  v_saida := (v_hoje + m.hora_saida) at time zone 'America/Sao_Paulo';
  if lin.viagem_dia_id is null then
    raise exception 'A logística ainda não deu a permissão para adiantar a rota hoje.' using errcode = 'P0001';
  end if;
  vl := public.volta_da_linha_no_dia(lin.viagem_dia_id);
  if not (public.eh_perfil('admin')
          or (public.eh_perfil('motorista') and (lin.motorista_id = auth.uid()
              or exists (select 1 from public.viagem_dia_onibus x
                          where x.viagem_dia_id = vl.id and x.onibus_id = lin.onibus_id and x.motorista_id = auth.uid()))))
  then
    raise exception 'Hoje só o motorista da linha % pode liberar a volta 20:30.', lin.nome using errcode = 'P0001';
  end if;
  if public.agora() < public.inicio_liberacao_2030(v_saida) then
    raise exception 'A volta 20:30 só pode ser liberada a partir das %.', public.hora_sp(public.inicio_liberacao_2030(v_saida))
      using errcode = 'P0001';
  end if;
  if public.agora() >= public.fim_reservas_2030(v_saida) then
    raise exception 'O horário para liberar a volta 20:30 terminou às %.', public.hora_sp(public.fim_reservas_2030(v_saida))
      using errcode = 'P0001';
  end if;

  select l.id, u.nome into v_id, v_quem
    from public.liberacoes_2030 l left join public.usuarios u on u.id = l.liberada_por where l.data = v_hoje;
  if found then
    raise exception 'A volta 20:30 já foi liberada hoje%.', coalesce(' por ' || v_quem, '') using errcode = 'P0001';
  end if;

  if vl.id is null then raise exception 'A linha % não tem volta das 22:00 hoje.', lin.nome using errcode = 'P0001'; end if;
  if vl.status = 'agendada' then
    raise exception 'A volta 20:30 só pode ser liberada depois que a lista das 22:00 fechar (às %).',
      public.hora_sp(vl.prazo_em) using errcode = 'P0001';
  end if;
  if vl.status <> 'prazo_fechado' then
    raise exception 'A volta das 22:00 já começou.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.viagem_dia_onibus x where x.viagem_dia_id = vl.id and x.onibus_id = lin.onibus_id) then
    raise exception 'O ônibus da linha % não está na volta das 22:00 dela.', lin.nome using errcode = 'P0001';
  end if;

  select * into s from public.situacao_22(v_hoje, v_saida, lin.onibus_id);
  v_minimo := greatest(1, s.reservas - (s.capacidade_total - s.capacidade_onibus));
  if v_minimo > s.capacidade_onibus then
    raise exception 'Hoje não dá: são % alunos às 22:00 e os outros ônibus têm só % lugares.',
      s.reservas, s.capacidade_total - s.capacidade_onibus using errcode = 'P0001';
  end if;

  begin
    insert into public.liberacoes_2030 (data, viagem_modelo_id, viagem_22_id, onibus_id, liberada_por, vagas_minimas, saida_em, liberada_em)
    values (v_hoje, m.id, vl.id, lin.onibus_id, auth.uid(), v_minimo, v_saida, public.agora())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'A volta 20:30 já foi liberada hoje.' using errcode = 'P0001';
  end;

  insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
  select r.aluno_id, 'volta_2030_liberada', 'Volta 20:30 liberada',
         'Quer voltar mais cedo? Reserve a volta das ' || to_char(v_saida at time zone 'America/Sao_Paulo', 'HH24:MI')
           || ' no app até as ' || public.hora_sp(public.fim_reservas_2030(v_saida)) || '. Ela confirma com ' || v_minimo
           || ' alunos; até lá, você continua na das 22:00.',
         jsonb_build_object('liberacao_id', v_id)
    from public.reservas r
   where r.status = 'ativa' and r.viagem_dia_id in (select id from public.voltas_22_do_dia(v_hoje, v_saida));
  return v_id;
end;
$$;

create or replace function public.reservar_volta_2030()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aluno uuid := auth.uid();
  l public.liberacoes_2030;
  v_qt int;
begin
  if v_aluno is null or not public.eh_perfil('aluno', 'admin') then
    raise exception 'Entre como aluno para reservar.' using errcode = 'P0001';
  end if;
  select * into l from public.liberacoes_2030 where data = public.hoje_sp() for update;
  if not found or l.status = 'cancelada' then
    raise exception 'A volta 20:30 não está liberada hoje.' using errcode = 'P0001';
  end if;
  if l.status = 'confirmada' then
    raise exception 'A volta 20:30 já fechou as vagas. Você continua na volta das 22:00.' using errcode = 'P0001';
  end if;
  if public.agora() >= public.fim_reservas_2030(l.saida_em) then
    raise exception 'As reservas da volta 20:30 fecharam às %.', public.hora_sp(public.fim_reservas_2030(l.saida_em))
      using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.reservas
                  where aluno_id = v_aluno and status = 'ativa'
                    and viagem_dia_id in (select id from public.voltas_22_do_dia(l.data, l.saida_em))) then
    raise exception 'A volta 20:30 é só para quem tem reserva na volta das 22:00 de Itaperuna.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.reservas_2030 where liberacao_id = l.id and aluno_id = v_aluno and status = 'aguardando') then
    return jsonb_build_object('confirmada', false);
  end if;

  insert into public.reservas_2030 (liberacao_id, aluno_id) values (l.id, v_aluno);
  select count(*) into v_qt from public.reservas_2030 where liberacao_id = l.id and status = 'aguardando';
  if v_qt >= l.vagas_minimas then
    perform public.confirmar_volta_2030(l.id);
    return jsonb_build_object('confirmada', true);
  end if;
  return jsonb_build_object('confirmada', false, 'faltam', l.vagas_minimas - v_qt);
end;
$$;

create or replace function public.minha_volta_2030()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_aluno uuid := auth.uid();
  l public.liberacoes_2030;
  v_minha text;
  v_na_22 boolean;
begin
  select * into l from public.liberacoes_2030 where data = public.hoje_sp();
  if not found then return null; end if;
  select status into v_minha from public.reservas_2030
   where liberacao_id = l.id and aluno_id = v_aluno order by criada_em desc limit 1;
  v_na_22 := exists (select 1 from public.reservas
                      where aluno_id = v_aluno and status = 'ativa'
                        and viagem_dia_id in (select id from public.voltas_22_do_dia(l.data, l.saida_em)));
  if v_minha is null and not v_na_22 then return null; end if;
  return jsonb_build_object(
    'status', l.status, 'saida_em', l.saida_em, 'reservas_ate', public.fim_reservas_2030(l.saida_em), 'vagas', l.vagas_minimas,
    'reservados', (select count(*) from public.reservas_2030 where liberacao_id = l.id and status in ('aguardando', 'confirmada')),
    'minha', v_minha, 'na_22', v_na_22,
    'prefixo', (select prefixo from public.onibus where id = l.onibus_id),
    'viagem_dia_id', l.viagem_dia_id);
end;
$$;

-- Confirmação: cria a 20:30 com o ônibus da linha, passa os confirmados para ela e
-- o ônibus deixa as 22:00. Volta das 22:00 que ficou sem ônibus: os alunos dela vão
-- para as outras linhas das 22:00 (de preferência a que tem o ponto deles).
create or replace function public.confirmar_volta_2030(p_liberacao uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  l public.liberacoes_2030;
  m public.viagens_modelo;
  v_viagens uuid[];
  v_motorista uuid;
  v_viagem uuid;
  v_vdo uuid;
  v_prefixo text;
  v_alvo uuid;
  a record;
  r22 public.reservas;
  w public.viagens_dia;
  r public.reservas;
begin
  select * into l from public.liberacoes_2030 where id = p_liberacao for update;
  if l.status <> 'aberta' then return l.viagem_dia_id; end if;
  select * into m from public.viagens_modelo where id = l.viagem_modelo_id;
  select prefixo into v_prefixo from public.onibus where id = l.onibus_id;
  v_viagens := array(select id from public.voltas_22_do_dia(l.data, l.saida_em));
  select motorista_id into v_motorista from public.viagem_dia_onibus
   where viagem_dia_id = l.viagem_22_id and onibus_id = l.onibus_id;

  insert into public.viagens_dia (viagem_modelo_id, data, cidade, sentido, nome, saida_em, duracao_min,
                                  abertura_em, prazo_em, bloqueia_ao_lotar, status, alocada_em)
  values (m.id, l.data, 'itaperuna', 'volta', m.nome, l.saida_em, m.duracao_min,
          l.liberada_em, greatest(public.agora(), l.liberada_em + interval '1 second'), false, 'prazo_fechado', public.agora())
  returning id into v_viagem;

  -- O ônibus deixa as voltas das 22:00 (a da linha e, se estava compartilhado, as outras) e faz a 20:30.
  delete from public.viagem_dia_onibus where onibus_id = l.onibus_id and viagem_dia_id = any (v_viagens);
  insert into public.viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id)
  values (v_viagem, l.onibus_id, v_motorista)
  returning id into v_vdo;

  for a in select * from public.reservas_2030 where liberacao_id = l.id and status = 'aguardando' loop
    select * into r22 from public.reservas
     where aluno_id = a.aluno_id and status = 'ativa' and viagem_dia_id = any (v_viagens)
     limit 1;
    update public.reservas set status = 'cancelada', cancelada_em = public.agora() where id = r22.id;
    insert into public.reservas (aluno_id, viagem_dia_id, viagem_dia_onibus_id, ponto_id, ponto_desembarque_id, alocada_em)
    values (a.aluno_id, v_viagem, v_vdo, r22.ponto_id, r22.ponto_desembarque_id, public.agora());
    update public.reservas_2030 set status = 'confirmada', atualizada_em = public.agora() where id = a.id;
    insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
    values (a.aluno_id, 'volta_2030_confirmada', 'Volta 20:30 confirmada! Ônibus ' || v_prefixo,
            'Vá para o ponto: o ônibus ' || v_prefixo || ' sai assim que todos embarcarem, mesmo antes das '
              || to_char(l.saida_em at time zone 'America/Sao_Paulo', 'HH24:MI') || '. Sua reserva das 22:00 foi liberada.',
            jsonb_build_object('viagem_dia_id', v_viagem));
  end loop;

  for w in
    select vd.* from public.viagens_dia vd
     where vd.id = any (v_viagens) and not exists (select 1 from public.viagem_dia_onibus x where x.viagem_dia_id = vd.id)
  loop
    for r in select * from public.reservas where viagem_dia_id = w.id and status = 'ativa' loop
      select vd2.id into v_alvo
        from public.viagens_dia vd2
       where vd2.id = any (v_viagens) and exists (select 1 from public.viagem_dia_onibus x where x.viagem_dia_id = vd2.id)
       order by coalesce(public.ponto_na_viagem(r.ponto_id, vd2.viagem_modelo_id, 'embarque'), false) desc,
                (select coalesce(sum(o.capacidade), 0) from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id
                  where x.viagem_dia_id = vd2.id)
                  - (select count(*) from public.reservas rr where rr.viagem_dia_id = vd2.id and rr.status = 'ativa') desc,
                vd2.nome
       limit 1;
      if v_alvo is not null then
        update public.reservas set viagem_dia_id = v_alvo, viagem_dia_onibus_id = null where id = r.id;
      end if;
    end loop;
    if not exists (select 1 from public.reservas where viagem_dia_id = w.id and status = 'ativa') then
      update public.viagens_dia
         set status = 'cancelada',
             ocorrencia_descricao = 'O ônibus desta linha adiantou para a volta 20:30; quem ficou foi para as outras linhas das 22:00.'
       where id = w.id;
    end if;
  end loop;

  -- Quem continua às 22:00 é distribuído nos ônibus que ficaram (avisa quem mudou de ônibus).
  for w in select vd.* from public.viagens_dia vd where vd.id = any (v_viagens) and vd.status <> 'cancelada' loop
    perform public.alocar_viagem_interno(w.id);
  end loop;

  update public.liberacoes_2030
     set status = 'confirmada', viagem_dia_id = v_viagem, encerrada_em = public.agora()
   where id = l.id;
  return v_viagem;
end;
$$;
