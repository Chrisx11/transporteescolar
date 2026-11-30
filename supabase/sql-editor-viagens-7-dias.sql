-- As viagens passam a ser criadas com 7 dias de antecedência (antes: 2), para
-- a SEMTRANSP preparar a semana seguinte (ex.: na sexta, ver e ajustar a segunda).
-- A reserva continua abrindo só às 00:00 do dia anterior (parâmetro), então
-- nada muda para o aluno.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('gerar-viagens-dia', '5 3 * * *', 'select public.gerar_viagens_dia(7)');
  end if;
end;
$$;
