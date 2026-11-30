-- =====================================================================
-- Pontos só de embarque, só de desembarque ou dos dois.
-- Em Italva: embarque = ida, desembarque = volta. Na cidade: desembarque =
-- ida, embarque = volta. Na reserva, o aluno só vê, em cada pergunta, os
-- pontos que servem para aquilo. A ordem segue a rota de embarque; os pontos
-- só de desembarque ficam depois (ordem 500 em diante).
--
-- Cadastra os pontos da linha de Itaperuna (Italva x Itaperuna e volta).
-- =====================================================================

alter table public.pontos add column if not exists embarque boolean not null default true;
alter table public.pontos add column if not exists desembarque boolean not null default true;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pontos_serve_algo') then
    alter table public.pontos add constraint pontos_serve_algo check (embarque or desembarque);
  end if;
end;
$$;

insert into public.pontos (nome, cidade, linha, ordem, embarque, desembarque)
select v.nome, v.cidade::public.cidade, v.linha::public.cidade, v.ordem, v.embarque, v.desembarque
from (values
  ('Secretaria de Obras', 'italva', 'itaperuna', 10, true, false),
  ('Chicão Barbeiro', 'italva', 'itaperuna', 20, true, false),
  ('Sirênio', 'italva', 'itaperuna', 30, true, false),
  ('Posto Itacir', 'italva', 'itaperuna', 40, true, false),
  ('Ponto de Ônibus Padaria Italvense', 'italva', 'itaperuna', 50, true, false),
  ('Italaje', 'italva', 'itaperuna', 60, true, false),
  ('Sicob', 'italva', 'itaperuna', 70, true, false),
  ('João Guimarães', 'italva', 'itaperuna', 80, true, true),
  ('Calcário Maravilha', 'italva', 'itaperuna', 90, true, true),
  ('Ponto Junior Mecânico', 'italva', 'itaperuna', 100, true, false),
  ('Itablocos Degril', 'italva', 'itaperuna', 110, true, false),
  ('Beira Chão Antônio Pintor', 'italva', 'itaperuna', 120, true, true),
  ('Beira Chão Cristiano Vanil', 'italva', 'itaperuna', 130, true, true),
  ('Cimento Paraqui', 'italva', 'itaperuna', 140, true, false),
  ('Posto Ramiro', 'italva', 'itaperuna', 150, true, true),
  ('São Pedro', 'italva', 'itaperuna', 510, false, true),
  ('Borracharia Leoncio', 'italva', 'itaperuna', 530, false, true),
  ('Cimento Paraiso (CEDAE)', 'italva', 'itaperuna', 540, false, true),
  ('Entrada Cantagalo', 'italva', 'itaperuna', 550, false, true),
  ('Itapneus', 'italva', 'itaperuna', 580, false, true),
  ('Itablocos Betel', 'italva', 'itaperuna', 590, false, true),
  ('Junior Mecânico', 'italva', 'itaperuna', 600, false, true),
  ('Lamar', 'italva', 'itaperuna', 630, false, true),
  ('Curva Perigosa', 'italva', 'itaperuna', 640, false, true),
  ('Antiga Emil', 'italva', 'itaperuna', 650, false, true),
  ('Biblioteca', 'italva', 'itaperuna', 660, false, true),
  ('Padaria Italvense', 'italva', 'itaperuna', 670, false, true),
  ('Entrada São Caetano', 'italva', 'itaperuna', 680, false, true),
  ('Elétrica Mesquita', 'italva', 'itaperuna', 690, false, true),
  ('Auto Escola', 'italva', 'itaperuna', 700, false, true),
  ('Alternativa Granitos', 'italva', 'itaperuna', 710, false, true),
  ('IFF', 'itaperuna', 'itaperuna', 10, true, true),
  ('UNIG', 'itaperuna', 'itaperuna', 20, true, true),
  ('Fluminense', 'itaperuna', 'itaperuna', 30, true, false),
  ('Dom Atacadista', 'itaperuna', 'itaperuna', 40, true, false),
  ('Rodoviária (Quiosques)', 'itaperuna', 'itaperuna', 50, true, false),
  ('Fundação (Camelô)', 'itaperuna', 'itaperuna', 60, true, false),
  ('UNIG de Baixo', 'itaperuna', 'itaperuna', 70, true, true),
  ('Fundação (SAMU)', 'itaperuna', 'itaperuna', 520, false, true),
  ('Correios', 'itaperuna', 'itaperuna', 530, false, true),
  ('Casa do biscoito', 'itaperuna', 'itaperuna', 540, false, true),
  ('Rodoviária', 'itaperuna', 'itaperuna', 550, false, true),
  ('FIAT (Redentor)', 'itaperuna', 'itaperuna', 560, false, true),
  ('Fluminense (Estácio)', 'itaperuna', 'itaperuna', 570, false, true)
) as v (nome, cidade, linha, ordem, embarque, desembarque)
where not exists (
  select 1 from public.pontos p where p.nome = v.nome and p.cidade = v.cidade::public.cidade and p.linha is not distinct from v.linha::public.cidade
);
