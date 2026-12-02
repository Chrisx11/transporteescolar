-- =====================================================================
-- QR do embarque vale até o motorista encerrar a viagem (02/12/2026)
--
-- Alguns pontos não têm sinal de celular. O aluno pode ler o QR depois, já
-- dentro do ônibus, quando o sinal voltar: a leitura vale desde o início da
-- janela (60 min antes da saída, parâmetro qr_janela_antes_min) até o motorista
-- encerrar o trecho daquele ônibus (ou o encerramento automático). O parâmetro
-- qr_janela_depois_min deixa de ser usado.
-- =====================================================================

-- Até quando o QR vale para um trecho de ônibus: o encerramento dele ou, se o
-- motorista esquecer, o encerramento automático.
create or replace function public.fim_embarque(p_vdo uuid, p_saida timestamptz)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select x.encerrada_em from public.viagem_dia_onibus x where x.id = p_vdo),
                  p_saida + make_interval(hours => public.parametro_num('auto_encerrar_horas', 4)::int));
$$;
revoke all on function public.fim_embarque(uuid, timestamptz) from public, anon;

-- Leitura do QR: vale do início da janela até o motorista encerrar o trecho do ônibus.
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

  if not found then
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
    if v_meu_prefixo is not null then
      raise exception 'Este ônibus não faz a sua viagem. Seu ônibus é o prefixo %.', v_meu_prefixo using errcode = 'P0001';
    end if;
    raise exception 'Você não tem reserva nesta viagem.' using errcode = 'P0001';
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
    -- Até o motorista encerrar o trecho do ônibus do aluno (ou o encerramento automático).
    embarque_ate := public.fim_embarque(r.viagem_dia_onibus_id, saida_em);
    resultado := (select f.resultado from public.frequencia f where f.reserva_id = r.id);
    return next;
  end loop;
end;
$$;

-- O QR não tem mais horário final fixo.
delete from public.parametros where chave = 'qr_janela_depois_min';
