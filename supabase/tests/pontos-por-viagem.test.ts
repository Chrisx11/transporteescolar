/**
 * Pontos por viagem: cada viagem modelo tem os seus pontos de embarque e de
 * desembarque, na ordem escolhida pela SEMTRANSP. A reserva só aceita esses
 * pontos e a lista do motorista segue a ordem da viagem (não a do cadastro).
 * Calendário: 25/10/2026 = domingo, 26/10 = segunda.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, falhaComo, relogio, uid } from "./apoio";

let db: PGlite;
const SEMTRANSP = uid("aaaaaaaa", 1);
const ALUNOS = [uid("bbbbbbbb", 1), uid("bbbbbbbb", 2), uid("bbbbbbbb", 3)];
const ids: Record<string, string> = {};
let cpf = 830000000;

async function usuario(id: string, perfil: string) {
  await db.query("insert into auth.users (id) values ($1)", [id]);
  await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [id, cpfDe(cpf++), `P ${id.slice(-2)}`, perfil]);
}
const ponto = async (nome: string, cidade: string, ordem: number) =>
  (await db.query<{ id: string }>("insert into pontos (nome, cidade, ordem) values ($1, $2, $3) returning id", [nome, cidade, ordem])).rows[0].id;

beforeAll(async () => {
  db = await criarBanco();
  await usuario(SEMTRANSP, "semtransp");
  ids.centro = (await db.query<{ id: string }>("select id from viagens_modelo where cidade = 'campos' and nome = 'Ida noite'")).rows[0].id;
  ids.outra = (await db.query<{ id: string }>("select id from viagens_modelo where cidade = 'campos' and nome = 'Ida tarde'")).rows[0].id;
  for (const a of ALUNOS) {
    await usuario(a, "aluno");
    await db.query("insert into alunos (usuario_id, situacao, matricula_validade) values ($1, 'ativo', '2026-12-31')", [a]);
    await db.query("insert into aluno_viagens (aluno_id, viagem_modelo_id) values ($1, $2)", [a, ids.centro]);
  }
  // No cadastro geral, a ordem é A, B, C; na viagem, a SEMTRANSP escolhe C, A, B.
  ids.a = await ponto("A", "italva", 1);
  ids.b = await ponto("B", "italva", 2);
  ids.c = await ponto("C", "italva", 3);
  ids.d = await ponto("D (só da outra viagem)", "italva", 4);
  ids.uenf = await ponto("UENF", "campos", 1);
  await como(
    db,
    SEMTRANSP,
    `insert into viagem_pontos (viagem_modelo_id, ponto_id, tipo, ordem) values
       ($1, $2, 'embarque', 1), ($1, $3, 'embarque', 2), ($1, $4, 'embarque', 3), ($1, $5, 'desembarque', 1), ($6, $7, 'embarque', 1)`,
    [ids.centro, ids.c, ids.a, ids.b, ids.uenf, ids.outra, ids.d],
  );
  ids.onibus = (await db.query<{ id: string }>("insert into onibus (prefixo, placa, capacidade) values ('01', '01', 40) returning id")).rows[0].id;
  await relogio(db, "2026-10-26 08:00:00-03");
  await como(db, SEMTRANSP, "select gerar_viagens_dia(2)");
  ids.v = (await db.query<{ id: string }>("select id from viagens_dia where viagem_modelo_id = $1 and data = '2026-10-26'", [ids.centro])).rows[0].id;
  ids.t = (await db.query<{ id: string }>("insert into viagem_dia_onibus (viagem_dia_id, onibus_id) values ($1, $2) returning id", [ids.v, ids.onibus])).rows[0].id;
}, 180_000);

describe("pontos por viagem", () => {
  it("só a SEMTRANSP monta os pontos da viagem", async () => {
    expect(
      await falhaComo(db, ALUNOS[0], "insert into viagem_pontos (viagem_modelo_id, ponto_id, tipo, ordem) values ($1, $2, 'embarque', 9)", [ids.centro, ids.d]),
    ).toMatch(/row-level security|permissão/);
  });

  it("o aluno vê só os pontos da viagem, na ordem dela", async () => {
    const r = await como<{ tipo: string; nome: string }>(db, ALUNOS[0], "select tipo, nome from pontos_das_viagens($1)", [[ids.v]]);
    expect(r.filter((x) => x.tipo === "embarque").map((x) => x.nome)).toEqual(["C", "A", "B"]);
    expect(r.filter((x) => x.tipo === "desembarque").map((x) => x.nome)).toEqual(["UENF"]);
  });

  it("ponto de outra viagem é recusado na reserva", async () => {
    expect(await falhaComo(db, ALUNOS[0], "select reservar($1, $2, $3)", [ids.v, ids.d, ids.uenf])).toMatch(/embarque em Italva desta viagem/);
    expect(await falhaComo(db, ALUNOS[0], "select reservar($1, $2, $3)", [ids.v, ids.a, ids.a])).toMatch(/desembarque em Campos desta viagem/);
  });

  it("a lista do motorista segue a ordem da viagem", async () => {
    await como(db, ALUNOS[0], "select reservar($1, $2, $3)", [ids.v, ids.a, ids.uenf]);
    await como(db, ALUNOS[1], "select reservar($1, $2, $3)", [ids.v, ids.b, ids.uenf]);
    await como(db, ALUNOS[2], "select reservar($1, $2, $3)", [ids.v, ids.c, ids.uenf]);
    const lista = await como<{ ponto_nome: string; ponto_ordem: number }>(db, SEMTRANSP, "select ponto_nome, ponto_ordem from lista_embarque($1)", [ids.t]);
    expect(lista.map((x) => x.ponto_nome)).toEqual(["C", "A", "B"]);
    expect(lista.map((x) => x.ponto_ordem)).toEqual([1, 2, 3]);
  });
});
