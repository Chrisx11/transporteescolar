-- =====================================================================
-- Troca da volta depois do prazo (02/12/2026)
--
-- O aluno que reservou uma volta (ex.: ONIBUS IFF 18:30) e decide ficar até mais
-- tarde pode trocar, no app, por uma volta mais tarde do mesmo dia e cidade (ex.:
-- 22:00) até 30 min antes da saída da volta que ele tem (parâmetro
-- troca_volta_ate_min), se houver vaga. O ponto de embarque escolhido decide a
-- linha; a reserva antiga é cancelada (sem falta) e ele recebe "Seu ônibus".
-- Antes do prazo, a troca é a normal (cancelar e reservar).
-- =====================================================================
insert into public.parametros (chave, valor, tipo, rotulo, descricao) values
  ('troca_volta_ate_min', '30', 'numero', 'Troca da volta depois do prazo: até (min antes)',
   'Até quantos minutos antes da saída da volta reservada o aluno pode trocar por uma volta mais tarde com vaga.')
on conflict (chave) do nothing;

-- Lugares livres num trecho de ônibus (descontando as outras linhas do ônibus compartilhado).
create or replace function public.lugares_livres(p_vdo uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select o.capacidade
         - (select count(*)::int from public.reservas r
             where r.status = 'ativa'
               and (r.viagem_dia_onibus_id = x.id or r.viagem_dia_onibus_id in (select public.companheiros(x.id))))
    from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id
   where x.id = p_vdo;
$$;
revoke all on function public.lugares_livres(uuid) from public, anon;

-- A volta reservada hoje que ainda pode ser trocada (null se não pode) e até quando.
create or replace function public.volta_trocavel(p_aluno uuid)
returns table (reserva_id uuid, viagem_dia_id uuid, saida_em timestamptz, cidade public.cidade, ate timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select r.id, v.id, v.saida_em, v.cidade,
         v.saida_em - make_interval(mins => public.parametro_num('troca_volta_ate_min', 30)::int)
    from public.reservas r
    join public.viagens_dia v on v.id = r.viagem_dia_id
   where r.aluno_id = p_aluno and r.status = 'ativa' and v.data = public.hoje_sp() and v.sentido = 'volta'
     and v.status in ('agendada', 'prazo_fechado')
     and public.agora() >= v.prazo_em
     and public.agora() < v.saida_em - make_interval(mins => public.parametro_num('troca_volta_ate_min', 30)::int)
     and not exists (select 1 from public.embarques e where e.reserva_id = r.id)
   limit 1;
$$;
revoke all on function public.volta_trocavel(uuid) from public, anon;

-- Opções de troca para o aluno logado: voltas mais tarde, com os pontos de embarque e as vagas.
create or replace function public.voltas_para_troca()
returns table (viagem_dia_id uuid, nome text, saida_em timestamptz, ponto_id uuid, ponto_nome text, ordem int,
               vagas int, ate timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  t record;
begin
  select * into t from public.volta_trocavel(auth.uid());
  if t.reserva_id is null then return; end if;
  return query
    select w.id, w.nome, w.saida_em, p.id, p.nome, vp.ordem,
           greatest(0, coalesce((select sum(public.lugares_livres(x.id)) from public.viagem_dia_onibus x where x.viagem_dia_id = w.id), 0))::int,
           t.ate
      from public.viagens_dia w
      join public.viagens_modelo m on m.id = w.viagem_modelo_id and not m.condicional
      join public.viagem_pontos vp on vp.viagem_modelo_id = w.viagem_modelo_id and vp.tipo = 'embarque'
      join public.pontos p on p.id = vp.ponto_id and p.ativo
     where w.data = public.hoje_sp() and w.cidade = t.cidade and w.sentido = 'volta'
       and w.saida_em > t.saida_em and w.status in ('agendada', 'prazo_fechado')
       and public.agora() >= w.prazo_em
     order by w.saida_em, vp.ordem, w.nome;
end;
$$;
revoke all on function public.voltas_para_troca() from public, anon;
grant execute on function public.voltas_para_troca() to authenticated;

-- Troca: escolhe, entre as voltas do horário pedido que passam no ponto, a que tem mais vaga.
create or replace function public.trocar_volta_tardia(p_viagens uuid[], p_ponto_embarque uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aluno uuid := auth.uid();
  t record;
  r public.reservas;
  w public.viagens_dia;
  v_vdo uuid;
  v_livres int;
  v_desembarque uuid;
  v_id uuid;
  v_prefixo text;
  v_ponto text;
  v_algum boolean;
begin
  if v_aluno is null or not public.eh_perfil('aluno', 'admin') then
    raise exception 'Entre como aluno para trocar a volta.' using errcode = 'P0001';
  end if;
  select * into t from public.volta_trocavel(v_aluno);
  if t.reserva_id is null then
    raise exception 'Não dá mais para trocar a sua volta de hoje (a troca vai até % min antes da saída, depois do prazo de reserva).',
      public.parametro_num('troca_volta_ate_min', 30)::int using errcode = 'P0001';
  end if;
  if p_ponto_embarque is null then raise exception 'Escolha onde vai embarcar.' using errcode = 'P0001'; end if;

  -- Trava as voltas pedidas (trocas ao mesmo tempo são conferidas uma de cada vez).
  perform 1 from public.viagens_dia where id = any (p_viagens) order by id for update;

  select exists (
    select 1 from public.viagens_dia w2
     where w2.id = any (p_viagens) and public.ponto_na_viagem(p_ponto_embarque, w2.viagem_modelo_id, 'embarque')) into v_algum;
  if not v_algum then raise exception 'Escolha um ponto de embarque desta volta.' using errcode = 'P0001'; end if;

  select w2.* into w
    from public.viagens_dia w2
    join public.viagens_modelo m on m.id = w2.viagem_modelo_id and not m.condicional
   where w2.id = any (p_viagens) and w2.data = public.hoje_sp() and w2.cidade = t.cidade and w2.sentido = 'volta'
     and w2.saida_em > t.saida_em and w2.status in ('agendada', 'prazo_fechado') and public.agora() >= w2.prazo_em
     and public.ponto_na_viagem(p_ponto_embarque, w2.viagem_modelo_id, 'embarque')
     and coalesce((select sum(public.lugares_livres(x.id)) from public.viagem_dia_onibus x where x.viagem_dia_id = w2.id), 0) > 0
   order by coalesce((select sum(public.lugares_livres(x.id)) from public.viagem_dia_onibus x where x.viagem_dia_id = w2.id), 0) desc, w2.nome
   limit 1;
  if not found then
    raise exception 'Não há vaga nesta volta. Você continua na sua volta das %.', public.hora_sp(t.saida_em) using errcode = 'P0001';
  end if;

  select * into r from public.reservas where id = t.reserva_id for update;
  v_desembarque := case when r.ponto_desembarque_id is not null
                         and public.ponto_na_viagem(r.ponto_desembarque_id, w.viagem_modelo_id, 'desembarque')
                        then r.ponto_desembarque_id end;

  update public.reservas set status = 'cancelada', cancelada_em = public.agora() where id = r.id;

  -- Ônibus com mais lugar (de preferência um que já pare no ponto); se o prazo da volta
  -- nova ainda não fechou de vez, o fechamento distribui e avisa.
  if w.status = 'prazo_fechado' then
    select x.id, public.lugares_livres(x.id) into v_vdo, v_livres
      from public.viagem_dia_onibus x
     where x.viagem_dia_id = w.id and public.lugares_livres(x.id) > 0
     order by exists (select 1 from public.reservas r2 where r2.viagem_dia_onibus_id = x.id and r2.status = 'ativa'
                        and r2.ponto_id = p_ponto_embarque) desc,
              public.lugares_livres(x.id) desc
     limit 1;
  end if;

  insert into public.reservas (aluno_id, viagem_dia_id, ponto_id, ponto_desembarque_id, viagem_dia_onibus_id, alocada_em, avisado_em)
  values (v_aluno, w.id, p_ponto_embarque, v_desembarque, v_vdo,
          case when v_vdo is not null then public.agora() end, case when v_vdo is not null then public.agora() end)
  returning id into v_id;

  select o.prefixo into v_prefixo from public.viagem_dia_onibus x join public.onibus o on o.id = x.onibus_id where x.id = v_vdo;
  select nome into v_ponto from public.pontos where id = p_ponto_embarque;
  if v_vdo is not null then
    insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
    values (v_aluno, 'onibus_atribuido', 'Seu ônibus: ' || v_prefixo,
            'Volta trocada: você volta às ' || public.hora_sp(w.saida_em) || ' no ônibus ' || v_prefixo
              || ', embarque em ' || coalesce(v_ponto, 'seu ponto') || '.',
            jsonb_build_object('viagem_dia_id', w.id));
  end if;

  return jsonb_build_object('reserva_id', v_id, 'viagem', w.nome, 'saida_em', w.saida_em, 'prefixo', v_prefixo, 'ponto', v_ponto);
end;
$$;
revoke all on function public.trocar_volta_tardia(uuid[], uuid) from public, anon;
grant execute on function public.trocar_volta_tardia(uuid[], uuid) to authenticated;
