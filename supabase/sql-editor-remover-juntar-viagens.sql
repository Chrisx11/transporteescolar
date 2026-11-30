-- O recurso "Juntar viagens" foi retirado (gerava confusão). Para dias com
-- poucos alunos, a SEMTRANSP escolhe menos ônibus; cada linha continua separada.
drop function if exists public.juntar_viagens(uuid, uuid[]);
