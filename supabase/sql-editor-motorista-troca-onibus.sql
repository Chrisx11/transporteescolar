-- =====================================================================
-- Motorista troca de ônibus pelo app (02/12/2026)
--
-- Ônibus com defeito (ex.: chegou ao destino e não dá para voltar nele): o
-- motorista escolhe outro ônibus no app. A troca vale para aquele trecho e para
-- os trechos seguintes do dia que ele faria com o mesmo ônibus (e para as linhas
-- que dividem o ônibus compartilhado). Os alunos continuam no trecho (a lista vai
-- junto), o QR do ônibus novo passa a valer e o do antigo não; o Painel do dia
-- mostra a troca e o motivo; os alunos já avisados do ônibus recebem o novo.
-- =====================================================================
alter table public.viagem_dia_onibus
  add column if not exists onibus_trocado_de uuid, -- sem chave estrangeira: uma segunda ligação com onibus confundiria as consultas do app
  add column if not exists troca_motivo text,
  add column if not exists trocado_em timestamptz;
comment on column public.viagem_dia_onibus.onibus_trocado_de is 'Ônibus que fazia este trecho antes da troca feita pelo motorista.';

-- Durante a troca (app.troca_onibus_de = ônibus antigo), os trechos ainda com o
-- ônibus antigo não contam como conflito de horário.
create or replace function public.validar_viagem_dia_onibus()
returns trigger
language plpgsql
as $$
declare
  v public.viagens_dia;
  c record;
begin
  select * into v from public.viagens_dia where id = new.viagem_dia_id;
  select vd.nome, vd.cidade, vd.saida_em, (x.onibus_id = new.onibus_id) as mesmo_onibus
    into c
    from public.viagem_dia_onibus x
    join public.viagens_dia vd on vd.id = x.viagem_dia_id
   where x.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
     and x.viagem_dia_id <> new.viagem_dia_id
     and vd.status not in ('cancelada')
     and x.onibus_id::text is distinct from nullif(current_setting('app.troca_onibus_de', true), '')
     and (x.onibus_id = new.onibus_id or (new.motorista_id is not null and x.motorista_id = new.motorista_id))
     and vd.saida_em < v.saida_em + make_interval(mins => v.duracao_min)
     and v.saida_em < vd.saida_em + make_interval(mins => vd.duracao_min)
     -- Mesmo ônibus compartilhado, mesma cidade e sentido, até 30 min de diferença: pode.
     and not (new.compartilhado and x.compartilhado and x.onibus_id = new.onibus_id
              and vd.cidade = v.cidade and vd.sentido = v.sentido and vd.data = v.data
              and abs(extract(epoch from (vd.saida_em - v.saida_em))) <= 30 * 60)
   limit 1;
  if found then
    raise exception 'Conflito de horário: % já está em "%" (%) às %.%',
      case when c.mesmo_onibus then 'este ônibus' else 'este motorista' end,
      c.nome, c.cidade, to_char(c.saida_em at time zone 'America/Sao_Paulo', 'HH24:MI'),
      case when c.mesmo_onibus and not new.compartilhado
           then ' Para usar o mesmo ônibus nas duas linhas, marque "Compartilhar ônibus" nas duas.' else '' end
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Na troca feita pelo motorista, a volta da linha já entra no mesmo pacote: não refaz o par.
create or replace function public.parear_onibus_da_linha()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.viagens_dia;
begin
  if coalesce(current_setting('app.troca_onibus_de', true), '') <> '' then return null; end if;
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

create or replace function public.trocar_onibus_motorista(p_vdo uuid, p_onibus uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  x public.viagem_dia_onibus;
  v public.viagens_dia;
  o public.onibus;
  v_antigo public.onibus;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_ids uuid[];
  c record;
  v_lotados text := '';
  v_avisados int := 0;
begin
  select * into x from public.viagem_dia_onibus where id = p_vdo for update;
  if not found then raise exception 'Viagem não encontrada.' using errcode = 'P0001'; end if;
  if not (public.eh_motorista_do_onibus_dia(p_vdo) or public.eh_perfil('semtransp', 'admin')) then
    raise exception 'Você não está na escala desta viagem.' using errcode = 'P0001';
  end if;
  select * into v from public.viagens_dia where id = x.viagem_dia_id;
  if x.encerrada_em is not null or v.status in ('encerrada', 'cancelada') then
    raise exception 'Esta viagem já foi encerrada ou cancelada.' using errcode = 'P0001';
  end if;
  if v_motivo is null then raise exception 'Diga o motivo da troca.' using errcode = 'P0001'; end if;

  select * into o from public.onibus where id = p_onibus;
  if not found then raise exception 'Escolha o ônibus novo.' using errcode = 'P0001'; end if;
  if o.id = x.onibus_id then raise exception 'Este já é o ônibus da viagem.' using errcode = 'P0001'; end if;
  if o.situacao <> 'ativo' then
    raise exception 'O ônibus % está em manutenção.', o.prefixo using errcode = 'P0001';
  end if;
  select * into v_antigo from public.onibus where id = x.onibus_id;

  -- Este trecho, os seguintes do dia com o mesmo ônibus e motorista e as linhas que dividem o ônibus.
  select array_agg(y.id) into v_ids
    from public.viagem_dia_onibus y
    join public.viagens_dia w on w.id = y.viagem_dia_id
   where y.id = p_vdo
      or (w.data = v.data and y.onibus_id = x.onibus_id and y.motorista_id is not distinct from x.motorista_id
          and y.encerrada_em is null and w.status not in ('encerrada', 'cancelada')
          and (w.saida_em >= v.saida_em or y.id in (select public.companheiros(p_vdo))));

  select w.nome, w.saida_em into c
    from public.viagem_dia_onibus y join public.viagens_dia w on w.id = y.viagem_dia_id
   where y.id = any (v_ids)
     and exists (select 1 from public.viagem_dia_onibus z where z.viagem_dia_id = y.viagem_dia_id and z.onibus_id = p_onibus)
   limit 1;
  if found then
    raise exception 'O ônibus % já está na viagem % (%). Fale com a logística.', o.prefixo, c.nome, public.hora_sp(c.saida_em)
      using errcode = 'P0001';
  end if;

  perform set_config('app.troca_onibus_de', x.onibus_id::text, true);
  update public.viagem_dia_onibus
     set onibus_id = p_onibus, onibus_trocado_de = x.onibus_id, troca_motivo = v_motivo, trocado_em = public.agora()
   where id = any (v_ids);
  perform set_config('app.troca_onibus_de', '', true);

  -- Ônibus novo menor: avisa o motorista (os alunos continuam na lista; a logística redistribui).
  for c in
    select w.nome, public.hora_sp(w.saida_em) as hora, count(r.id)::int as n
      from public.viagem_dia_onibus y
      join public.viagens_dia w on w.id = y.viagem_dia_id
      join public.reservas r on r.viagem_dia_onibus_id = y.id and r.status = 'ativa'
     where y.id = any (v_ids)
     group by w.nome, w.saida_em
    having count(r.id) > o.capacidade
  loop
    v_lotados := v_lotados || format(' %s (%s): %s alunos.', c.nome, c.hora, c.n);
  end loop;

  -- Alunos que já sabiam o ônibus (prazo fechado) e ainda não embarcaram recebem o novo.
  insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
  select r.aluno_id, 'onibus_alterado', 'Seu ônibus mudou: ' || o.prefixo,
         'A viagem ' || w.nome || ' das ' || public.hora_sp(w.saida_em) || ' agora é no ônibus ' || o.prefixo
           || coalesce(' (placa ' || o.placa || ')', '') || ', no lugar do ' || coalesce(v_antigo.prefixo, 'anterior')
           || '. Leia o QR do ônibus novo.',
         jsonb_build_object('viagem_dia_id', w.id)
    from public.reservas r
    join public.viagem_dia_onibus y on y.id = r.viagem_dia_onibus_id
    join public.viagens_dia w on w.id = y.viagem_dia_id
   where y.id = any (v_ids) and r.status = 'ativa' and w.status <> 'agendada'
     and not exists (select 1 from public.embarques e where e.reserva_id = r.id);
  get diagnostics v_avisados = row_count;

  return jsonb_build_object(
    'trechos', coalesce(array_length(v_ids, 1), 0),
    'avisados', v_avisados,
    'prefixo', o.prefixo,
    'lotacao', case when v_lotados = '' then null
                    else 'O ônibus ' || o.prefixo || ' tem ' || o.capacidade || ' lugares e não cabe todo mundo em:' || v_lotados
                         || ' Avise a logística.' end);
end;
$$;
revoke all on function public.trocar_onibus_motorista(uuid, uuid, text) from public, anon;
grant execute on function public.trocar_onibus_motorista(uuid, uuid, text) to authenticated;

-- Ônibus que o motorista pode escolher na troca (ativos), com os lugares e,
-- se já estiver em outra viagem no mesmo horário, qual é.
create or replace function public.onibus_para_troca(p_vdo uuid)
returns table (id uuid, prefixo text, placa text, capacidade int, ocupado text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  x public.viagem_dia_onibus;
  v public.viagens_dia;
begin
  select * into x from public.viagem_dia_onibus vx where vx.id = p_vdo;
  if not found or not (public.eh_motorista_do_onibus_dia(p_vdo) or public.eh_perfil('semtransp', 'admin')) then return; end if;
  select * into v from public.viagens_dia vv where vv.id = x.viagem_dia_id;
  return query
    select o.id, o.prefixo, o.placa, o.capacidade,
           (select w.nome || ' às ' || public.hora_sp(w.saida_em)
              from public.viagem_dia_onibus y join public.viagens_dia w on w.id = y.viagem_dia_id
             where y.onibus_id = o.id and w.data = v.data and w.status not in ('cancelada', 'encerrada')
               and y.encerrada_em is null and w.saida_em < v.saida_em + make_interval(mins => v.duracao_min)
               and v.saida_em < w.saida_em + make_interval(mins => w.duracao_min)
             limit 1)
      from public.onibus o
     where o.situacao = 'ativo' and o.id <> x.onibus_id
     order by o.prefixo;
end;
$$;
revoke all on function public.onibus_para_troca(uuid) from public, anon;
grant execute on function public.onibus_para_troca(uuid) to authenticated;

-- QR de um ônibus cujo trecho do aluno já foi encerrado (ex.: fez a ida nele e trocou de
-- ônibus na volta): diz qual é o ônibus da viagem aberta, em vez de "já encerrou".
create or replace function public.embarcar_qr(p_token text, p_lat double precision default null,
                                              p_lng double precision default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aluno uuid := auth.uid();
  o public.onibus;
  r public.reservas;
  v public.viagens_dia;
  v_vdo uuid;
  v_antes int := public.parametro_num('qr_janela_antes_min', 60)::int;
  v_dist_max int := public.parametro_num('qr_distancia_max_m', 200)::int;
  v_validade int := public.parametro_num('localizacao_motorista_validade_min', 10)::int;
  v_meu_prefixo text;
  v_ocupados int;
  v_trocou uuid;
  loc public.localizacao_motorista;
  v_dist double precision;
  v_verificado boolean := false;
  v_embarque public.embarques;
  v_achou boolean;
  v_fechada boolean := false;
begin
  if v_aluno is null or not exists (select 1 from public.alunos where usuario_id = v_aluno) then
    raise exception 'Entre como aluno para confirmar o embarque.' using errcode = 'P0001';
  end if;

  select * into o from public.onibus where qr_token = p_token;
  if not found then raise exception 'Este QR code não é de um ônibus do sistema.' using errcode = 'P0001'; end if;

  -- Reserva do aluno, hoje, numa viagem que tem este ônibus: primeiro os trechos ainda
  -- não encerrados e já na janela; entre eles, o mais próximo do horário atual.
  select r2.* into r
    from public.reservas r2
    join public.viagens_dia v2 on v2.id = r2.viagem_dia_id
    join public.viagem_dia_onibus x on x.viagem_dia_id = v2.id and x.onibus_id = o.id
   where r2.aluno_id = v_aluno and r2.status = 'ativa' and v2.data = public.hoje_sp()
     and v2.status <> 'cancelada'
   order by x.encerrada_em is not null or v2.status = 'encerrada',
            public.agora() < public.inicio_embarque(v2.id, v_antes),
            abs(extract(epoch from v2.saida_em - public.agora()))
   limit 1
   for update of r2;
  v_achou := found;
  -- Só achou trecho já encerrado deste ônibus (ex.: ele fez a ida e trocou de ônibus
  -- para a volta): procura antes a viagem aberta do aluno para dizer o ônibus certo.
  if v_achou then
    v_fechada := exists (select 1 from public.viagens_dia v2 where v2.id = r.viagem_dia_id and v2.status = 'encerrada')
              or exists (select 1 from public.viagem_dia_onibus x
                          where x.viagem_dia_id = r.viagem_dia_id and x.onibus_id = o.id and x.encerrada_em is not null);
  end if;

  if not v_achou or v_fechada then
    -- Tem reserva em outra viagem neste horário? Diz qual é o ônibus dele.
    select ob.prefixo into v_meu_prefixo
      from public.reservas r2
      join public.viagens_dia v2 on v2.id = r2.viagem_dia_id
      join public.viagem_dia_onibus x on x.id = r2.viagem_dia_onibus_id
      join public.onibus ob on ob.id = x.onibus_id
     where r2.aluno_id = v_aluno and r2.status = 'ativa' and v2.data = public.hoje_sp()
       and v2.status not in ('cancelada', 'encerrada') and x.encerrada_em is null
       and public.agora() >= public.inicio_embarque(v2.id, v_antes)
     limit 1;
    if v_meu_prefixo is not null and v_meu_prefixo <> o.prefixo then
      raise exception 'Este ônibus não faz a sua viagem. Seu ônibus é o prefixo %.', v_meu_prefixo using errcode = 'P0001';
    end if;
    if not v_achou then
      raise exception 'Você não tem reserva nesta viagem.' using errcode = 'P0001';
    end if;
  end if;

  select * into v from public.viagens_dia where id = r.viagem_dia_id;
  if public.agora() < public.inicio_embarque(v.id, v_antes) then
    raise exception 'Fora do horário de embarque. Nesta viagem, o QR vale a partir das %, até o motorista encerrar a viagem.',
      public.hora_sp(public.inicio_embarque(v.id, v_antes))
      using errcode = 'P0001';
  end if;
  -- Sem sinal no ponto: o aluno pode ler depois, dentro do ônibus, até o motorista encerrar.
  if v.status = 'encerrada' or exists (select 1 from public.viagem_dia_onibus x
              where x.viagem_dia_id = v.id and x.onibus_id = o.id and x.encerrada_em is not null) then
    raise exception 'O motorista já encerrou esta viagem. Não dá mais para confirmar o embarque pelo QR.'
      using errcode = 'P0001';
  end if;

  select * into v_embarque from public.embarques where reserva_id = r.id;
  if found then
    return jsonb_build_object('ok', true, 'ja_embarcado', true, 'prefixo',
      (select ob.prefixo from public.viagem_dia_onibus x join public.onibus ob on ob.id = x.onibus_id
        where x.id = v_embarque.viagem_dia_onibus_id),
      'viagem', v.nome, 'mensagem', 'Seu embarque já estava confirmado.');
  end if;

  select x.id into v_vdo from public.viagem_dia_onibus x where x.viagem_dia_id = v.id and x.onibus_id = o.id;

  -- QR de outro ônibus da mesma viagem: aceita se houver lugar e troca a alocação.
  if r.viagem_dia_onibus_id is distinct from v_vdo then
    select count(*) into v_ocupados from public.reservas
     where viagem_dia_onibus_id = v_vdo and status = 'ativa';
    if v_ocupados >= o.capacidade then
      select ob.prefixo into v_meu_prefixo from public.viagem_dia_onibus x join public.onibus ob on ob.id = x.onibus_id
       where x.id = r.viagem_dia_onibus_id;
      if v_meu_prefixo is not null then
        raise exception 'Este ônibus está lotado. Seu ônibus é o prefixo %.', v_meu_prefixo using errcode = 'P0001';
      end if;
      raise exception 'Este ônibus está lotado.' using errcode = 'P0001';
    end if;
  end if;

  -- Localização: compara com a última posição recente do motorista deste ônibus.
  select * into loc from public.localizacao_motorista
   where viagem_dia_onibus_id = v_vdo and registrado_em >= public.agora() - make_interval(mins => v_validade);
  if found then
    if p_lat is null or p_lng is null then
      raise exception 'Permita o acesso à localização do celular para confirmar o embarque.' using errcode = 'P0001';
    end if;
    v_dist := public.distancia_m(p_lat, p_lng, loc.lat, loc.lng);
    -- Ônibus andando (lido depois da saída): a última posição do motorista pode ter
    -- ficado para trás; tolera até 25 m por segundo de atraso da posição (90 km/h).
    if public.agora() > v.saida_em then
      v_dist_max := v_dist_max + (25 * greatest(0, extract(epoch from public.agora() - loc.registrado_em)))::int;
    end if;
    if v_dist > v_dist_max then
      raise exception 'Você está longe do ônibus (cerca de % m). Chegue perto do ônibus e leia o QR de novo.',
        round(v_dist)::int using errcode = 'P0001';
    end if;
    v_verificado := true;
  end if;

  if r.viagem_dia_onibus_id is distinct from v_vdo then
    v_trocou := r.viagem_dia_onibus_id;
    update public.reservas set viagem_dia_onibus_id = v_vdo, alocada_em = public.agora() where id = r.id;
  end if;

  insert into public.embarques (reserva_id, viagem_dia_onibus_id, tipo, distancia_m, verificado_localizacao,
                                onibus_anterior_id, registrado_em, registrado_por)
  values (r.id, v_vdo, 'qr', round(v_dist)::int, v_verificado, v_trocou, public.agora(), v_aluno);

  update public.frequencia set resultado = 'presente', atualizada_em = public.agora()
   where reserva_id = r.id and resultado <> 'presente';

  return jsonb_build_object(
    'ok', true,
    'ja_embarcado', false,
    'prefixo', o.prefixo,
    'viagem', v.nome,
    'trocou_de_onibus', v_trocou is not null,
    'verificado_localizacao', v_verificado,
    'mensagem', case
      when v_trocou is not null then 'Embarque confirmado no ônibus ' || o.prefixo || ' (você trocou de ônibus).'
      else 'Embarque confirmado no ônibus ' || o.prefixo || '.'
    end);
end;
$$;
