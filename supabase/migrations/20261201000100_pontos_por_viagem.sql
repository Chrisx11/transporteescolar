-- =====================================================================
-- Pontos por viagem.
-- Os pontos passam a ser um cadastro geral (nome, cidade, endereço). Em cada
-- viagem modelo a SEMTRANSP escolhe quais pontos são de EMBARQUE e quais são
-- de DESEMBARQUE, na ordem da rota (tabela viagem_pontos).
--   ida   → embarque em Italva, desembarque na cidade da viagem;
--   volta → embarque na cidade da viagem, desembarque em Italva.
-- Na reserva, o aluno só vê os pontos daquela viagem; a lista do motorista,
-- a distribuição nos ônibus e o aviso "ônibus no ponto" seguem a ordem da
-- viagem. As colunas antigas de pontos (linha, embarque, desembarque, ordem,
-- ordem_desembarque) ficam no banco, mas não são mais usadas na tela.
-- Os pontos já cadastrados são colocados nas viagens com a ordem de hoje.
-- =====================================================================

create table if not exists public.viagem_pontos (
  id uuid primary key default gen_random_uuid(),
  viagem_modelo_id uuid not null references public.viagens_modelo (id) on delete cascade,
  ponto_id uuid not null references public.pontos (id) on delete cascade,
  tipo text not null check (tipo in ('embarque', 'desembarque')),
  ordem int not null default 0,
  unique (viagem_modelo_id, ponto_id, tipo)
);
create index if not exists viagem_pontos_modelo_idx on public.viagem_pontos (viagem_modelo_id, tipo, ordem);
create index if not exists viagem_pontos_ponto_idx on public.viagem_pontos (ponto_id);
comment on table public.viagem_pontos is 'Pontos de embarque e desembarque de cada viagem modelo, na ordem da rota.';

alter table public.viagem_pontos enable row level security;
drop policy if exists viagem_pontos_ler on public.viagem_pontos;
create policy viagem_pontos_ler on public.viagem_pontos for select to authenticated using (true);
drop policy if exists viagem_pontos_escrever on public.viagem_pontos;
create policy viagem_pontos_escrever on public.viagem_pontos for all
  using (public.eh_perfil('semtransp', 'admin')) with check (public.eh_perfil('semtransp', 'admin'));

drop trigger if exists viagem_pontos_auditoria on public.viagem_pontos;
create trigger viagem_pontos_auditoria after insert or update or delete on public.viagem_pontos
  for each row execute function public.registrar_auditoria();

-- Ponto novo não precisa mais de linha nem de ordem.
alter table public.pontos alter column ordem set default 0;

-- Leva os pontos de hoje para as viagens (com a ordem de hoje).
insert into public.viagem_pontos (viagem_modelo_id, ponto_id, tipo, ordem)
select modelo, ponto, tipo, row_number() over (partition by modelo, tipo order by ord, nome)::int
  from (
    -- Embarque: ida → Italva da linha; volta → cidade da viagem.
    select vm.id as modelo, p.id as ponto, 'embarque' as tipo, p.ordem as ord, p.nome
      from public.viagens_modelo vm
      join public.pontos p on p.ativo and coalesce(p.embarque, true)
       and ((vm.sentido = 'ida' and p.cidade = 'italva' and (p.linha is null or p.linha = vm.cidade))
         or (vm.sentido = 'volta' and p.cidade = vm.cidade))
    union all
    -- Desembarque: ida → cidade da viagem; volta → Italva da linha.
    select vm.id, p.id, 'desembarque', coalesce(p.ordem_desembarque, p.ordem), p.nome
      from public.viagens_modelo vm
      join public.pontos p on p.ativo and coalesce(p.desembarque, true)
       and ((vm.sentido = 'ida' and p.cidade = vm.cidade)
         or (vm.sentido = 'volta' and p.cidade = 'italva' and (p.linha is null or p.linha = vm.cidade)))
  ) x
on conflict (viagem_modelo_id, ponto_id, tipo) do nothing;

-- O ponto está nesta viagem (embarque ou desembarque) e ativo?
create or replace function public.ponto_na_viagem(p_ponto uuid, p_modelo uuid, p_tipo text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.viagem_pontos vp join public.pontos p on p.id = vp.ponto_id
                  where vp.ponto_id = p_ponto and vp.viagem_modelo_id = p_modelo and vp.tipo = p_tipo and p.ativo);
$$;

-- Posição do ponto na rota da viagem (ponto fora da viagem vai para o fim, pela ordem antiga).
create or replace function public.ordem_ponto(p_modelo uuid, p_ponto uuid, p_tipo text default 'embarque')
returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select ordem from public.viagem_pontos where viagem_modelo_id = p_modelo and ponto_id = p_ponto and tipo = p_tipo),
    (select 100000 + coalesce(ordem, 0) from public.pontos where id = p_ponto));
$$;

-- Tela do aluno: os pontos de embarque e de desembarque de cada viagem do dia.
create or replace function public.pontos_das_viagens(p_viagens uuid[])
returns table (viagem_dia_id uuid, tipo text, ponto_id uuid, nome text, cidade public.cidade, ordem int)
language sql
stable
security definer
set search_path = public
as $$
  select v.id, vp.tipo, p.id, p.nome, p.cidade, vp.ordem
    from public.viagens_dia v
    join public.viagem_pontos vp on vp.viagem_modelo_id = v.viagem_modelo_id
    join public.pontos p on p.id = vp.ponto_id and p.ativo
   where v.id = any (p_viagens)
   order by v.id, vp.tipo, vp.ordem, p.nome;
$$;

revoke execute on function public.ponto_na_viagem(uuid, uuid, text), public.ordem_ponto(uuid, uuid, text),
  public.pontos_das_viagens(uuid[]) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.ponto_na_viagem(uuid, uuid, text), public.ordem_ponto(uuid, uuid, text),
      public.pontos_das_viagens(uuid[]) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant execute on function public.pontos_das_viagens(uuid[]) to authenticated';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Reserva: o ponto precisa estar na viagem (mesma função, só muda a conferência).
-- ---------------------------------------------------------------------
create or replace function public.reservar(p_viagem uuid, p_ponto_embarque uuid default null, p_ponto_desembarque uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aluno uuid := auth.uid();
  v public.viagens_dia;
  v_motivo text;
  v_id uuid;
  v_cid_emb public.cidade;
  v_cid_des public.cidade;
  v_outra text;
  v_hora timestamptz;
begin
  if v_aluno is null or not public.eh_perfil('aluno', 'admin') then
    raise exception 'Entre como aluno para reservar.' using errcode = 'P0001';
  end if;
  -- Trava a viagem: reservas simultâneas são conferidas uma de cada vez.
  select * into v from public.viagens_dia where id = p_viagem for update;
  if not found then raise exception 'Viagem não encontrada.' using errcode = 'P0001'; end if;

  v_cid_emb := case when v.sentido = 'ida' then 'italva' else v.cidade end;
  v_cid_des := case when v.sentido = 'ida' then v.cidade else 'italva' end;
  if p_ponto_embarque is not null and not public.ponto_na_viagem(p_ponto_embarque, v.viagem_modelo_id, 'embarque') then
    raise exception 'Escolha um ponto de embarque em % desta viagem.', initcap(v_cid_emb::text) using errcode = 'P0001';
  end if;
  if p_ponto_desembarque is not null and not public.ponto_na_viagem(p_ponto_desembarque, v.viagem_modelo_id, 'desembarque') then
    raise exception 'Escolha um ponto de desembarque em % desta viagem.', initcap(v_cid_des::text) using errcode = 'P0001';
  end if;

  v_motivo := public.motivo_bloqueio(v_aluno, p_viagem);

  select id into v_id from public.reservas where aluno_id = v_aluno and viagem_dia_id = p_viagem and status = 'ativa';
  if found then
    -- Já reservada: troca os pontos enquanto o prazo está aberto.
    if p_ponto_embarque is not null or p_ponto_desembarque is not null then
      if v_motivo is not null then
        raise exception '%', public.mensagem_motivo(v_motivo) using errcode = 'P0001';
      end if;
      update public.reservas
         set ponto_id = coalesce(p_ponto_embarque, ponto_id),
             ponto_desembarque_id = coalesce(p_ponto_desembarque, ponto_desembarque_id)
       where id = v_id;
    end if;
    return v_id;
  end if;

  if v_motivo is not null then
    raise exception '%', public.mensagem_motivo(v_motivo) using errcode = 'P0001';
  end if;

  -- Uma ida e uma volta por dia (deslocamento vazio não tem reserva).
  select vd.nome into v_outra
    from public.reservas r join public.viagens_dia vd on vd.id = r.viagem_dia_id
   where r.aluno_id = v_aluno and r.status = 'ativa' and vd.data = v.data and vd.sentido = v.sentido and vd.id <> v.id
   limit 1;
  if found then
    raise exception 'Você já reservou a % deste dia. Para trocar, cancele aquela reserva primeiro.', lower(v_outra)
      using errcode = 'P0001';
  end if;
  -- A volta sai depois da ida.
  if v.sentido = 'volta' then
    select vd.saida_em into v_hora
      from public.reservas r join public.viagens_dia vd on vd.id = r.viagem_dia_id
     where r.aluno_id = v_aluno and r.status = 'ativa' and vd.data = v.data and vd.sentido = 'ida' and vd.saida_em >= v.saida_em
     limit 1;
    if found then
      raise exception 'Esta volta sai antes da sua ida (%). Escolha uma volta mais tarde.',
        to_char(v_hora at time zone 'America/Sao_Paulo', 'HH24:MI') using errcode = 'P0001';
    end if;
  elsif v.sentido = 'ida' then
    select vd.saida_em into v_hora
      from public.reservas r join public.viagens_dia vd on vd.id = r.viagem_dia_id
     where r.aluno_id = v_aluno and r.status = 'ativa' and vd.data = v.data and vd.sentido = 'volta' and vd.saida_em <= v.saida_em
     limit 1;
    if found then
      raise exception 'Esta ida sai depois da sua volta (%). Cancele a volta ou escolha uma ida mais cedo.',
        to_char(v_hora at time zone 'America/Sao_Paulo', 'HH24:MI') using errcode = 'P0001';
    end if;
  end if;

  insert into public.reservas (aluno_id, viagem_dia_id, ponto_id, ponto_desembarque_id)
  values (v_aluno, p_viagem, coalesce(p_ponto_embarque, public.ponto_do_aluno(v_aluno, p_viagem)), p_ponto_desembarque)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Ônibus no ponto: "do ponto em diante" segue a ordem da viagem.
-- ---------------------------------------------------------------------
create or replace function public.avisar_onibus_no_ponto()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.reservas;
  x public.viagem_dia_onibus;
  p public.pontos;
  v_prefixo text;
  v_modelo uuid;
begin
  select * into r from public.reservas where id = new.reserva_id;
  if not found or r.ponto_id is null then return null; end if;
  select * into x from public.viagem_dia_onibus where id = coalesce(new.viagem_dia_onibus_id, r.viagem_dia_onibus_id);
  -- Só com o ônibus rodando (presença lançada depois do fim não avisa ninguém).
  if not found or x.iniciada_em is null or x.encerrada_em is not null then return null; end if;

  insert into public.avisos_ponto (viagem_dia_onibus_id, ponto_id) values (x.id, r.ponto_id)
  on conflict do nothing;
  if not found then return null; end if;

  select * into p from public.pontos where id = r.ponto_id;
  select viagem_modelo_id into v_modelo from public.viagens_dia where id = r.viagem_dia_id;
  select prefixo into v_prefixo from public.onibus where id = x.onibus_id;

  insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
  select o.aluno_id, 'onibus_no_ponto',
         'Ônibus ' || v_prefixo || ' no ponto ' || p.nome,
         case when o.ponto_id = r.ponto_id
              then 'O ônibus chegou ao seu ponto. Embarque e leia o QR code.'
              else 'O ônibus está a caminho do seu ponto (' || coalesce(po.nome, 'seu ponto') || '). Fique pronto!' end,
         jsonb_build_object('viagem_dia_id', r.viagem_dia_id, 'ponto_id', r.ponto_id, 'onibus', v_prefixo)
    from public.reservas o
    left join public.pontos po on po.id = o.ponto_id
   where o.viagem_dia_onibus_id = x.id
     and o.status = 'ativa'
     and o.id <> r.id
     and not exists (select 1 from public.embarques e where e.reserva_id = o.id)
     and (o.ponto_id = r.ponto_id or o.ponto_id is null
          or public.ordem_ponto(v_modelo, o.ponto_id) >= public.ordem_ponto(v_modelo, r.ponto_id));
  return null;
end;
$$;

-- ---------------------------------------------------------------------
-- Distribuição nos ônibus e lista do motorista: ordem da viagem.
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
       group by r.ponto_id, p.nome
       order by public.ordem_ponto(v.viagem_modelo_id, r.ponto_id) nulls last, p.nome nulls last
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
    select r.id, r.aluno_id, u.nome, a.foto_path, p.nome, public.ordem_ponto(vd.viagem_modelo_id, r.ponto_id),
           e.id is not null, e.tipo, e.motivo_manual, coalesce(e.verificado_localizacao, false), e.registrado_em,
           f.resultado, d.nome, v_status = 'agendada'
      from public.reservas r
      join public.usuarios u on u.id = r.aluno_id
      join public.alunos a on a.usuario_id = r.aluno_id
      join public.viagens_dia vd on vd.id = r.viagem_dia_id
      left join public.pontos p on p.id = r.ponto_id
      left join public.pontos d on d.id = r.ponto_desembarque_id
      left join public.embarques e on e.reserva_id = r.id
      left join public.frequencia f on f.reserva_id = r.id
     where r.status = 'ativa'
       and (r.viagem_dia_onibus_id = p_vdo
            or r.viagem_dia_onibus_id in (select public.companheiros(p_vdo))
            or (r.viagem_dia_onibus_id is null and r.viagem_dia_id = v_viagem))
     order by public.ordem_ponto(vd.viagem_modelo_id, r.ponto_id) nulls last, p.nome nulls last, u.nome;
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

-- ---------------------------------------------------------------------
-- Auditoria: a SEMTRANSP também vê as mudanças nos pontos das viagens.
-- ---------------------------------------------------------------------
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
      'instituicoes', 'semestres', 'calendario', 'pre_cadastros', 'justificativas', 'excecoes', 'frequencia', 'usuarios']
    when public.eh_perfil('semtransp') then array[
      'onibus', 'motoristas', 'pontos', 'viagem_pontos', 'viagens_modelo', 'escala_modelo', 'parametros', 'viagens_dia',
      'viagem_dia_onibus', 'embarques', 'usuarios']
    else array[]::text[]
  end;
$$;
