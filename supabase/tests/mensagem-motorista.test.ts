/**
 * Mensagem do motorista para os alunos da lista do ônibus dele.
 * Calendário: 26/10/2026 = segunda.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, falhaComo, relogio, uid } from "./apoio";

let db: PGlite;
const SEMTRANSP = uid("aaaaaaaa", 1);
const [M1, M2] = [1, 2].map((n) => uid("eeeeeeee", n));
const [A, B, C] = [1, 2, 3].map((n) => uid("bbbbbbbb", n));
const ids: Record<string, string> = {};
let cpf = 870000000;

async function usuario(id: string, perfil: string) {
  await db.query("insert into auth.users (id) values ($1)", [id]);
  await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [id, cpfDe(cpf++), `P ${id.slice(-3)}`, perfil]);
}

beforeAll(async () => {
  db = await criarBanco();
  await usuario(SEMTRANSP, "semtransp");
  for (const m of [M1, M2]) {
    await usuario(m, "motorista");
    await db.query("insert into motoristas (usuario_id) values ($1)", [m]);
  }
  const modelo = async (nome: string) =>
    (await db.query<{ id: string }>("select id from viagens_modelo where cidade = 'itaperuna' and nome = $1 and sentido = 'volta'", [nome])).rows[0].id;
  ids.tarde = await modelo("Volta tarde");
  ids.noite = await modelo("Volta noite");
  ids.l1 = (await db.query<{ id: string }>("insert into onibus (prefixo, placa, capacidade) values ('L1', 'L1', 40) returning id")).rows[0].id;
  ids.l2 = (await db.query<{ id: string }>("insert into onibus (prefixo, placa, capacidade) values ('L2', 'L2', 40) returning id")).rows[0].id;
  await como(db, SEMTRANSP, "insert into escala_modelo (viagem_modelo_id, dia_semana, onibus_id, motorista_id) values ($1, 1, $2, $3), ($4, 1, $5, $6)", [
    ids.tarde,
    ids.l1,
    M1,
    ids.noite,
    ids.l2,
    M2,
  ]);
  ids.ponto = (await db.query<{ id: string }>("insert into pontos (nome, cidade) values ('TESTE PONTO', 'itaperuna') returning id")).rows[0].id;
  await como(db, SEMTRANSP, "insert into viagem_pontos (viagem_modelo_id, ponto_id, tipo, ordem) values ($1, $3, 'embarque', 1), ($2, $3, 'embarque', 1)", [
    ids.tarde,
    ids.noite,
    ids.ponto,
  ]);
  for (const a of [A, B, C]) {
    await usuario(a, "aluno");
    await db.query("insert into alunos (usuario_id, situacao, matricula_validade) values ($1, 'ativo', '2026-12-31')", [a]);
    await db.query("insert into aluno_viagens (aluno_id, viagem_modelo_id) values ($1, $2), ($1, $3)", [a, ids.tarde, ids.noite]);
  }
  await relogio(db, "2026-10-25 10:00:00-03");
  await como(db, SEMTRANSP, "select gerar_viagens_dia(2)");
  const doDia = async (m: string) => (await db.query<{ id: string }>("select id from viagens_dia where viagem_modelo_id = $1 and data = '2026-10-26'", [m])).rows[0].id;
  ids.vTarde = await doDia(ids.tarde);
  ids.vNoite = await doDia(ids.noite);
  ids.vdo1 = (await db.query<{ id: string }>("select id from viagem_dia_onibus where viagem_dia_id = $1", [ids.vTarde])).rows[0].id;
  ids.vdo2 = (await db.query<{ id: string }>("select id from viagem_dia_onibus where viagem_dia_id = $1", [ids.vNoite])).rows[0].id;
  await relogio(db, "2026-10-26 09:00:00-03");
  await como(db, A, "select reservar($1, $2)", [ids.vTarde, ids.ponto]);
  await como(db, B, "select reservar($1, $2)", [ids.vTarde, ids.ponto]);
  await como(db, C, "select reservar($1, $2)", [ids.vNoite, ids.ponto]);
}, 180_000);

describe("mensagem do motorista", () => {
  it("lista os trechos de hoje do motorista com quantos alunos", async () => {
    const t = await como<{ viagem_dia_onibus_id: string; prefixo: string; alunos: number }>(
      db,
      M1,
      "select viagem_dia_onibus_id, prefixo, alunos from trechos_para_mensagem()",
    );
    expect(t).toEqual([{ viagem_dia_onibus_id: ids.vdo1, prefixo: "L1", alunos: 2 }]);
  });

  it("manda só para os alunos da lista do ônibus dele", async () => {
    const [r] = await como<{ n: number }>(db, M1, "select mensagem_motorista($1, $2) as n", [ids.vdo1, "  Vou atrasar   10 minutos  "]);
    expect(r.n).toBe(2);
    const avisos = await db.query<{ usuario_id: string; titulo: string; conteudo: string }>(
      "select usuario_id, titulo, conteudo from notificacoes where evento = 'mensagem_motorista' order by usuario_id",
    );
    expect(avisos.rows.map((a) => a.usuario_id).sort()).toEqual([A, B].sort());
    expect(avisos.rows[0].titulo).toBe("Motorista do ônibus L1 (18:20)");
    expect(avisos.rows[0].conteudo).toBe("Vou atrasar 10 minutos");
  });

  it("não deixa mandar duas vezes seguidas sem querer", async () => {
    expect(await falhaComo(db, M1, "select mensagem_motorista($1, $2)", [ids.vdo1, "De novo"])).toMatch(/poucos segundos/);
  });

  it("outro motorista não manda para a lista que não é dele; texto vazio é recusado", async () => {
    expect(await falhaComo(db, M2, "select mensagem_motorista($1, $2)", [ids.vdo1, "Oi pessoal"])).toMatch(/não está na escala/);
    expect(await falhaComo(db, M2, "select mensagem_motorista($1, $2)", [ids.vdo2, "  "])).toMatch(/Escreva a mensagem/);
    expect(await falhaComo(db, M2, "select mensagem_motorista($1, $2)", [ids.vdo2, "x".repeat(301)])).toMatch(/até 300/);
  });
});

describe("caixa de entrada do aluno", () => {
  it("marca uma como lida (só a dele) e limpa a caixa sem apagar o registro", async () => {
    const [{ id }] = await como<{ id: number }>(db, A, "select id from notificacoes where usuario_id = $1 and evento = 'mensagem_motorista'", [A]);
    await como(db, B, "select marcar_aviso_lido($1)", [id]); // de outro aluno: nada muda
    expect((await db.query<{ lida_em: string | null }>("select lida_em from notificacoes where id = $1", [id])).rows[0].lida_em).toBeNull();
    await como(db, A, "select marcar_aviso_lido($1)", [id]);
    expect((await db.query<{ lida_em: string | null }>("select lida_em from notificacoes where id = $1", [id])).rows[0].lida_em).not.toBeNull();

    const [r] = await como<{ n: number }>(db, A, "select limpar_avisos() as n");
    expect(r.n).toBeGreaterThan(0);
    const visiveis = await como(db, A, "select id from notificacoes where usuario_id = $1 and oculta_em is null", [A]);
    expect(visiveis).toEqual([]);
    const deB = await como(db, B, "select id from notificacoes where usuario_id = $1 and oculta_em is null", [B]);
    expect(deB.length).toBeGreaterThan(0);
  });
});
