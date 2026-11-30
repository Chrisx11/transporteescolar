-- =====================================================================
-- Ônibus compartilhado: um ônibus marcado como "compartilhar" pode atender
-- várias linhas do mesmo dia, cidade e sentido, saindo até 30 min uma da
-- outra (ex.: as idas das 17:00 de Itaperuna em dia de pouco movimento).
--  * Só aceita uma linha nova se a soma dos alunos couber nos lugares.
--  * O motorista é o mesmo para todas as linhas do ônibus.
--  * Iniciar, enviar localização e encerrar num trecho vale para todos.
--  * A lista do motorista mostra os alunos de todas as linhas juntos.
-- =====================================================================

alter table public.viagem_dia_onibus add column if not exists compartilhado boolean not null default false;

-- Os outros trechos (de outras linhas) que dividem este ônibus compartilhado.
create or replace function public.companheiros(p_vdo uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select y.id
    from public.viagem_dia_onibus x
    join public.viagens_dia v on v.id = x.viagem_dia_id
    join public.viagem_dia_onibus y on y.onibus_id = x.onibus_id and y.id <> x.id and y.compartilhado
    join public.viagens_dia w on w.id = y.viagem_dia_id
   where x.id = p_vdo and x.compartilhado
     and w.id <> v.id and w.data = v.data and w.cidade = v.cidade and w.sentido = v.sentido
     and w.status <> 'cancelada'
     and abs(extract(epoch from (w.saida_em - v.saida_em))) <= 30 * 60;
$$;

-- RN11: o conflito de horário não vale entre linhas do mesmo ônibus compartilhado.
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

-- Ao compartilhar: mesmo motorista e alunos que caibam nos lugares.
create or replace function public.validar_onibus_compartilhado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.viagens_dia;
  v_cap int;
  v_prefixo text;
  v_outros int;
  v_esta int;
  v_motorista uuid;
  v_nome_motorista text;
begin
  if not new.compartilhado then return new; end if;
  select * into v from public.viagens_dia where id = new.viagem_dia_id;
  select capacidade, prefixo into v_cap, v_prefixo from public.onibus where id = new.onibus_id;

  -- Outras linhas que este ônibus já atende neste horário.
  select max(y.motorista_id::text)::uuid, count(r.id)::int, count(distinct y.id)::int
    into v_motorista, v_outros, v_esta
    from public.viagem_dia_onibus y
    join public.viagens_dia w on w.id = y.viagem_dia_id
    left join public.reservas r on r.viagem_dia_onibus_id = y.id and r.status = 'ativa'
   where y.onibus_id = new.onibus_id and y.compartilhado
     and y.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
     and w.id <> v.id and w.data = v.data and w.cidade = v.cidade and w.sentido = v.sentido and w.status <> 'cancelada'
     and abs(extract(epoch from (w.saida_em - v.saida_em))) <= 30 * 60;
  if coalesce(v_esta, 0) = 0 then return new; end if; -- primeira linha do ônibus compartilhado

  if new.motorista_id is null then
    new.motorista_id := v_motorista;
  elsif v_motorista is not null and new.motorista_id <> v_motorista then
    select nome into v_nome_motorista from public.usuarios where id = v_motorista;
    raise exception 'O ônibus % compartilhado já está com o motorista %. Escolha o mesmo motorista.', v_prefixo, v_nome_motorista
      using errcode = 'P0001';
  end if;

  select count(*)::int into v_esta from public.reservas where viagem_dia_id = v.id and status = 'ativa';
  if v_outros + v_esta > v_cap then
    raise exception 'Não cabe: o ônibus % já tem % aluno(s) das outras linhas e esta linha tem %; são % lugares.',
      v_prefixo, v_outros, v_esta, v_cap
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists viagem_dia_onibus_compartilhado on public.viagem_dia_onibus;
create trigger viagem_dia_onibus_compartilhado
  before insert or update of compartilhado, onibus_id, motorista_id on public.viagem_dia_onibus
  for each row execute function public.validar_onibus_compartilhado();

-- Iniciar e encerrar um trecho compartilhado vale para os outros do mesmo ônibus.
create or replace function public.propagar_trecho_compartilhado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  y uuid;
begin
  if not new.compartilhado or pg_trigger_depth() > 1 then return null; end if;
  if old.iniciada_em is null and new.iniciada_em is not null then
    update public.viagem_dia_onibus set iniciada_em = new.iniciada_em
     where id in (select public.companheiros(new.id)) and iniciada_em is null and encerrada_em is null;
    update public.viagens_dia set status = 'em_andamento'
     where id in (select viagem_dia_id from public.viagem_dia_onibus where id in (select public.companheiros(new.id)))
       and status in ('agendada', 'prazo_fechado');
  end if;
  if old.encerrada_em is null and new.encerrada_em is not null then
    for y in select c from public.companheiros(new.id) c loop
      update public.viagem_dia_onibus
         set encerrada_em = new.encerrada_em, iniciada_em = coalesce(iniciada_em, new.encerrada_em)
       where id = y and encerrada_em is null;
      delete from public.localizacao_motorista where viagem_dia_onibus_id = y;
      perform public.concluir_viagem((select viagem_dia_id from public.viagem_dia_onibus where id = y));
    end loop;
  end if;
  return null;
end;
$$;
drop trigger if exists viagem_dia_onibus_propagar on public.viagem_dia_onibus;
create trigger viagem_dia_onibus_propagar
  after update of iniciada_em, encerrada_em on public.viagem_dia_onibus
  for each row execute function public.propagar_trecho_compartilhado();

-- A localização enviada num trecho compartilhado vale para os outros (validação do QR).
create or replace function public.propagar_localizacao_compartilhada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if pg_trigger_depth() > 1 then return null; end if;
  insert into public.localizacao_motorista (viagem_dia_onibus_id, lat, lng, precisao_m, registrado_em)
  select c, new.lat, new.lng, new.precisao_m, new.registrado_em
    from public.companheiros(new.viagem_dia_onibus_id) c
    join public.viagem_dia_onibus y on y.id = c
   where y.iniciada_em is not null and y.encerrada_em is null
  on conflict (viagem_dia_onibus_id) do update
    set lat = excluded.lat, lng = excluded.lng, precisao_m = excluded.precisao_m, registrado_em = excluded.registrado_em;
  return null;
end;
$$;
drop trigger if exists localizacao_propagar on public.localizacao_motorista;
create trigger localizacao_propagar
  after insert or update on public.localizacao_motorista
  for each row execute function public.propagar_localizacao_compartilhada();


-- Distribuição: lugares livres do ônibus compartilhado.
create or replace function public.alocar_viagem_interno(p_viagem uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.viagens_dia;
  ids uuid[];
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
         array_agg(o.prefixo order by o.capacidade desc, o.prefixo),
         array_agg(greatest(0, o.capacidade - case when x.compartilhado then
                     (select count(*) from public.reservas r2
                       where r2.status = 'ativa' and r2.viagem_dia_onibus_id in (select public.companheiros(x.id)))::int
                     else 0 end) order by o.capacidade desc, o.prefixo)
    into ids, prefixos, livres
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
       group by r.ponto_id, p.ordem, p.nome
       order by p.ordem nulls last, p.nome nulls last
    loop
      alvo := null;
      if livres[atual] >= g.qt then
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

-- Lista do motorista: todas as linhas do ônibus compartilhado juntas.
drop function if exists public.lista_embarque(uuid);
create function public.lista_embarque(p_vdo uuid)
returns table (
  reserva_id uuid,
  aluno_id uuid,
  nome text,
  foto_path text,
  ponto_nome text,
  ponto_ordem int,
  embarcado boolean,
  tipo public.tipo_embarque,
  motivo_manual text,
  verificado_localizacao boolean,
  embarcado_em timestamptz,
  resultado public.resultado_frequencia,
  desembarque_nome text,
  previa boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_viagem uuid;
  v_status public.status_viagem;
begin
  if not (public.eh_motorista_do_onibus_dia(p_vdo) or public.eh_perfil('semtransp', 'semeduc', 'admin')) then
    raise exception 'Esta viagem não está na sua escala.' using errcode = 'P0001';
  end if;
  select x.viagem_dia_id, v.status into v_viagem, v_status
    from public.viagem_dia_onibus x join public.viagens_dia v on v.id = x.viagem_dia_id where x.id = p_vdo;
  return query
    select r.id, r.aluno_id, u.nome, a.foto_path, p.nome, p.ordem,
           e.id is not null, e.tipo, e.motivo_manual, coalesce(e.verificado_localizacao, false), e.registrado_em,
           f.resultado, d.nome, v_status = 'agendada'
      from public.reservas r
      join public.usuarios u on u.id = r.aluno_id
      join public.alunos a on a.usuario_id = r.aluno_id
      left join public.pontos p on p.id = r.ponto_id
      left join public.pontos d on d.id = r.ponto_desembarque_id
      left join public.embarques e on e.reserva_id = r.id
      left join public.frequencia f on f.reserva_id = r.id
     where r.status = 'ativa'
       and (r.viagem_dia_onibus_id = p_vdo
            or r.viagem_dia_onibus_id in (select public.companheiros(p_vdo))
            or (r.viagem_dia_onibus_id is null and r.viagem_dia_id = v_viagem))
     order by p.ordem nulls last, p.nome nulls last, u.nome;
end;
$$;

revoke execute on function public.lista_embarque(uuid) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.lista_embarque(uuid) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant execute on function public.lista_embarque(uuid) to authenticated';
  end if;
end;
$$;
