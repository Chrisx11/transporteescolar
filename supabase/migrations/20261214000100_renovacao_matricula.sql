-- =====================================================================
-- Renovação da matrícula pelo aluno (14/12/2026).
--
--  * O aluno envia o comprovante novo pelo app, a partir de N dias antes de
--    a matrícula vencer (ou depois de vencida). Um pedido por vez.
--  * A SEMEDUC confere: aprova informando a nova validade (o comprovante novo
--    substitui o antigo no cadastro) ou recusa com o motivo.
--  * O aluno é avisado no celular. Os avisos de vencimento (15 e 5 dias antes
--    e no dia seguinte ao vencimento) passam a mandar renovar pelo app.
-- =====================================================================

insert into public.parametros (chave, valor, tipo, rotulo, descricao) values
  ('renovacao_antecedencia_dias', '30', 'numero', 'Renovação da matrícula: quantos dias antes',
   'A partir de quantos dias antes do vencimento o aluno pode enviar o comprovante novo pelo app.')
on conflict (chave) do nothing;

create table if not exists public.renovacoes_matricula (
  id uuid primary key default gen_random_uuid(),
  aluno_id uuid not null references public.alunos (usuario_id) on delete cascade,
  comprovante_path text not null,
  observacao text,
  validade_anterior date,
  validade_nova date,
  status public.status_analise not null default 'pendente',
  resposta text,
  analisado_por uuid references public.usuarios (id) on delete set null,
  analisado_em timestamptz,
  criado_em timestamptz not null default now()
);
create unique index if not exists renovacoes_uma_pendente_idx on public.renovacoes_matricula (aluno_id) where status = 'pendente';
create index if not exists renovacoes_status_idx on public.renovacoes_matricula (status, criado_em);
create index if not exists renovacoes_aluno_idx on public.renovacoes_matricula (aluno_id, criado_em desc);

alter table public.renovacoes_matricula enable row level security;
drop policy if exists renovacoes_ler on public.renovacoes_matricula;
create policy renovacoes_ler on public.renovacoes_matricula for select
  using (aluno_id = auth.uid() or public.eh_perfil('semeduc', 'admin'));

-- O aluno envia o comprovante (o arquivo já está no bucket privado, na pasta dele).
create or replace function public.enviar_renovacao(p_comprovante text, p_observacao text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aluno uuid := auth.uid();
  a public.alunos;
  v_dias int := public.parametro_num('renovacao_antecedencia_dias', 30)::int;
  v_id uuid;
begin
  if v_aluno is null or not public.eh_perfil('aluno') then
    raise exception 'Entre como aluno para renovar a matrícula.' using errcode = 'P0001';
  end if;
  select * into a from public.alunos where usuario_id = v_aluno for update;
  if not found or a.situacao <> 'ativo' then
    raise exception 'Seu cadastro não está ativo. Procure a Secretaria de Educação.' using errcode = 'P0001';
  end if;
  if a.matricula_validade is not null and a.matricula_validade > public.hoje_sp() + v_dias then
    raise exception 'Sua matrícula vale até %. A renovação abre em %.',
      to_char(a.matricula_validade, 'DD/MM/YYYY'), to_char(a.matricula_validade - v_dias, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  if exists (select 1 from public.renovacoes_matricula where aluno_id = v_aluno and status = 'pendente') then
    raise exception 'Você já enviou um comprovante. Aguarde a análise da Secretaria de Educação.' using errcode = 'P0001';
  end if;
  if p_comprovante is null or p_comprovante not like v_aluno::text || '/renovacao-%' or p_comprovante like '%..%' then
    raise exception 'Envie o comprovante de matrícula.' using errcode = 'P0001';
  end if;
  insert into public.renovacoes_matricula (aluno_id, comprovante_path, observacao, validade_anterior)
  values (v_aluno, p_comprovante, left(nullif(trim(coalesce(p_observacao, '')), ''), 500), a.matricula_validade)
  returning id into v_id;
  return v_id;
end;
$$;

-- A SEMEDUC analisa. Devolve o arquivo que deixou de ser usado, para o site apagar.
create or replace function public.analisar_renovacao(p_id uuid, p_aprovar boolean, p_validade date default null, p_resposta text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.renovacoes_matricula;
  v_antigo text;
begin
  if not public.eh_perfil('semeduc') then
    raise exception 'Só a Secretaria de Educação analisa renovações.' using errcode = 'P0001';
  end if;
  select * into r from public.renovacoes_matricula where id = p_id for update;
  if not found then raise exception 'Renovação não encontrada.' using errcode = 'P0001'; end if;
  if r.status <> 'pendente' then raise exception 'Esta renovação já foi analisada.' using errcode = 'P0001'; end if;

  if p_aprovar then
    if p_validade is null then raise exception 'Informe até quando vale a nova matrícula.' using errcode = 'P0001'; end if;
    if p_validade <= public.hoje_sp() or p_validade > public.hoje_sp() + 730 then
      raise exception 'Confira a nova validade: precisa ser depois de hoje e em até 2 anos.' using errcode = 'P0001';
    end if;
    select comprovante_path into v_antigo from public.alunos where usuario_id = r.aluno_id for update;
    if exists (select 1 from public.alunos where usuario_id = r.aluno_id and matricula_validade >= p_validade) then
      raise exception 'A nova validade precisa ser depois da atual.' using errcode = 'P0001';
    end if;
    update public.alunos set matricula_validade = p_validade, comprovante_path = r.comprovante_path where usuario_id = r.aluno_id;
  else
    if length(trim(coalesce(p_resposta, ''))) < 3 then
      raise exception 'Informe o motivo da recusa.' using errcode = 'P0001';
    end if;
    v_antigo := r.comprovante_path;
  end if;

  update public.renovacoes_matricula
     set status = case when p_aprovar then 'aprovada'::public.status_analise else 'recusada'::public.status_analise end,
         validade_nova = case when p_aprovar then p_validade end,
         resposta = nullif(trim(coalesce(p_resposta, '')), ''),
         analisado_por = auth.uid(), analisado_em = now()
   where id = p_id;

  insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
  values (r.aluno_id,
          case when p_aprovar then 'renovacao_aprovada' else 'renovacao_recusada' end,
          case when p_aprovar then 'Matrícula renovada' else 'Comprovante de matrícula não aceito' end,
          case when p_aprovar then 'Sua matrícula agora vale até ' || to_char(p_validade, 'DD/MM/YYYY') || '.'
               else 'Motivo: ' || rtrim(trim(p_resposta), '.') || '. Envie outro comprovante pelo app.' end,
          jsonb_build_object('renovacao_id', r.id));
  return case when v_antigo is distinct from (select comprovante_path from public.alunos where usuario_id = r.aluno_id) then v_antigo end;
end;
$$;

-- Avisos de vencimento: agora mandam renovar pelo app. Quem já enviou não recebe.
create or replace function public.avisar_matriculas()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hoje date := public.hoje_sp();
  v_n int;
  v_m int;
begin
  insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
  select a.usuario_id, 'matricula_vencendo', 'Sua matrícula vence em ' || (a.matricula_validade - v_hoje) || ' dias',
         'O comprovante de matrícula vale até ' || to_char(a.matricula_validade, 'DD/MM/YYYY')
           || '. Envie o comprovante novo pelo app, em Renovar matrícula, para continuar reservando.',
         jsonb_build_object('validade', a.matricula_validade)
    from public.alunos a join public.usuarios u on u.id = a.usuario_id
   where u.ativo and a.situacao = 'ativo' and a.matricula_validade in (v_hoje + 15, v_hoje + 5)
     and not exists (select 1 from public.renovacoes_matricula r where r.aluno_id = a.usuario_id and r.status = 'pendente');
  get diagnostics v_n = row_count;

  insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
  select a.usuario_id, 'matricula_vencida', 'Sua matrícula venceu',
         'Envie o comprovante novo pelo app, em Renovar matrícula. Até a Secretaria de Educação aprovar, você não consegue reservar viagens.',
         jsonb_build_object('validade', a.matricula_validade)
    from public.alunos a join public.usuarios u on u.id = a.usuario_id
   where u.ativo and a.situacao = 'ativo' and a.matricula_validade = v_hoje - 1
     and not exists (select 1 from public.renovacoes_matricula r where r.aluno_id = a.usuario_id and r.status = 'pendente');
  get diagnostics v_m = row_count;
  return v_n + v_m;
end;
$$;
revoke all on function public.avisar_matriculas() from public;

-- Auditoria
drop trigger if exists renovacoes_auditoria on public.renovacoes_matricula;
create trigger renovacoes_auditoria after insert or update or delete on public.renovacoes_matricula
  for each row execute function public.registrar_auditoria();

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
      'onibus', 'motoristas', 'pontos', 'viagem_pontos', 'viagens_modelo', 'escala_modelo', 'parametros', 'viagens_dia',
      'viagem_dia_onibus', 'embarques', 'usuarios']
    else array[]::text[]
  end;
$$;

revoke execute on function public.enviar_renovacao(text, text), public.analisar_renovacao(uuid, boolean, date, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.enviar_renovacao(text, text), public.analisar_renovacao(uuid, boolean, date, text), public.avisar_matriculas() from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant execute on function public.enviar_renovacao(text, text), public.analisar_renovacao(uuid, boolean, date, text) to authenticated';
    execute 'revoke execute on function public.avisar_matriculas() from authenticated';
  end if;
end;
$$;
