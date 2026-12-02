/**
 * Linhas: cada ida tem a sua volta (o mesmo ônibus). O ônibus da ida entra
 * sozinho na volta; juntar linhas vale para a ida e a volta; para o aluno,
 * voltas do mesmo horário são uma escolha só e o ponto decide a linha.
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
const modelo = async (cidade: string, nome: string, sentido = "ida") =>
  (await db.query<{ id: string }>("select id from viagens_modelo where cidade = $1 and nome = $2 and sentido = $3", [cidade, nome, sentido])).rows[0].id;
const doDia = async (modeloId: string) =>
  (await db.query<{ id: string }>("select id from viagens_dia where viagem_modelo_id = $1 and data = '2026-10-26'", [modeloId])).rows[0].id;
const onibusDe = async (viagem: string) =>
  (
    await db.query<{ prefixo: string; motorista_id: string | null }>(
      "select o.prefixo, x.motorista_id from viagem_dia_onibus x join onibus o on o.id = x.onibus_id where x.viagem_dia_id = $1 order by o.prefixo",
      [viagem],
    )
  ).rows;
const novoModelo = async (nome: string, sentido: string, hora: string) =>
  (
    await db.query<{ id: string }>(
      `insert into viagens_modelo (cidade, nome, sentido, hora_saida, duracao_min, prazo_tipo, prazo_hora, dias_semana)
       values ('itaperuna', $1, $2, $3, 60, 'mesmo_dia', '15:00', '{1,2,3,4,5,6}') returning id`,
      [nome, sentido, hora],
    )
  ).rows[0].id;
const onibus = async (prefixo: string, cap: number) =>
  (await db.query<{ id: string }>("insert into onibus (prefixo, placa, capacidade) values ($1, $1, $2) returning id", [prefixo, cap])).rows[0].id;
const ponto = async (nome: string, cidade: string) =>
  (await db.query<{ id: string }>("insert into pontos (nome, cidade) values ($1, $2) returning id", [nome, cidade])).rows[0].id;
const reservaDe = async (aluno: string) =>
  (
    await db.query<{ viagem_dia_id: string; prefixo: string | null }>(
      `select r.viagem_dia_id, o.prefixo from reservas r
         left join viagem_dia_onibus x on x.id = r.viagem_dia_onibus_id left join onibus o on o.id = x.onibus_id
        where r.aluno_id = $1 and r.status = 'ativa'`,
      [aluno],
    )
  ).rows;

beforeAll(async () => {
  db = await criarBanco();
  await usuario(SEMTRANSP, "semtransp");
  for (const m of [M1, M2, M3]) {
    await usuario(m, "motorista");
    await db.query("insert into motoristas (usuario_id) values ($1)", [m]);
  }
  ids.idaA = await modelo("itaperuna", "Ida noite");
  ids.voltaA = await modelo("itaperuna", "Volta noite", "volta");
  ids.idaB = await novoModelo("Ida noite B", "ida", "17:00");
  ids.voltaB = await novoModelo("Ida noite B", "volta", "22:00"); // a volta leva o nome da linha
  ids.idaC = await novoModelo("Ida noite C", "ida", "17:00");
  ids.l1 = await onibus("L1", 40);
  ids.l2 = await onibus("L2", 3);
  ids.l3 = await onibus("L3", 30);

  // Linhas A e B: ida 17:00 e volta 22:00 no mesmo ônibus, cada uma com a sua volta. C sem volta.
  await como(db, SEMTRANSP, "update viagens_modelo set volta_modelo_id = $2, pode_adiantar = true where id = $1", [ids.idaA, ids.voltaA]);
  await como(db, SEMTRANSP, "update viagens_modelo set volta_modelo_id = $2, pode_adiantar = true where id = $1", [ids.idaB, ids.voltaB]);
  // Escala semanal só na ida: segunda, L1 com M1 na linha A.
  await como(db, SEMTRANSP, "insert into escala_modelo (viagem_modelo_id, dia_semana, onibus_id, motorista_id) values ($1, 1, $2, $3)", [ids.idaA, ids.l1, M1]);

  // A volta da linha A embarca no IFF; a da linha B, na UNIG.
  ids.iff = await ponto("TESTE IFF", "itaperuna");
  ids.unig = await ponto("TESTE UNIG", "itaperuna");
  await como(db, SEMTRANSP, "insert into viagem_pontos (viagem_modelo_id, ponto_id, tipo, ordem) values ($1, $2, 'embarque', 1), ($3, $4, 'embarque', 1)", [
    ids.voltaA,
    ids.iff,
    ids.voltaB,
    ids.unig,
  ]);

  // Os alunos têm só a volta da linha A liberada: vale para as voltas do mesmo horário.
  for (const a of ALUNOS) {
    await usuario(a, "aluno");
    await db.query("insert into alunos (usuario_id, situacao, matricula_validade) values ($1, 'ativo', '2026-12-31')", [a]);
    await db.query("insert into aluno_viagens (aluno_id, viagem_modelo_id) values ($1, $2)", [a, ids.voltaA]);
  }
  await relogio(db, "2026-10-25 10:00:00-03");
  await como(db, SEMTRANSP, "select gerar_viagens_dia(2)");
  ids.vA = await doDia(ids.idaA);
  ids.vB = await doDia(ids.idaB);
  ids.vC = await doDia(ids.idaC);
  ids.v22A = await doDia(ids.voltaA);
  ids.v22B = await doDia(ids.voltaB);
}, 180_000);

describe("linhas", () => {
  it("a volta da linha é da mesma cidade e de uma linha só", async () => {
    const campos = await modelo("campos", "Volta noite", "volta");
    expect(await falhaComo(db, SEMTRANSP, "update viagens_modelo set volta_modelo_id = $2 where id = $1", [ids.idaC, campos])).toMatch(/volta de Itaperuna/);
    expect(await falhaComo(db, SEMTRANSP, "update viagens_modelo set volta_modelo_id = $2 where id = $1", [ids.idaC, ids.voltaA])).toMatch(/já é da linha Ida noite/);
    expect(await falhaComo(db, SEMTRANSP, "update viagens_modelo set volta_modelo_id = $2 where id = $1", [ids.voltaA, ids.voltaB])).toMatch(/Só uma ida/);
  });

  it("o ônibus da escala da ida já vem na volta da linha (e só nela)", async () => {
    expect(await onibusDe(ids.vA)).toEqual([{ prefixo: "L1", motorista_id: M1 }]);
    expect(await onibusDe(ids.v22A)).toEqual([{ prefixo: "L1", motorista_id: M1 }]);
    expect(await onibusDe(ids.v22B)).toEqual([]);
  });

  it("escolher o ônibus da ida no dia coloca na volta; trocar o motorista também troca lá", async () => {
    const x = await como<{ id: string }>(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id) values ($1, $2, $3) returning id", [ids.vB, ids.l2, M2]);
    expect(await onibusDe(ids.v22B)).toEqual([{ prefixo: "L2", motorista_id: M2 }]);
    await como(db, SEMTRANSP, "update viagem_dia_onibus set motorista_id = $2 where id = $1", [x[0].id, M3]);
    expect((await onibusDe(ids.v22B))[0].motorista_id).toBe(M3);
    await como(db, SEMTRANSP, "delete from viagem_dia_onibus where id = $1", [x[0].id]);
    expect(await onibusDe(ids.v22B)).toEqual([]);
  });

  it("linha sem volta não mexe em nenhuma volta", async () => {
    await como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id) values ($1, $2)", [ids.vC, ids.l3]);
    expect((await onibusDe(ids.v22A)).map((o) => o.prefixo)).toEqual(["L1"]);
    expect(await onibusDe(ids.v22B)).toEqual([]);
  });

  it("para o aluno, as duas voltas das 22:00 aparecem (liberou só uma)", async () => {
    const r = await como<{ viagem_dia_id: string }>(db, ALUNOS[0], "select viagem_dia_id from minhas_viagens('2026-10-26') where sentido = 'volta'");
    expect(r.map((x) => x.viagem_dia_id).sort()).toEqual([ids.v22A, ids.v22B].sort());
  });

  it("o ponto de embarque decide a linha; trocar o ponto troca de linha", async () => {
    await como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id) values ($1, $2, $3)", [ids.vB, ids.l2, M2]);
    await como(db, ALUNOS[0], "select reservar_no_horario($1, $2)", [[ids.v22A, ids.v22B], ids.unig]);
    expect(await reservaDe(ALUNOS[0])).toEqual([{ viagem_dia_id: ids.v22B, prefixo: "L2" }]);
    await como(db, ALUNOS[0], "select reservar_no_horario($1, $2)", [[ids.v22A, ids.v22B], ids.iff]);
    expect(await reservaDe(ALUNOS[0])).toEqual([{ viagem_dia_id: ids.v22A, prefixo: "L1" }]);
    expect(await falhaComo(db, ALUNOS[1], "select reservar_no_horario($1, $2)", [[ids.v22A, ids.vA], ids.iff])).toMatch(/uma volta de cada vez/);
  });

  it("juntar linhas num ônibus só: recusa se a volta não couber", async () => {
    // L2 (3 lugares) na linha B; a linha A passa a ter 3 alunos na volta.
    for (const a of ALUNOS.slice(1, 3)) await como(db, a, "select reservar_no_horario($1, $2)", [[ids.v22A, ids.v22B], ids.iff]);
    await como(db, ALUNOS[3], "select reservar_no_horario($1, $2)", [[ids.v22A, ids.v22B], ids.unig]);
    await como(db, SEMTRANSP, "delete from viagem_dia_onibus where viagem_dia_id in ($1, $2)", [ids.vA, ids.vB]);
    await como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado) values ($1, $2, $3, true)", [ids.vB, ids.l2, M2]);
    // Na ida cabe (ninguém reservou a ida), mas na volta seriam 1 + 3 alunos para 3 lugares.
    expect(
      await falhaComo(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado) values ($1, $2, $3, true)", [ids.vA, ids.l2, M2]),
    ).toMatch(/Na volta das 22:00 \(Volta noite\): Não cabe/);
    expect(await onibusDe(ids.vA)).toEqual([]);
    // Com um ônibus maior, junta nas duas: a ida e a volta das duas linhas no L1.
    await como(db, SEMTRANSP, "delete from viagem_dia_onibus where viagem_dia_id = $1", [ids.vB]);
    await como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado) values ($1, $2, $3, true)", [ids.vA, ids.l1, M1]);
    await como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado) values ($1, $2, $3, true)", [ids.vB, ids.l1, M1]);
    expect((await onibusDe(ids.v22A)).map((o) => o.prefixo)).toEqual(["L1"]);
    expect((await onibusDe(ids.v22B)).map((o) => o.prefixo)).toEqual(["L1"]);
  });

  it("permissão para adiantar: uma linha por dia, só nas linhas que podem", async () => {
    expect(await falhaComo(db, SEMTRANSP, "select definir_adiantar_2030($1, true)", [ids.vC])).toMatch(/pode adiantar/);
    expect(await falhaComo(db, M1, "select definir_adiantar_2030($1, true)", [ids.vA])).toMatch(/Secretaria de Transportes/);
    await como(db, SEMTRANSP, "select definir_adiantar_2030($1, true)", [ids.vA]);
    // A permissão fica na volta das 22:00 da linha (marcar a ida vale para a volta dela).
    let marcadas = await db.query<{ id: string }>("select id from viagens_dia where data = '2026-10-26' and adiantar_2030");
    expect(marcadas.rows.map((x) => x.id)).toEqual([ids.v22A]);
    await como(db, SEMTRANSP, "select definir_adiantar_2030($1, true)", [ids.v22B]);
    marcadas = await db.query<{ id: string }>("select id from viagens_dia where data = '2026-10-26' and adiantar_2030");
    expect(marcadas.rows.map((x) => x.id)).toEqual([ids.v22B]);
    const aviso = await db.query("select 1 from notificacoes where usuario_id = $1 and evento = 'permissao_adiantar'", [M1]);
    expect(aviso.rows.length).toBe(2);
  });
});
