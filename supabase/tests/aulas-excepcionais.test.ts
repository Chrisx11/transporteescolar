/**
 * Aulas excepcionais: sábado/domingo liberado pela SEMTRANSP para as linhas escolhidas.
 * Calendário: 28/10/2026 = quarta, 31/10 = sábado, 01/11 = domingo, 14/11 = sábado.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, falhaComo, relogio, uid } from "./apoio";

let db: PGlite;
const SEMTRANSP = uid("aaaaaaaa", 1);
const SEMEDUC = uid("aaaaaaaa", 2);
const A = uid("bbbbbbbb", 1); // usa a ida da manhã, seg a sex
const B = uid("bbbbbbbb", 2); // usa a ida da noite (Campos)
const C = uid("bbbbbbbb", 3); // só Itaperuna
const ids: Record<string, string> = {};
const SAB = "2026-10-31";

const modelo = async (cidade: string, nome: string) =>
  (await db.query<{ id: string }>("select id from viagens_modelo where cidade = $1::cidade and nome = $2", [cidade, nome])).rows[0].id;
const viagem = async (m: string, d: string) =>
  (await db.query<{ id: string; status: string }>("select id, status from viagens_dia where viagem_modelo_id = $1 and data = $2", [m, d])).rows[0];
const lista = async (aluno: string, d: string) =>
  (await como<{ nome: string; motivo: string | null }>(db, aluno, "select nome, motivo from minhas_viagens($1)", [d])).map((x) => `${x.nome}:${x.motivo ?? "ok"}`);
const liberar = (datas: string[], viagens: string[], todos = false, quem = SEMTRANSP) =>
  como(db, quem, "select liberar_aulas_excepcionais($1::date[], 'Sábado letivo', $2::uuid[], $3)", [datas, viagens, todos]);

beforeAll(async () => {
  db = await criarBanco();
  let n = 860000000;
  for (const [id, perfil] of [[SEMTRANSP, "semtransp"], [SEMEDUC, "semeduc"], [A, "aluno"], [B, "aluno"], [C, "aluno"]] as const) {
    await db.query("insert into auth.users (id) values ($1)", [id]);
    await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [id, cpfDe(n++), `P ${n}`, perfil]);
  }
  await db.query("update viagens_modelo set dias_semana = '{1,2,3,4,5}'");
  ids.manha = await modelo("campos", "Ida manhã");
  ids.noite = await modelo("campos", "Ida noite");
  ids.volta = await modelo("campos", "Volta 12:00");
  ids.ita = await modelo("itaperuna", "Ida manhã");
  for (const [a, ms] of [[A, [ids.manha, ids.volta]], [B, [ids.noite]], [C, [ids.ita]]] as const) {
    await db.query("insert into alunos (usuario_id, situacao, matricula_validade, dias_semana) values ($1, 'ativo', '2026-12-31', '{1,2,3,4,5}')", [a]);
    for (const m of ms) await db.query("insert into aluno_viagens (aluno_id, viagem_modelo_id) values ($1, $2)", [a, m]);
  }
  await relogio(db, "2026-10-28 08:00:00-03");
  await como(db, SEMTRANSP, "select gerar_viagens_dia(7)");
}, 180_000);

describe("aulas excepcionais", () => {
  it("sem liberação, sábado não tem viagem", async () => {
    expect(await viagem(ids.manha, SAB)).toBeUndefined();
    expect(await lista(A, SAB)).toEqual([]);
  });

  it("valida: só a SEMTRANSP, só fim de semana, no futuro, com viagem e sem feriado", async () => {
    const q = "select liberar_aulas_excepcionais($1::date[], $2, $3::uuid[], false)";
    expect(await falhaComo(db, SEMEDUC, q, [[SAB], "ENEM", [ids.manha]])).toMatch(/permissão/);
    expect(await falhaComo(db, A, q, [[SAB], "ENEM", [ids.manha]])).toMatch(/permissão/);
    expect(await falhaComo(db, SEMTRANSP, q, [["2026-10-30"], "ENEM", [ids.manha]])).toMatch(/não é sábado/);
    expect(await falhaComo(db, SEMTRANSP, q, [["2026-10-24"], "ENEM", [ids.manha]])).toMatch(/já passou/);
    expect(await falhaComo(db, SEMTRANSP, q, [[SAB], "ENEM", []])).toMatch(/uma viagem/);
    expect(await falhaComo(db, SEMTRANSP, q, [[], "ENEM", [ids.manha]])).toMatch(/pelo menos um sábado/);
    expect(await falhaComo(db, SEMTRANSP, q, [[SAB], " ", [ids.manha]])).toMatch(/motivo/);
    await db.query("insert into calendario (data, tipo, descricao) values ('2026-11-15', 'feriado', 'República')");
    expect(await falhaComo(db, SEMTRANSP, q, [["2026-11-15"], "ENEM", [ids.manha]])).toMatch(/feriado/);
  });

  it("liberada: a viagem nasce na hora, só nas linhas e datas escolhidas", async () => {
    await liberar([SAB, "2026-11-14"], [ids.manha, ids.volta]);
    expect((await viagem(ids.manha, SAB)).status).toBe("agendada");
    expect(await viagem(ids.noite, SAB)).toBeUndefined();
    expect(await viagem(ids.manha, "2026-11-01")).toBeUndefined();
    expect(await viagem(ids.manha, "2026-11-14")).toBeUndefined(); // longe: nasce pela rotina
  });

  it("o aluno com a rota reserva no sábado mesmo com dias de segunda a sexta", async () => {
    await relogio(db, "2026-10-30 09:00:00-03");
    expect(await lista(A, SAB)).toEqual(["Ida manhã:ok", "Volta 12:00:ok"]);
    expect(await lista(B, SAB)).toEqual([]);
    const v = await viagem(ids.manha, SAB);
    await como(db, A, "select reservar($1)", [v.id]);
    expect(await falhaComo(db, B, "select reservar($1)", [v.id])).toMatch(/./);
  });

  it("para todos: entram os alunos da mesma cidade, não os da outra", async () => {
    await liberar([SAB], [ids.manha, ids.volta], true);
    expect(await lista(B, SAB)).toEqual(["Ida manhã:ok", "Volta 12:00:ok"]);
    expect(await lista(C, SAB)).toEqual([]);
    await como(db, B, "select reservar($1)", [(await viagem(ids.manha, SAB)).id]);
    const n = await db.query("select 1 from reservas where status = 'ativa'");
    expect(n.rows).toHaveLength(2);
  });

  it("editar a linha não apaga nem cancela o sábado liberado", async () => {
    await db.query("update viagens_modelo set duracao_min = duracao_min + 5 where id in ($1, $2)", [ids.manha, ids.volta]);
    expect((await viagem(ids.manha, SAB)).status).toBe("agendada");
    expect((await viagem(ids.volta, SAB)).status).toBe("agendada");
  });

  it("tirar uma linha ou a data cancela as reservas, sem falta, e avisa; liberar de novo reabre", async () => {
    await liberar([SAB], [ids.volta], true);
    expect((await viagem(ids.manha, SAB)).status).toBe("cancelada");
    expect((await db.query("select 1 from reservas where status = 'ativa'")).rows).toHaveLength(0);
    expect((await db.query("select 1 from notificacoes where evento = 'viagem_cancelada'")).rows).toHaveLength(2);
    await liberar([SAB], [ids.manha, ids.volta]);
    expect((await viagem(ids.manha, SAB)).status).toBe("agendada");
    await como(db, A, "select reservar($1)", [(await viagem(ids.manha, SAB)).id]);
    await como(db, SEMTRANSP, "select retirar_aula_excepcional($1)", [SAB]);
    expect((await viagem(ids.manha, SAB)).status).toBe("cancelada");
    expect(await viagem(ids.volta, SAB)).toBeUndefined();
    expect((await db.query("select 1 from frequencia")).rows).toHaveLength(0);
    expect(await lista(A, SAB)).toEqual([]);
  });

  it("data distante: a rotina cria quando chegar a 7 dias", async () => {
    await relogio(db, "2026-11-07 00:05:00-03");
    await db.query("select gerar_viagens_dia(7)");
    expect((await viagem(ids.manha, "2026-11-14")).status).toBe("agendada");
    expect(await viagem(ids.noite, "2026-11-14")).toBeUndefined();
  });

  it("o aluno pode pedir troca de horário para uma viagem da data liberada", async () => {
    await como(db, B, "select pedir_excecao('2026-11-14', $1, null, 'Prova de manhã')", [ids.manha]);
    expect(await falhaComo(db, A, "select pedir_excecao('2026-11-14', $1, null, 'Prova à noite')", [ids.noite])).toMatch(/não acontece/);
  });
});
