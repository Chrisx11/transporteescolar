-- =====================================================================
-- Horários no pedido de passe (02/12/2026)
--
-- No cadastro novo (/cadastro), depois do turno, o aluno escolhe a linha da ida
-- e o horário da volta. Ao aprovar o pedido, essas rotas já ficam liberadas para
-- ele (aluno_viagens); a Educação pode mudar depois na ficha do aluno.
-- =====================================================================
alter table public.pre_cadastros
  add column if not exists ida_modelo_id uuid references public.viagens_modelo (id) on delete set null,
  add column if not exists volta_modelo_id uuid references public.viagens_modelo (id) on delete set null;
comment on column public.pre_cadastros.ida_modelo_id is 'Linha (ida) escolhida no cadastro; liberada ao aprovar.';
comment on column public.pre_cadastros.volta_modelo_id is 'Horário de volta escolhido no cadastro; liberado ao aprovar (vale para as voltas do mesmo horário).';
