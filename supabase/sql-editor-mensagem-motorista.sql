-- Mensagem do motorista para os alunos da lista do ônibus dele (Notificações do app do motorista).
-- Vai como notificação no celular (push) e fica em Avisos, no app do aluno.

-- Trechos de hoje do motorista logado, com quantos alunos estão na lista do ônibus.
create or replace function public.trechos_para_mensagem()
returns table (viagem_dia_onibus_id uuid, nome text, sentido text, saida_em timestamptz, prefixo text, alunos int)
language sql
stable
security definer
set search_path = public
as $$
  select x.id, v.nome, v.sentido::text, v.saida_em, o.prefixo,
         (select count(distinct r.aluno_id)::int
            from public.reservas r
           where r.status = 'ativa'
             and (r.viagem_dia_onibus_id = x.id or r.viagem_dia_onibus_id in (select public.companheiros(x.id))))
    from public.viagem_dia_onibus x
    join public.viagens_dia v on v.id = x.viagem_dia_id
    join public.onibus o on o.id = x.onibus_id
   where x.motorista_id = auth.uid()
     and v.data = (public.agora() at time zone 'America/Sao_Paulo')::date
     and x.encerrada_em is null
     and v.status not in ('encerrada', 'cancelada')
   order by v.saida_em, v.nome;
$$;

create or replace function public.mensagem_motorista(p_vdo uuid, p_texto text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  x public.viagem_dia_onibus;
  v public.viagens_dia;
  o public.onibus;
  v_texto text := btrim(regexp_replace(coalesce(p_texto, ''), '\s+', ' ', 'g'));
  v_qtd int;
begin
  select * into x from public.viagem_dia_onibus where id = p_vdo;
  if not found or x.motorista_id is distinct from auth.uid() then
    raise exception 'Você não está na escala desta viagem.' using errcode = 'P0001';
  end if;
  select * into v from public.viagens_dia where id = x.viagem_dia_id;
  if x.encerrada_em is not null or v.status in ('encerrada', 'cancelada') then
    raise exception 'Esta viagem já foi encerrada ou cancelada.' using errcode = 'P0001';
  end if;
  if char_length(v_texto) < 3 then raise exception 'Escreva a mensagem.' using errcode = 'P0001'; end if;
  if char_length(v_texto) > 300 then raise exception 'A mensagem pode ter até 300 letras.' using errcode = 'P0001'; end if;
  -- Evita mandar duas vezes sem querer (toque repetido).
  if exists (
    select 1 from public.notificacoes n
     where n.evento = 'mensagem_motorista'
       and n.referencia->>'motorista_id' = auth.uid()::text
       and n.criado_em > now() - interval '20 seconds'
  ) then
    raise exception 'Mensagem enviada há poucos segundos. Espere um pouco para mandar outra.' using errcode = 'P0001';
  end if;
  select * into o from public.onibus where id = x.onibus_id;

  insert into public.notificacoes (usuario_id, evento, titulo, conteudo, referencia)
  select distinct r.aluno_id, 'mensagem_motorista',
         'Motorista do ônibus ' || o.prefixo || ' (' || public.hora_sp(v.saida_em) || ')',
         v_texto,
         jsonb_build_object('viagem_dia_id', v.id, 'motorista_id', auth.uid())
    from public.reservas r
   where r.status = 'ativa'
     and (r.viagem_dia_onibus_id = x.id or r.viagem_dia_onibus_id in (select public.companheiros(x.id)));
  get diagnostics v_qtd = row_count;
  if v_qtd = 0 then raise exception 'Ainda não há alunos na lista deste ônibus.' using errcode = 'P0001'; end if;
  return v_qtd;
end;
$$;

revoke all on function public.trechos_para_mensagem() from public, anon;
revoke all on function public.mensagem_motorista(uuid, text) from public, anon;
grant execute on function public.trechos_para_mensagem() to authenticated;
grant execute on function public.mensagem_motorista(uuid, text) to authenticated;
