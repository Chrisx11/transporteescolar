-- =====================================================================
-- Permissão para adiantar fica na VOLTA das 22:00 (02/12/2026)
--
-- Antes ficava na ida da linha (17:00) e o ônibus e o motorista vinham da ida.
-- Agora a logística marca a volta das 22:00 da linha que vai adiantar; o ônibus
-- e o motorista são os dessa volta (vale também quando o ônibus foi colocado só
-- na volta). Marcar a ida continua aceito: vale para a volta da linha dela.
-- =====================================================================

-- A volta das 22:00 com a permissão no dia (com o ônibus e o motorista dela).
create or replace function public.linha_adiantar_2030(p_data date)
returns table (viagem_dia_id uuid, nome text, onibus_id uuid, motorista_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select vd.id,
         coalesce((select m.nome from public.viagens_modelo m where m.volta_modelo_id = vd.viagem_modelo_id limit 1), vd.nome),
         x.onibus_id, x.motorista_id
    from public.viagens_dia vd
    left join lateral (
      select y.onibus_id, y.motorista_id from public.viagem_dia_onibus y
       where y.viagem_dia_id = vd.id order by y.extra, y.criado_em limit 1) x on true
   where vd.data = p_data and vd.adiantar_2030 and vd.status <> 'cancelada'
   limit 1;
$$;

-- Volta que pode adiantar: é a volta de uma linha marcada "pode adiantar".
create or replace function public.volta_pode_adiantar(p_volta_modelo uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.viagens_modelo m where m.volta_modelo_id = p_volta_modelo and m.pode_adiantar);
$$;

-- Painel do dia: dar (ou tirar) a permissão a uma volta das 22:00. Dar a uma tira da outra.
create or replace function public.definir_adiantar_2030(p_viagem uuid, p_marcar boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.viagens_dia;
  lin record;
begin
  if not public.eh_perfil('semtransp', 'admin') then
    raise exception 'Só a Secretaria de Transportes dá a permissão para adiantar a rota.' using errcode = 'P0001';
  end if;
  select vd.* into v from public.viagens_dia vd where vd.id = p_viagem;
  if not found then raise exception 'Viagem não encontrada.' using errcode = 'P0001'; end if;
  -- Marcou a ida da linha: vale para a volta dela.
  if v.sentido = 'ida' then
    select w.* into v from public.viagens_dia w
      join public.viagens_modelo m on m.volta_modelo_id = w.viagem_modelo_id
     where m.id = v.viagem_modelo_id and m.pode_adiantar and w.data = v.data
     limit 1;
    if not found then
      raise exception 'Esta linha não está marcada como "pode adiantar para 20:30" em Linhas e horários.' using errcode = 'P0001';
    end if;
  end if;
  if not public.volta_pode_adiantar(v.viagem_modelo_id) then
    raise exception 'Esta linha não está marcada como "pode adiantar para 20:30" em Linhas e horários.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.liberacoes_2030 where data = v.data) then
    raise exception 'A volta 20:30 deste dia já foi liberada; não dá mais para trocar a linha.' using errcode = 'P0001';
  end if;
  if v.status not in ('agendada', 'prazo_fechado') then
    raise exception 'Esta volta já começou, foi encerrada ou cancelada.' using errcode = 'P0001';
  end if;

  if not p_marcar then
    update public.viagens_dia set adiantar_2030 = false where id = v.id and adiantar_2030;
    return;
  end if;
  if v.adiantar_2030 then return; end if;
  update public.viagens_dia set adiantar_2030 = false where data = v.data and adiantar_2030 and id <> v.id;
  update public.viagens_dia set adiantar_2030 = true where id = v.id;

  -- Avisa o motorista da volta (revezamento).
  select * into lin from public.linha_adiantar_2030(v.data);
  if lin.motorista_id is not null then
    insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
    values (lin.motorista_id, 'permissao_adiantar', 'Permissão para adiantar a volta',
            to_char(v.data, 'DD/MM') || ': a linha ' || v.nome || ' pode adiantar a volta das 22:00 para as 20:30. '
              || 'A partir das ' || public.hora_sp(public.inicio_liberacao_2030(
                   (v.data + coalesce((public.modelo_2030(v.data)).hora_saida, '20:30'::time)) at time zone 'America/Sao_Paulo'))
              || ', toque em "Liberar volta 20:30" no app para ver se dará a quantidade.',
            jsonb_build_object('viagem_dia_id', v.id));
  end if;
end;
$$;

-- Dados: a permissão já dada numa ida passa para a volta da linha.
do $$
declare
  v_voltas uuid[];
begin
  select array_agg(w.id) into v_voltas
    from public.viagens_dia v
    join public.viagens_modelo m on m.id = v.viagem_modelo_id
    join public.viagens_dia w on w.viagem_modelo_id = m.volta_modelo_id and w.data = v.data
   where v.adiantar_2030 and v.sentido = 'ida';
  update public.viagens_dia set adiantar_2030 = false where adiantar_2030 and sentido = 'ida';
  if v_voltas is not null then
    update public.viagens_dia set adiantar_2030 = true where id = any (v_voltas);
  end if;
end;
$$;

-- Liberar e a tela do motorista: a volta é a própria viagem com a permissão.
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
  select * into vl from public.viagens_dia where id = lin.viagem_dia_id and status in ('agendada', 'prazo_fechado');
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
  select * into vl from public.viagens_dia where id = lin.viagem_dia_id and status in ('agendada', 'prazo_fechado');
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
