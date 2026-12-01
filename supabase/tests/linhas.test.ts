/**
 * Linhas: a ida guarda a volta que o mesmo ônibus faz. O ônibus da ida entra
 * sozinho na volta; juntar linhas vale para a ida e a volta; na volta, o ônibus
 * da linha que desceu no ponto busca os alunos daquele ponto.
 * Calendário: 25/10/2026 = domingo, 26/10 = segunda.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, falhaComo, relogio, uid } from "./apoio";

let db: PGlite;
const SEMTRANSP = uid("aaaaaaaa", 1);
const M1 = uid("eeeeeeee", 1);
const M2 = uid("eeeeeeee", 2);
const M3 = uid("eeeeeeee", 3);
const ALUNOS = [1, 2, 3, 4, 5].map((n) => uid("bbbbbbbb", n));
const ids: Record<string, string> = {};
let cpf = 840000000;

async function usuario(id: string, perfil: string) {
  await db.query("insert into auth.users (id) values ($1)", [id]);
  await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [id, cpfDe(cpf++), `P ${id.slice(-3)}`, perfil]);
}
const modelo = async (cidade: string, nome: string) =>
  (await db.query<{ id: string }>("select id from viagens_modelo where cidade = $1 and nome = $2", [cidade, nome])).rows[0].id;
const doDia = async (modeloId: string) =>
  (await db.query<{ id: string }>("select id from viagens_dia where viagem_modelo_id = $1 and data = '2026-10-26'", [modeloId])).rows[0].id;
const onibusDe = async (viagem: string) =>
  (
    await db.query<{ prefixo: string; motorista_id: string | null }>(
      "select o.prefixo, x.motorista_id from viagem_dia_onibus x join onibus o on o.id = x.onibus_id where x.viagem_dia_id = $1 order by o.prefixo",
      [viagem],
    )
  ).rows;
const novaIda = async (nome: string) =>
  (
    await db.query<{ id: string }>(
      `insert into viagens_modelo (cidade, nome, sentido, hora_saida, prazo_tipo, prazo_hora, dias_semana)
       values ('itaperuna', $1, 'ida', '17:00', 'mesmo_dia', '15:00', '{1,2,3,4,5,6}') returning id`,
      [nome],
    )
  ).rows[0].id;
const onibus = async (prefixo: string, cap: number) =>
  (await db.query<{ id: string }>("insert into onibus (prefixo, placa, capacidade) values ($1, $1, $2) returning id", [prefixo, cap])).rows[0].id;
const ponto = async (nome: string, cidade: string) =>
  (await db.query<{ id: string }>("insert into pontos (nome, cidade) values ($1, $2) returning id", [nome, cidade])).rows[0].id;

beforeAll(async () => {
  db = await criarBanco();
  await usuario(SEMTRANSP, "semtransp");
  for (const m of [M1, M2, M3]) {
    await usuario(m, "motorista");
    await db.query("insert into motoristas (usuario_id) values ($1)", [m]);
  }
  ids.idaA = await modelo("itaperuna", "Ida noite");
  ids.idaB = await novaIda("Ida noite B");
  ids.idaC = await novaIda("Ida noite C");
  ids.volta = await modelo("itaperuna", "Volta noite");
  ids.l1 = await onibus("L1", 40);
  ids.l2 = await onibus("L2", 3);
  ids.l3 = await onibus("L3", 30);

  // Linhas A e B: ida 17:00 e volta 22:00 no mesmo ônibus. C fica sem volta.
  await como(db, SEMTRANSP, "update viagens_modelo set volta_modelo_id = $2, pode_adiantar = true where id = any($1)", [[ids.idaA, ids.idaB], ids.volta]);
  // Escala semanal só na ida: segunda, L1 com M1 na linha A.
  await como(db, SEMTRANSP, "insert into escala_modelo (viagem_modelo_id, dia_semana, onibus_id, motorista_id) values ($1, 1, $2, $3)", [ids.idaA, ids.l1, M1]);

  // Pontos: a linha A desce no IFF, a linha B na UNIG; a volta embarca nos dois.
  ids.iff = await ponto("TESTE IFF", "itaperuna");
  ids.unig = await ponto("TESTE UNIG", "itaperuna");
  await como(
    db,
    SEMTRANSP,
    `insert into viagem_pontos (viagem_modelo_id, ponto_id, tipo, ordem) values
       ($1, $3, 'desembarque', 1), ($2, $4, 'desembarque', 1), ($5, $3, 'embarque', 1), ($5, $4, 'embarque', 2)`,
    [ids.idaA, ids.idaB, ids.iff, ids.unig, ids.volta],
  );

  for (const a of ALUNOS) {
    await usuario(a, "aluno");
    await db.query("insert into alunos (usuario_id, situacao, matricula_validade) values ($1, 'ativo', '2026-12-31')", [a]);
    await db.query("insert into aluno_viagens (aluno_id, viagem_modelo_id) values ($1, $2)", [a, ids.volta]);
  }
  await relogio(db, "2026-10-25 10:00:00-03");
  await como(db, SEMTRANSP, "select gerar_viagens_dia(2)");
  ids.vA = await doDia(ids.idaA);
  ids.vB = await doDia(ids.idaB);
  ids.vC = await doDia(ids.idaC);
  ids.v22 = await doDia(ids.volta);
}, 180_000);

describe("linhas", () => {
  it("a volta da linha precisa ser uma volta da mesma cidade", async () => {
    const campos = await modelo("campos", "Volta noite");
    expect(await falhaComo(db, SEMTRANSP, "update viagens_modelo set volta_modelo_id = $2 where id = $1", [ids.idaC, campos])).toMatch(/volta de Itaperuna/);
    expect(await falhaComo(db, SEMTRANSP, "update viagens_modelo set volta_modelo_id = $2 where id = $1", [ids.volta, ids.volta])).toMatch(/Só uma ida/);
  });

  it("o ônibus da escala da ida já vem na volta das 22:00", async () => {
    expect(await onibusDe(ids.vA)).toEqual([{ prefixo: "L1", motorista_id: M1 }]);
    expect(await onibusDe(ids.v22)).toEqual([{ prefixo: "L1", motorista_id: M1 }]);
  });

  it("escolher o ônibus da ida no dia coloca na volta; trocar o motorista também troca lá", async () => {
    const x = await como<{ id: string }>(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id) values ($1, $2, $3) returning id", [ids.vB, ids.l2, M2]);
    expect((await onibusDe(ids.v22)).map((o) => o.prefixo)).toEqual(["L1", "L2"]);
    await como(db, SEMTRANSP, "update viagem_dia_onibus set motorista_id = $2 where id = $1", [x[0].id, M3]);
    expect((await onibusDe(ids.v22)).find((o) => o.prefixo === "L2")?.motorista_id).toBe(M3);
    await como(db, SEMTRANSP, "delete from viagem_dia_onibus where id = $1", [x[0].id]);
    expect((await onibusDe(ids.v22)).map((o) => o.prefixo)).toEqual(["L1"]);
  });

  it("linha sem volta não mexe em nenhuma volta", async () => {
    await como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id) values ($1, $2)", [ids.vC, ids.l3]);
    expect((await onibusDe(ids.v22)).map((o) => o.prefixo)).toEqual(["L1"]);
  });

  it("na volta, quem embarca na UNIG vai no ônibus da linha que desceu na UNIG", async () => {
    await como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id) values ($1, $2, $3)", [ids.vB, ids.l2, M2]);
    await como(db, ALUNOS[0], "select reservar($1, $2)", [ids.v22, ids.unig]);
    await como(db, ALUNOS[1], "select reservar($1, $2)", [ids.v22, ids.iff]);
    const r = await db.query<{ aluno_id: string; prefixo: string }>(
      "select r.aluno_id, o.prefixo from reservas r join viagem_dia_onibus x on x.id = r.viagem_dia_onibus_id join onibus o on o.id = x.onibus_id where r.viagem_dia_id = $1 and r.status = 'ativa'",
      [ids.v22],
    );
    const de = Object.fromEntries(r.rows.map((x) => [x.aluno_id, x.prefixo]));
    expect(de[ALUNOS[0]]).toBe("L2"); // o L1 tem mais lugares, mas quem desceu na UNIG foi o L2
    expect(de[ALUNOS[1]]).toBe("L1");
  });

  it("juntar linhas num ônibus só: recusa se a volta não couber", async () => {
    // Tira o L2 da linha B; a volta fica só com o L1. Agora o L2 (3 lugares) atende A e B,
    // mas a volta teria 4 alunos: não cabe.
    await como(db, SEMTRANSP, "delete from viagem_dia_onibus where viagem_dia_id = $1", [ids.vB]);
    await como(db, SEMTRANSP, "delete from viagem_dia_onibus where viagem_dia_id = $1", [ids.vA]);
    expect((await onibusDe(ids.v22)).length).toBe(0);
    for (const a of ALUNOS.slice(2, 4)) await como(db, a, "select reservar($1, $2)", [ids.v22, ids.iff]);
    await como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado) values ($1, $2, $3, true)", [ids.vA, ids.l2, M2]);
    expect(
      await falhaComo(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado) values ($1, $2, $3, true)", [ids.vB, ids.l2, M2]),
    ).toMatch(/Não cabe na volta das 22:00: são 4 aluno\(s\) para 3 lugares/);
    // Com um ônibus maior, junta.
    await como(db, SEMTRANSP, "delete from viagem_dia_onibus where viagem_dia_id = $1", [ids.vA]);
    await como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado) values ($1, $2, $3, true)", [ids.vA, ids.l1, M1]);
    await como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado) values ($1, $2, $3, true)", [ids.vB, ids.l1, M1]);
    expect((await onibusDe(ids.v22)).map((o) => o.prefixo)).toEqual(["L1"]);
  });

  it("permissão para adiantar: uma linha por dia, só nas linhas que podem", async () => {
    expect(await falhaComo(db, SEMTRANSP, "select definir_adiantar_2030($1, true)", [ids.vC])).toMatch(/pode adiantar/);
    expect(await falhaComo(db, M1, "select definir_adiantar_2030($1, true)", [ids.vA])).toMatch(/Secretaria de Transportes/);
    await como(db, SEMTRANSP, "select definir_adiantar_2030($1, true)", [ids.vA]);
    await como(db, SEMTRANSP, "select definir_adiantar_2030($1, true)", [ids.vB]);
    const marcadas = await db.query<{ id: string }>("select id from viagens_dia where data = '2026-10-26' and adiantar_2030");
    expect(marcadas.rows.map((x) => x.id)).toEqual([ids.vB]);
    const aviso = await db.query("select 1 from notificacoes where usuario_id = $1 and evento = 'permissao_adiantar'", [M1]);
    expect(aviso.rows.length).toBe(2);
  });
});
