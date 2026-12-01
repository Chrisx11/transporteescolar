-- =====================================================================
-- Linhas (01/12/2026)
--
-- Uma linha é um ônibus que faz a ida e, se tiver, a volta no mesmo dia:
-- a ida guarda qual é a volta dela (viagens_modelo.volta_modelo_id) ou fica
-- sem volta (o ônibus volta vazio). Para o aluno nada muda: ele reserva a ida
-- (a linha) e, separadamente, o horário da volta que quiser.
--
--  * O ônibus e o motorista escolhidos para a ida entram sozinhos na volta da
--    linha (escala semanal, Painel do dia, troca de motorista, retirada).
--  * Várias linhas podem levar à mesma volta (ex.: três idas das 17:00 de
--    Itaperuna e a volta das 22:00): a volta fica com os ônibus de todas elas.
--  * Juntar linhas num ônibus só (Compartilhar ônibus) vale para a ida e a
--    volta: se a volta não couber, a ida também não junta.
--  * Na volta, os alunos de cada ponto vão de preferência no ônibus da linha
--    que desce naquele ponto na ida (o ônibus que levou busca).
--  * Volta 20:30 de Itaperuna: as linhas marcadas "pode adiantar" recebem, no
--    Painel do dia, a "Permissão para adiantar rota" (uma por dia). Só o
--    motorista dessa linha libera; o ônibus é o dela e o mínimo é o que falta
--    para os outros ônibus das 22:00 levarem todos os que ficarem.
-- =====================================================================

alter table public.viagens_modelo
  add column if not exists volta_modelo_id uuid references public.viagens_modelo (id) on delete set null;
alter table public.viagens_modelo add column if not exists pode_adiantar boolean not null default false;
comment on column public.viagens_modelo.volta_modelo_id is 'Ida de uma linha: a volta que o mesmo ônibus faz (nulo = volta vazio).';
comment on column public.viagens_modelo.pode_adiantar is 'Linha de Itaperuna que pode receber a permissão de adiantar a volta 22:00 para 20:30.';

alter table public.viagens_dia add column if not exists adiantar_2030 boolean not null default false;
comment on column public.viagens_dia.adiantar_2030 is 'Permissão para adiantar rota (volta 20:30) dada pela logística a esta linha neste dia.';
create unique index if not exists viagens_dia_adiantar_2030_idx on public.viagens_dia (data) where adiantar_2030;

-- ---------------------------------------------------------------------
-- Validação da linha
-- ---------------------------------------------------------------------
create or replace function public.validar_linha()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.viagens_modelo;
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
  if new.cidade <> 'itaperuna' then new.pode_adiantar := false; end if;
  return new;
end;
$$;
drop trigger if exists viagens_modelo_validar_linha on public.viagens_modelo;
create trigger viagens_modelo_validar_linha before insert or update on public.viagens_modelo
  for each row execute function public.validar_linha();

-- ---------------------------------------------------------------------
-- O ônibus da ida também faz a volta da linha
-- ---------------------------------------------------------------------

-- Volta da linha no mesmo dia (só se ainda não começou).
create or replace function public.volta_da_linha_no_dia(p_ida uuid)
returns public.viagens_dia
language sql
stable
security definer
set search_path = public
as $$
  select w.* from public.viagens_dia v
    join public.viagens_modelo m on m.id = v.viagem_modelo_id
    join public.viagens_dia w on w.viagem_modelo_id = m.volta_modelo_id and w.data = v.data
   where v.id = p_ida and m.volta_modelo_id is not null and w.status in ('agendada', 'prazo_fechado')
   limit 1;
$$;

create or replace function public.parear_onibus_da_linha()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.viagens_dia;
  v_n int;
  v_cap int;
begin
  -- Saiu da ida: sai da volta, se nenhuma outra linha que leva a essa volta usa o ônibus.
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.onibus_id <> new.onibus_id) then
    w := public.volta_da_linha_no_dia(old.viagem_dia_id);
    if w.id is not null and not exists (
      select 1 from public.viagem_dia_onibus y
        join public.viagens_dia vi on vi.id = y.viagem_dia_id
        join public.viagens_modelo mi on mi.id = vi.viagem_modelo_id
       where y.onibus_id = old.onibus_id and y.id <> old.id and vi.data = w.data
         and mi.volta_modelo_id = w.viagem_modelo_id and vi.status <> 'cancelada')
    then
      delete from public.viagem_dia_onibus where viagem_dia_id = w.id and onibus_id = old.onibus_id and iniciada_em is null;
      if found and exists (select 1 from public.reservas where viagem_dia_id = w.id and status = 'ativa') then
        perform public.alocar_viagem_interno(w.id);
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and old.onibus_id <> new.onibus_id) then
    w := public.volta_da_linha_no_dia(new.viagem_dia_id);
    if w.id is null then return null; end if;
    if exists (select 1 from public.viagem_dia_onibus where viagem_dia_id = w.id and onibus_id = new.onibus_id) then
      -- Juntando linhas num ônibus só: a volta também precisa caber.
      if new.compartilhado then
        select count(*)::int into v_n from public.reservas where viagem_dia_id = w.id and status = 'ativa';
        select coalesce(sum(o.capacidade), 0)::int into v_cap
          from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id where x.viagem_dia_id = w.id;
        if v_n > v_cap then
          raise exception 'Não cabe na volta das %: são % aluno(s) para % lugares. Só dá para juntar as linhas se couber na ida e na volta.',
            public.hora_sp(w.saida_em), v_n, v_cap using errcode = 'P0001';
        end if;
      end if;
      return null;
    end if;
    begin
      insert into public.viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id)
      values (w.id, new.onibus_id, new.motorista_id)
      on conflict (viagem_dia_id, onibus_id) do nothing;
    exception when sqlstate 'P0001' then
      return null; -- conflito de horário na volta: a ida fica; o painel mostra a volta sem ônibus
    end;
    if exists (select 1 from public.reservas where viagem_dia_id = w.id and status = 'ativa') then
      perform public.alocar_viagem_interno(w.id);
    end if;
  elsif tg_op = 'UPDATE' and new.motorista_id is distinct from old.motorista_id then
    w := public.volta_da_linha_no_dia(new.viagem_dia_id);
    if w.id is not null then
      begin
        update public.viagem_dia_onibus set motorista_id = new.motorista_id
         where viagem_dia_id = w.id and onibus_id = new.onibus_id and iniciada_em is null
           and motorista_id is not distinct from old.motorista_id;
      exception when sqlstate 'P0001' then
        null;
      end;
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists viagem_dia_onibus_linha on public.viagem_dia_onibus;
create trigger viagem_dia_onibus_linha
  after insert or delete or update of onibus_id, motorista_id on public.viagem_dia_onibus
  for each row execute function public.parear_onibus_da_linha();

-- Escala do dia: a volta recebe também os ônibus das idas das linhas dela
-- (vale qualquer que seja a ordem em que as viagens do dia foram criadas).
create or replace function public.copiar_escala_para_dia(p_viagem uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.viagens_dia;
  e record;
  n int := 0;
begin
  select * into v from public.viagens_dia where id = p_viagem;
  for e in
    select em.onibus_id, em.motorista_id
      from public.escala_modelo em
      join public.onibus o on o.id = em.onibus_id
     where em.viagem_modelo_id = v.viagem_modelo_id
       and em.dia_semana = public.dia_semana_iso(v.data)
       and o.situacao = 'ativo'
  loop
    begin
      insert into public.viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id)
      values (v.id, e.onibus_id, e.motorista_id)
      on conflict (viagem_dia_id, onibus_id) do nothing;
      n := n + 1;
    exception when sqlstate 'P0001' then
      null; -- conflito de horário: fica de fora, o painel mostra a viagem sem ônibus
    end;
  end loop;

  for e in
    select distinct on (y.onibus_id) y.onibus_id, y.motorista_id
      from public.viagem_dia_onibus y
      join public.viagens_dia vi on vi.id = y.viagem_dia_id
      join public.viagens_modelo mi on mi.id = vi.viagem_modelo_id
      join public.onibus o on o.id = y.onibus_id
     where vi.data = v.data and mi.volta_modelo_id = v.viagem_modelo_id and vi.status <> 'cancelada' and o.situacao = 'ativo'
     order by y.onibus_id, y.extra, y.criado_em
  loop
    begin
      insert into public.viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id)
      values (v.id, e.onibus_id, e.motorista_id)
      on conflict (viagem_dia_id, onibus_id) do nothing;
      n := n + 1;
    exception when sqlstate 'P0001' then
      null;
    end;
  end loop;
  return n;
end;
$$;

-- Mudou a volta da linha: os dias já criados recebem os ônibus da ida na volta nova.
create or replace function public.ao_mudar_linha()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.viagens_dia;
begin
  if new.volta_modelo_id is null or new.volta_modelo_id is not distinct from old.volta_modelo_id then return null; end if;
  for w in
    select * from public.viagens_dia
     where viagem_modelo_id = new.volta_modelo_id and data >= public.hoje_sp() and status in ('agendada', 'prazo_fechado')
  loop
    perform public.copiar_escala_para_dia(w.id);
    if exists (select 1 from public.reservas where viagem_dia_id = w.id and status = 'ativa') then
      perform public.alocar_viagem_interno(w.id);
    end if;
  end loop;
  return null;
end;
$$;
drop trigger if exists viagens_modelo_linha on public.viagens_modelo;
create trigger viagens_modelo_linha after update of volta_modelo_id on public.viagens_modelo
  for each row execute function public.ao_mudar_linha();

-- ---------------------------------------------------------------------
-- Distribuição: na volta, o ônibus da linha que desceu no ponto busca.
-- ---------------------------------------------------------------------
create or replace function public.alocar_viagem_interno(p_viagem uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.viagens_dia;
  ids uuid[];
  frota uuid[];
  pref int;
  prefixos text[];
  livres int[];
  n int;
  atual int := 1;
  alvo int;
  i int;
  g record;
  restante int;
  k int;
  v_total int := 0;
  v_avisar boolean;
  v_antes jsonb;
begin
  select * into v from public.viagens_dia where id = p_viagem for update;

  -- Ônibus compartilhado: os lugares livres descontam os alunos das outras linhas que ele atende.
  select array_agg(x.id order by o.capacidade desc, o.prefixo),
         array_agg(x.onibus_id order by o.capacidade desc, o.prefixo),
         array_agg(o.prefixo order by o.capacidade desc, o.prefixo),
         array_agg(greatest(0, o.capacidade - case when x.compartilhado then
                     (select count(*) from public.reservas r2
                       where r2.status = 'ativa' and r2.viagem_dia_onibus_id in (select public.companheiros(x.id)))::int
                     else 0 end) order by o.capacidade desc, o.prefixo)
    into ids, frota, prefixos, livres
    from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id
   where x.viagem_dia_id = p_viagem;
  n := coalesce(array_length(ids, 1), 0);

  -- Guarda a alocação anterior para avisar só quem mudou.
  select coalesce(jsonb_object_agg(id, viagem_dia_onibus_id), '{}'::jsonb) into v_antes
    from public.reservas where viagem_dia_id = p_viagem and status = 'ativa';

  update public.reservas set viagem_dia_onibus_id = null where viagem_dia_id = p_viagem and status = 'ativa';

  if n > 0 then
    for g in
      select r.ponto_id, count(*)::int as qt
        from public.reservas r left join public.pontos p on p.id = r.ponto_id
       where r.viagem_dia_id = p_viagem and r.status = 'ativa'
       group by r.ponto_id, p.nome
       order by public.ordem_ponto(v.viagem_modelo_id, r.ponto_id) nulls last, p.nome nulls last
    loop
      alvo := null;
      -- Volta: de preferência o ônibus da linha que desceu neste ponto na ida (quem levou busca).
      pref := null;
      if v.sentido = 'volta' and g.ponto_id is not null then
        for i in 1..n loop
          if exists (
            select 1 from public.viagem_dia_onibus y
              join public.viagens_dia vi on vi.id = y.viagem_dia_id
              join public.viagens_modelo mi on mi.id = vi.viagem_modelo_id
              join public.viagem_pontos vp on vp.viagem_modelo_id = vi.viagem_modelo_id
                                          and vp.tipo = 'desembarque' and vp.ponto_id = g.ponto_id
             where y.onibus_id = frota[i] and vi.data = v.data and mi.volta_modelo_id = v.viagem_modelo_id
               and vi.status <> 'cancelada')
          then
            pref := i;
            exit;
          end if;
        end loop;
      end if;
      if pref is not null and livres[pref] >= g.qt then
        alvo := pref;
      elsif livres[atual] >= g.qt then
        alvo := atual;
      else
        for i in 1..n loop
          if livres[i] >= g.qt then alvo := i; exit; end if;
        end loop;
      end if;

      if alvo is not null then
        update public.reservas set viagem_dia_onibus_id = ids[alvo], alocada_em = public.agora()
         where viagem_dia_id = p_viagem and status = 'ativa' and ponto_id is not distinct from g.ponto_id;
        livres[alvo] := livres[alvo] - g.qt;
        atual := alvo;
      else
        -- Divide o ponto: enche o ônibus com mais lugares, depois o próximo.
        restante := g.qt;
        while restante > 0 loop
          alvo := 1;
          for i in 2..n loop
            if livres[i] > livres[alvo] then alvo := i; end if;
          end loop;
          k := case when livres[alvo] > 0 then least(livres[alvo], restante) else 1 end;
          update public.reservas set viagem_dia_onibus_id = ids[alvo], alocada_em = public.agora()
           where id in (select id from public.reservas
                         where viagem_dia_id = p_viagem and status = 'ativa'
                           and ponto_id is not distinct from g.ponto_id and viagem_dia_onibus_id is null
                         order by criada_em limit k);
          livres[alvo] := livres[alvo] - k;
          restante := restante - k;
          atual := alvo;
        end loop;
      end if;
      v_total := v_total + g.qt;
    end loop;
  end if;

  update public.viagens_dia set alocada_em = public.agora() where id = p_viagem;

  -- Aviso "Seu ônibus" (só depois do prazo): para quem ainda não foi avisado e para quem mudou de ônibus.
  v_avisar := v.status <> 'agendada';
  if v_avisar then
    insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
    select r.aluno_id, 'onibus_atribuido',
           'Seu ônibus: ' || o.prefixo,
           v.nome || ' (' || case v.cidade when 'campos' then 'Campos' else 'Itaperuna' end || ') — saída às '
             || to_char(v.saida_em at time zone 'America/Sao_Paulo', 'HH24:MI')
             || '. Ônibus ' || o.prefixo || ' (placa ' || o.placa || ')'
             || coalesce(', motorista ' || mu.nome, '')
             || coalesce('. Embarque: ' || p.nome, '') || '.',
           jsonb_build_object('viagem_dia_id', v.id, 'reserva_id', r.id)
      from public.reservas r
      join public.viagem_dia_onibus x on x.id = r.viagem_dia_onibus_id
      join public.onibus o on o.id = x.onibus_id
      left join public.pontos p on p.id = r.ponto_id
      left join public.usuarios mu on mu.id = x.motorista_id
     where r.viagem_dia_id = p_viagem and r.status = 'ativa'
       and (r.avisado_em is null or r.viagem_dia_onibus_id::text is distinct from (v_antes ->> r.id::text));
    update public.reservas set avisado_em = public.agora()
     where viagem_dia_id = p_viagem and status = 'ativa' and viagem_dia_onibus_id is not null
       and (avisado_em is null or viagem_dia_onibus_id::text is distinct from (v_antes ->> id::text));
  end if;

  return v_total;
end;
$$;

-- ---------------------------------------------------------------------
-- Volta 20:30: permissão para adiantar rota (uma linha por dia)
-- ---------------------------------------------------------------------

-- Linha com a permissão no dia, com o ônibus escolhido dela e o motorista.
create or replace function public.linha_adiantar_2030(p_data date)
returns table (viagem_dia_id uuid, nome text, onibus_id uuid, motorista_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select vd.id, vd.nome, x.onibus_id, x.motorista_id
    from public.viagens_dia vd
    left join lateral (
      select y.onibus_id, y.motorista_id from public.viagem_dia_onibus y
       where y.viagem_dia_id = vd.id order by y.extra, y.criado_em limit 1) x on true
   where vd.data = p_data and vd.adiantar_2030 and vd.status <> 'cancelada'
   limit 1;
$$;

-- Painel do dia: dar (ou tirar) a permissão a uma linha. Dar a uma tira da outra.
create or replace function public.definir_adiantar_2030(p_viagem uuid, p_marcar boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.viagens_dia;
  v_pode boolean;
  lin record;
begin
  if not public.eh_perfil('semtransp', 'admin') then
    raise exception 'Só a Secretaria de Transportes dá a permissão para adiantar a rota.' using errcode = 'P0001';
  end if;
  select vd.* into v from public.viagens_dia vd where vd.id = p_viagem;
  if not found then raise exception 'Viagem não encontrada.' using errcode = 'P0001'; end if;
  select pode_adiantar into v_pode from public.viagens_modelo where id = v.viagem_modelo_id;
  if not coalesce(v_pode, false) then
    raise exception 'Esta linha não está marcada como "pode adiantar para 20:30" em Linhas e horários.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.liberacoes_2030 where data = v.data) then
    raise exception 'A volta 20:30 deste dia já foi liberada; não dá mais para trocar a linha.' using errcode = 'P0001';
  end if;
  if v.status not in ('agendada', 'prazo_fechado', 'em_andamento', 'encerrada') then
    raise exception 'Esta viagem está cancelada.' using errcode = 'P0001';
  end if;

  if not p_marcar then
    update public.viagens_dia set adiantar_2030 = false where id = v.id and adiantar_2030;
    return;
  end if;
  if v.adiantar_2030 then return; end if;
  update public.viagens_dia set adiantar_2030 = false where data = v.data and adiantar_2030 and id <> v.id;
  update public.viagens_dia set adiantar_2030 = true where id = v.id;

  -- Avisa o motorista da linha (revezamento).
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
  v22 public.viagens_dia;
  l public.liberacoes_2030;
  lin record;
  v_saida timestamptz;
  v_reservas int;
  v_total int;
  v_cap int;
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
  v22 := public.viagem_22_do_dia(v_hoje, v_saida);
  select * into lin from public.linha_adiantar_2030(v_hoje);
  select * into l from public.liberacoes_2030 where data = v_hoje;

  -- Vê: a logística, o motorista da linha com a permissão e quem liberou.
  v_pode := public.eh_perfil('semtransp', 'admin')
    or (auth.uid() is not null and lin.motorista_id = auth.uid())
    or exists (select 1 from public.viagem_dia_onibus x
                where x.viagem_dia_id = v22.id and x.onibus_id = lin.onibus_id and x.motorista_id = auth.uid())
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

  select count(*) into v_reservas from public.reservas where viagem_dia_id = v22.id and status = 'ativa';
  select coalesce(sum(o.capacidade), 0) into v_total
    from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id where x.viagem_dia_id = v22.id;
  select o.capacidade, o.prefixo, o.placa into v_cap, v_prefixo, v_placa
    from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id
   where x.viagem_dia_id = v22.id and x.onibus_id = lin.onibus_id;
  if v_cap is not null then
    v_minimo := greatest(1, v_reservas - (v_total - v_cap));
    v_onibus := jsonb_build_array(jsonb_build_object(
      'id', lin.onibus_id, 'prefixo', v_prefixo, 'placa', v_placa, 'capacidade', v_cap,
      'fica', v_total - v_cap, 'minimo', v_minimo, 'possivel', v_minimo <= v_cap));
  end if;

  if lin.viagem_dia_id is null then
    v_motivo := 'A logística ainda não deu, no Painel do dia, a permissão para adiantar a rota hoje.';
  elsif lin.onibus_id is null then
    v_motivo := 'A linha ' || lin.nome || ' ainda não tem ônibus hoje.';
  elsif v22.id is null then
    v_motivo := 'Não há volta das 22:00 de Itaperuna hoje.';
  elsif public.agora() >= public.fim_reservas_2030(v_saida) then
    v_motivo := 'O horário para liberar a volta ' || to_char(v_saida at time zone 'America/Sao_Paulo', 'HH24:MI')
                || ' terminou às ' || to_char(public.fim_reservas_2030(v_saida) at time zone 'America/Sao_Paulo', 'HH24:MI') || '.';
  elsif public.agora() < public.inicio_liberacao_2030(v_saida) then
    v_motivo := 'Dá para liberar a partir das '
                || to_char(public.inicio_liberacao_2030(v_saida) at time zone 'America/Sao_Paulo', 'HH24:MI')
                || ', para ver se dará a quantidade.';
  elsif v22.status = 'agendada' then
    v_motivo := 'Dá para liberar depois que a lista das 22:00 fechar (às '
                || to_char(v22.prazo_em at time zone 'America/Sao_Paulo', 'HH24:MI') || ').';
  elsif v22.status <> 'prazo_fechado' then
    v_motivo := 'A volta das 22:00 já começou.';
  elsif v_cap is null then
    v_motivo := 'O ônibus da linha ' || lin.nome || ' não está na volta das 22:00.';
  elsif v_minimo > v_cap then
    v_motivo := 'Hoje não dá: são ' || v_reservas || ' alunos às 22:00 e os outros ônibus têm só ' || (v_total - v_cap) || ' lugares.';
  end if;

  return jsonb_build_object(
    'existe', true, 'pode_ver', true, 'saida_em', v_saida, 'liberacao', null, 'linha', lin.nome,
    'reservas_ate', public.fim_reservas_2030(v_saida), 'liberar_de', public.inicio_liberacao_2030(v_saida),
    'pode_liberar', v_motivo is null, 'motivo', v_motivo,
    'reservas_22', v_reservas, 'capacidade_22', v_total, 'onibus', v_onibus);
end;
$$;

-- O motorista da linha com a permissão libera. Ônibus = o da linha; mínimo = o que
-- falta para os outros ônibus das 22:00 levarem todos os que ficarem.
-- (Os parâmetros ficaram só para compatibilidade e são ignorados.)
drop function if exists public.liberar_volta_2030(uuid, int);
create or replace function public.liberar_volta_2030(p_onibus uuid default null, p_vagas int default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hoje date := public.hoje_sp();
  m public.viagens_modelo;
  v22 public.viagens_dia;
  lin record;
  v_saida timestamptz;
  v_reservas int;
  v_total int;
  v_cap int;
  v_minimo int;
  v_id uuid;
  v_quem text;
begin
  select * into lin from public.linha_adiantar_2030(v_hoje);
  m := public.modelo_2030(v_hoje);
  if m.id is null then raise exception 'Não há volta 20:30 hoje.' using errcode = 'P0001'; end if;
  v_saida := (v_hoje + m.hora_saida) at time zone 'America/Sao_Paulo';
  v22 := public.viagem_22_do_dia(v_hoje, v_saida);

  if lin.viagem_dia_id is null then
    raise exception 'A logística ainda não deu a permissão para adiantar a rota hoje.' using errcode = 'P0001';
  end if;
  if not (public.eh_perfil('admin')
          or (public.eh_perfil('motorista') and (lin.motorista_id = auth.uid()
              or exists (select 1 from public.viagem_dia_onibus x
                          where x.viagem_dia_id = v22.id and x.onibus_id = lin.onibus_id and x.motorista_id = auth.uid()))))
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

  if v22.id is null then raise exception 'Não há volta das 22:00 de Itaperuna hoje.' using errcode = 'P0001'; end if;
  if v22.status = 'agendada' then
    raise exception 'A volta 20:30 só pode ser liberada depois que a lista das 22:00 fechar (às %).',
      public.hora_sp(v22.prazo_em) using errcode = 'P0001';
  end if;
  if v22.status <> 'prazo_fechado' then
    raise exception 'A volta das 22:00 já começou.' using errcode = 'P0001';
  end if;

  select o.capacidade into v_cap
    from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id
   where x.viagem_dia_id = v22.id and x.onibus_id = lin.onibus_id;
  if not found then
    raise exception 'O ônibus da linha % não está na volta das 22:00.', lin.nome using errcode = 'P0001';
  end if;
  select count(*) into v_reservas from public.reservas where viagem_dia_id = v22.id and status = 'ativa';
  select coalesce(sum(o.capacidade), 0) into v_total
    from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id where x.viagem_dia_id = v22.id;
  v_minimo := greatest(1, v_reservas - (v_total - v_cap));
  if v_minimo > v_cap then
    raise exception 'Hoje não dá: são % alunos às 22:00 e os outros ônibus têm só % lugares.', v_reservas, v_total - v_cap
      using errcode = 'P0001';
  end if;

  begin
    insert into public.liberacoes_2030 (data, viagem_modelo_id, viagem_22_id, onibus_id, liberada_por, vagas_minimas, saida_em, liberada_em)
    values (v_hoje, m.id, v22.id, lin.onibus_id, auth.uid(), v_minimo, v_saida, public.agora())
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
    from public.reservas r where r.viagem_dia_id = v22.id and r.status = 'ativa';
  return v_id;
end;
$$;

grant execute on function public.liberar_volta_2030(uuid, int), public.definir_adiantar_2030(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- Linhas que já existem (dados de 01/12/2026, pelos nomes cadastrados)
-- ---------------------------------------------------------------------
do $$
declare
  par record;
begin
  for par in
    select * from (values
      ('campos', 'CAMPOS MANHÃ', 'CAMPOS VOLTA 12H', false),
      ('campos', 'CAMPOS NOITE CENTRO', 'CAMPOS VOLTA TARDE', false),
      ('campos', 'CAMPOS NOITE 28 DE MARÇO', 'CAMPOS VOLTA NOITE', false),
      ('itaperuna', 'ONIBUS IFF', 'VOLTA 18:30', false),
      ('itaperuna', 'ONIBUS UNIG', 'VOLTA NOITE 22:00', true),
      ('itaperuna', 'ONIBUS REDENTOR E IPE', 'VOLTA NOITE 22:00', true),
      ('itaperuna', 'ONIBUS FUNDAÇÃO E SENAI', 'VOLTA NOITE 22:00', true)) as t (cidade, ida, volta, adiantar)
  loop
    update public.viagens_modelo i
       set volta_modelo_id = w.id, pode_adiantar = par.adiantar
      from public.viagens_modelo w
     where i.cidade = par.cidade::public.cidade and i.sentido = 'ida' and i.nome = par.ida and i.volta_modelo_id is null
       and w.cidade = par.cidade::public.cidade and w.sentido = 'volta' and w.nome = par.volta;
  end loop;
  -- Horários passados pela SEMTRANSP: volta tarde de Campos 18:20 e volta de Itaperuna 18:30.
  update public.viagens_modelo set hora_saida = '18:20'
   where cidade = 'campos' and sentido = 'volta' and nome = 'CAMPOS VOLTA TARDE' and hora_saida = '18:15';
  update public.viagens_modelo set hora_saida = '18:30'
   where cidade = 'itaperuna' and sentido = 'volta' and nome = 'VOLTA 18:30' and hora_saida = '18:20';
end;
$$;
