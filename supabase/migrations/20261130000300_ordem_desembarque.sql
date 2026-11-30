-- Ordem própria para o desembarque: a lista de "onde vai descer" segue a ordem
-- da rota de desembarque (a de embarque continua em "ordem").
alter table public.pontos add column if not exists ordem_desembarque int;
comment on column public.pontos.ordem_desembarque is 'Posição na lista de desembarque (vazio = usa a ordem de embarque).';

-- Linha de Itaperuna, conforme as listas da SEMTRANSP.
-- Embarque: Italva (ida) e Itaperuna (volta).
update public.pontos set ordem = 10 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Secretaria de Obras';
update public.pontos set ordem = 20 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Chicão Barbeiro';
update public.pontos set ordem = 30 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Sirênio';
update public.pontos set ordem = 40 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Posto Itacir';
update public.pontos set ordem = 50 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Ponto de Ônibus Padaria Italvense';
update public.pontos set ordem = 60 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Italaje';
update public.pontos set ordem = 70 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Sicob';
update public.pontos set ordem = 80 where linha = 'itaperuna' and cidade = 'italva' and nome = 'João Guimarães';
update public.pontos set ordem = 90 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Calcário Maravilha';
update public.pontos set ordem = 100 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Ponto Junior Mecânico';
update public.pontos set ordem = 110 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Itablocos Degril';
update public.pontos set ordem = 120 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Beira Chão Antônio Pintor';
update public.pontos set ordem = 130 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Beira Chão Cristiano Vanil';
update public.pontos set ordem = 140 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Cimento Paraqui';
update public.pontos set ordem = 150 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Posto Ramiro';
update public.pontos set ordem = 10 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'IFF';
update public.pontos set ordem = 20 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'UNIG';
update public.pontos set ordem = 30 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'Fluminense';
update public.pontos set ordem = 40 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'Dom Atacadista';
update public.pontos set ordem = 50 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'Rodoviária (Quiosques)';
update public.pontos set ordem = 60 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'Fundação (Camelô)';
update public.pontos set ordem = 70 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'UNIG de Baixo';
-- Desembarque: Itaperuna (ida) e Italva (volta).
update public.pontos set ordem_desembarque = 10 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'UNIG de Baixo';
update public.pontos set ordem_desembarque = 20 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'Fundação (SAMU)';
update public.pontos set ordem_desembarque = 30 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'Correios';
update public.pontos set ordem_desembarque = 40 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'Casa do biscoito';
update public.pontos set ordem_desembarque = 50 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'Rodoviária';
update public.pontos set ordem_desembarque = 60 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'FIAT (Redentor)';
update public.pontos set ordem_desembarque = 70 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'Fluminense (Estácio)';
update public.pontos set ordem_desembarque = 80 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'UNIG';
update public.pontos set ordem_desembarque = 90 where linha = 'itaperuna' and cidade = 'itaperuna' and nome = 'IFF';
update public.pontos set ordem_desembarque = 10 where linha = 'itaperuna' and cidade = 'italva' and nome = 'São Pedro';
update public.pontos set ordem_desembarque = 20 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Posto Ramiro';
update public.pontos set ordem_desembarque = 30 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Borracharia Leoncio';
update public.pontos set ordem_desembarque = 40 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Cimento Paraiso (CEDAE)';
update public.pontos set ordem_desembarque = 50 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Entrada Cantagalo';
update public.pontos set ordem_desembarque = 60 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Beira Chão Cristiano Vanil';
update public.pontos set ordem_desembarque = 70 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Beira Chão Antônio Pintor';
update public.pontos set ordem_desembarque = 80 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Itapneus';
update public.pontos set ordem_desembarque = 90 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Itablocos Betel';
update public.pontos set ordem_desembarque = 100 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Junior Mecânico';
update public.pontos set ordem_desembarque = 110 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Calcário Maravilha';
update public.pontos set ordem_desembarque = 120 where linha = 'itaperuna' and cidade = 'italva' and nome = 'João Guimarães';
update public.pontos set ordem_desembarque = 130 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Lamar';
update public.pontos set ordem_desembarque = 140 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Curva Perigosa';
update public.pontos set ordem_desembarque = 150 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Antiga Emil';
update public.pontos set ordem_desembarque = 160 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Biblioteca';
update public.pontos set ordem_desembarque = 170 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Padaria Italvense';
update public.pontos set ordem_desembarque = 180 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Entrada São Caetano';
update public.pontos set ordem_desembarque = 190 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Elétrica Mesquita';
update public.pontos set ordem_desembarque = 200 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Auto Escola';
update public.pontos set ordem_desembarque = 210 where linha = 'itaperuna' and cidade = 'italva' and nome = 'Alternativa Granitos';
