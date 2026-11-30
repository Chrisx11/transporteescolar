/**
 * Juntar viagens do mesmo horário (ex.: idas das 17:00 de Itaperuna com poucos alunos).
 * Calendário: 25/10/2026 = domingo, 26/10 = segunda.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, falhaComo, relogio, uid } from "./apoio";

let db: PGlite;
const SEMTRANSP = uid("aaaaaaaa", 1);
const M1 = uid("eeeeeeee", 1);
const M2 = uid("eeeeeeee", 2);
const A = uid("bbbbbbbb", 1);
const B = uid("bbbbbbbb", 2);
const C = uid("bbbbbbbb", 3);
const ids: Record<string, string> = {};
let cpf = 800000000;

async function usuario(id: string, perfil: string) {
  await db.query("insert into auth.users (id) values ($1)", [id]);
  await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [
    id,
    cpfDe(cpf++),
    `Pessoa ${id.slice(-2)}`,
    perfil,
  ]);
}
const viagem = async (modelo: string) =>
  (await db.query<{ id: string }>("select id from viagens_dia where viagem_modelo_id = $1 and data = '2026-10-26'", [modelo])).rows[0].id;

beforeAll(async () => {
  db = await criarBanco();
  await usuario(SEMTRANSP, "semtransp");
  await usuario(M1, "motorista");
  await usuario(M2, "motorista");
  await db.query("insert into motoristas (usuario_id) values ($1), ($2)", [M1, M2]);
  const on = async (p: string) =>
    (await db.query<{ id: string }>("insert into onibus (prefixo, placa, capacidade) values ($1, $1, 40) returning id", [p])).rows[0].id;
  ids.o1 = await on("01");
  ids.o2 = await on("02");
  // Duas idas das 17:00 de Itaperuna (a do seed + uma segunda linha).
  ids.m1 = (await db.query<{ id: string }>("select id from viagens_modelo where cidade = 'itaperuna' and nome = 'Ida noite'")).rows[0].id;
  ids.m2 = (await db.query<{ id: string }>(
    `insert into viagens_modelo (cidade, nome, sentido, hora_saida, prazo_tipo, prazo_hora, dias_semana)
     values ('itaperuna', 'Ida noite UNIG', 'ida', '17:00', 'mesmo_dia', '15:00', '{1,2,3,4,5,6}') returning id`,
  )).rows[0].id;
  await db.query(
    "insert into escala_modelo (viagem_modelo_id, dia_semana, onibus_id, motorista_id) values ($1, 1, $3, $4), ($2, 1, $5, $6)",
    [ids.m1, ids.m2, ids.o1, M1, ids.o2, M2],
  );
  for (const [al, m] of [
    [A, ids.m1],
    [B, ids.m2],
    [C, ids.m2],
  ]) {
    await usuario(al, "aluno");
    await db.query("insert into alunos (usuario_id, situacao, matricula_validade) values ($1, 'ativo', '2026-12-31')", [al]);
    await db.query("insert into aluno_viagens (aluno_id, viagem_modelo_id) values ($1, $2)", [al, m]);
  }
  await relogio(db, "2026-10-26 08:00:00-03");
  await como(db, SEMTRANSP, "select gerar_viagens_dia(2)");
  ids.v1 = await viagem(ids.m1);
  ids.v2 = await viagem(ids.m2);
  await como(db, A, "select reservar($1)", [ids.v1]);
  await como(db, B, "select reservar($1)", [ids.v2]);
  await como(db, C, "select reservar($1)", [ids.v2]);
}, 180_000);

describe("juntar viagens do mesmo horário", () => {
  it("antes do prazo fechar não deixa juntar", async () => {
    expect(await falhaComo(db, SEMTRANSP, "select juntar_viagens($1, array[$2]::uuid[])", [ids.v1, ids.v2])).toMatch(/prazo fecha/);
  });

  it("aluno não junta viagens", async () => {
    await relogio(db, "2026-10-26 15:05:00-03");
    await como(db, SEMTRANSP, "select fechar_prazos()");
    expect(await falhaComo(db, A, "select juntar_viagens($1, array[$2]::uuid[])", [ids.v1, ids.v2])).toBeTruthy();
  });

  it("depois do prazo: os alunos passam para a viagem que fica, no ônibus dela, e são avisados", async () => {
    const [r] = await como<{ juntar_viagens: number }>(db, SEMTRANSP, "select juntar_viagens($1, array[$2]::uuid[])", [ids.v1, ids.v2]);
    expect(r.juntar_viagens).toBe(2);
    const reservas = await db.query<{ aluno_id: string; prefixo: string }>(
      `select r.aluno_id, o.prefixo from reservas r join viagem_dia_onibus x on x.id = r.viagem_dia_onibus_id join onibus o on o.id = x.onibus_id
        where r.viagem_dia_id = $1 and r.status = 'ativa' order by r.aluno_id`,
      [ids.v1],
    );
    expect(reservas.rows).toEqual([A, B, C].map((a) => ({ aluno_id: a, prefixo: "01" })));
    const v2 = await db.query<{ status: string; ocorrencia_descricao: string }>("select status, ocorrencia_descricao from viagens_dia where id = $1", [ids.v2]);
    expect(v2.rows[0].status).toBe("cancelada");
    expect(v2.rows[0].ocorrencia_descricao).toMatch(/Unida à viagem "Ida noite"/);
    // O ônibus 02 ficou livre.
    expect((await db.query("select 1 from viagem_dia_onibus where viagem_dia_id = $1", [ids.v2])).rows).toHaveLength(0);
    const avisos = await db.query<{ evento: string }>("select evento from notificacoes where usuario_id = $1 order by id", [B]);
    expect(avisos.rows.map((x) => x.evento)).toEqual(expect.arrayContaining(["viagem_unida", "onibus_atribuido"]));
  });

  it("o motorista da viagem que fica vê os três alunos na lista", async () => {
    const t = (await db.query<{ id: string }>("select id from viagem_dia_onibus where viagem_dia_id = $1", [ids.v1])).rows[0].id;
    const lista = await como(db, M1, "select aluno_id from lista_embarque($1)", [t]);
    expect(lista).toHaveLength(3);
  });

  it("não junta viagem de outro horário ou já cancelada", async () => {
    expect(await falhaComo(db, SEMTRANSP, "select juntar_viagens($1, array[$2]::uuid[])", [ids.v1, ids.v2])).toMatch(/cancelada/);
  });
});
