-- =====================================================================
-- Distribuição automática enquanto o prazo está aberto.
-- Se a viagem já tem ônibus escolhido, cada reserva nova (ou cancelada, ou
-- com troca de ponto) redistribui os alunos nos ônibus, agrupando por ponto.
-- Com o prazo aberto ninguém é avisado (alocar_viagem_interno só avisa depois
-- do fechamento); o "Seu ônibus" continua saindo quando o prazo fecha.
-- =====================================================================

create or replace function public.redistribuir_ao_reservar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_viagem uuid;
begin
  for v_viagem in
    select distinct x from unnest(array[
      case when tg_op <> 'DELETE' then new.viagem_dia_id end,
      case when tg_op <> 'INSERT' then old.viagem_dia_id end]) as x
    where x is not null
  loop
    if exists (select 1 from public.viagens_dia where id = v_viagem and status = 'agendada')
       and exists (select 1 from public.viagem_dia_onibus where viagem_dia_id = v_viagem) then
      perform public.alocar_viagem_interno(v_viagem);
    end if;
  end loop;
  return null;
end;
$$;

drop trigger if exists reservas_redistribuir on public.reservas;
create trigger reservas_redistribuir
  after insert or update of status, ponto_id, viagem_dia_id or delete on public.reservas
  for each row execute function public.redistribuir_ao_reservar();
-- =====================================================================
-- "Seu ônibus" para todos no fechamento do prazo.
-- Com a distribuição automática durante o prazo aberto, a alocação já existe
-- quando o prazo fecha; antes, só quem "mudou" era avisado e ninguém recebia.
-- Agora cada reserva guarda quando o aluno foi avisado (avisado_em): no
-- fechamento, avisa quem ainda não foi; depois, só quem mudar de ônibus.
-- =====================================================================

alter table public.reservas add column if not exists avisado_em timestamptz;
-- Quem já estava em viagem com prazo fechado já foi avisado.
update public.reservas r set avisado_em = coalesce(r.alocada_em, now())
  from public.viagens_dia v
 where v.id = r.viagem_dia_id and v.status <> 'agendada' and r.viagem_dia_onibus_id is not null and r.avisado_em is null;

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

  select array_agg(x.id order by o.capacidade desc, o.prefixo),
         array_agg(o.prefixo order by o.capacidade desc, o.prefixo),
         array_agg(o.capacidade order by o.capacidade desc, o.prefixo)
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


-- ---------------------------------------------------------------------
-- Lista do motorista: "prévia" agora quer dizer prazo ainda aberto (os alunos
-- já entram no ônibus enquanto reservam; a lista final sai no fechamento).
-- ---------------------------------------------------------------------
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
       and (r.viagem_dia_onibus_id = p_vdo or (r.viagem_dia_onibus_id is null and r.viagem_dia_id = v_viagem))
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
