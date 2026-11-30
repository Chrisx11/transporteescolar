/**
 * Ônibus compartilhado: o mesmo ônibus atende duas linhas do mesmo horário,
 * enquanto a soma dos alunos couber nos lugares.
 * Calendário: 25/10/2026 = domingo, 26/10 = segunda.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, falhaComo, relogio, uid } from "./apoio";

let db: PGlite;
const SEMTRANSP = uid("aaaaaaaa", 1);
const M1 = uid("eeeeeeee", 1);
const M2 = uid("eeeeeeee", 2);
const ids: Record<string, string> = {};
const alunos: string[] = [];
let cpf = 820000000;

async function usuario(id: string, perfil: string) {
  await db.query("insert into auth.users (id) values ($1)", [id]);
  await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [id, cpfDe(cpf++), `P ${id.slice(-3)}`, perfil]);
}
const viagem = async (modelo: string) =>
  (await db.query<{ id: string }>("select id from viagens_dia where viagem_modelo_id = $1 and data = '2026-10-26'", [modelo])).rows[0].id;
const colocar = (viagemId: string, onibus: string, motorista: string | null, compartilhado: boolean) =>
  como(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado) values ($1, $2, $3, $4) returning id", [
    viagemId,
    onibus,
    motorista,
    compartilhado,
  ]).then((r) => (r[0] as { id: string }).id);

beforeAll(async () => {
  db = await criarBanco();
  await usuario(SEMTRANSP, "semtransp");
  await usuario(M1, "motorista");
  await usuario(M2, "motorista");
  await db.query("insert into motoristas (usuario_id) values ($1), ($2)", [M1, M2]);
  ids.onibus = (await db.query<{ id: string }>("insert into onibus (prefixo, placa, capacidade) values ('10', '10', 10) returning id")).rows[0].id;
  ids.m1 = (await db.query<{ id: string }>("select id from viagens_modelo where cidade = 'itaperuna' and nome = 'Ida noite'")).rows[0].id;
  ids.m2 = (await db.query<{ id: string }>(
    `insert into viagens_modelo (cidade, nome, sentido, hora_saida, prazo_tipo, prazo_hora, dias_semana)
     values ('itaperuna', 'Ida noite UNIG', 'ida', '17:00', 'mesmo_dia', '15:00', '{1,2,3,4,5,6}') returning id`,
  )).rows[0].id;
  ids.m3 = (await db.query<{ id: string }>(
    `insert into viagens_modelo (cidade, nome, sentido, hora_saida, prazo_tipo, prazo_hora, dias_semana)
     values ('itaperuna', 'Ida noite IPE', 'ida', '17:00', 'mesmo_dia', '15:00', '{1,2,3,4,5,6}') returning id`,
  )).rows[0].id;
  // 4 alunos na linha 1, 5 na linha 2, 3 na linha 3 (ônibus de 10 lugares).
  const plano: [string, number][] = [
    [ids.m1, 4],
    [ids.m2, 5],
    [ids.m3, 3],
  ];
  let n = 1;
  for (const [m, q] of plano) {
    for (let i = 0; i < q; i++) {
      const a = uid("bbbbbbbb", n++);
      alunos.push(a);
      await usuario(a, "aluno");
      await db.query("insert into alunos (usuario_id, situacao, matricula_validade) values ($1, 'ativo', '2026-12-31')", [a]);
      await db.query("insert into aluno_viagens (aluno_id, viagem_modelo_id) values ($1, $2)", [a, m]);
    }
  }
  await relogio(db, "2026-10-26 08:00:00-03");
  await como(db, SEMTRANSP, "select gerar_viagens_dia(2)");
  ids.v1 = await viagem(ids.m1);
  ids.v2 = await viagem(ids.m2);
  ids.v3 = await viagem(ids.m3);
  n = 0;
  for (const [m, q] of plano) {
    const v = m === ids.m1 ? ids.v1 : m === ids.m2 ? ids.v2 : ids.v3;
    for (let i = 0; i < q; i++) await como(db, alunos[n++], "select reservar($1)", [v]);
  }
}, 180_000);

describe("ônibus compartilhado", () => {
  it("sem marcar compartilhar, o mesmo ônibus no mesmo horário dá conflito", async () => {
    ids.t1 = await colocar(ids.v1, ids.onibus, M1, false);
    expect(await falhaComo(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id) values ($1, $2)", [ids.v2, ids.onibus])).toMatch(
      /Conflito de horário.*Compartilhar ônibus/,
    );
  });

  it("marcando compartilhar nas duas, aceita e usa o mesmo motorista", async () => {
    await db.query("update viagem_dia_onibus set compartilhado = true where id = $1", [ids.t1]);
    await como(db, SEMTRANSP, "select alocar_viagem($1)", [ids.v1]);
    ids.t2 = await colocar(ids.v2, ids.onibus, null, true);
    const m = await db.query<{ motorista_id: string }>("select motorista_id from viagem_dia_onibus where id = $1", [ids.t2]);
    expect(m.rows[0].motorista_id).toBe(M1);
    await como(db, SEMTRANSP, "select alocar_viagem($1)", [ids.v2]);
  });

  it("motorista diferente é recusado", async () => {
    expect(await falhaComo(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, motorista_id, compartilhado) values ($1, $2, $3, true)", [
      ids.v3,
      ids.onibus,
      M2,
    ])).toMatch(/mesmo motorista/);
  });

  it("linha que estoura os lugares não é aceita (9 + 3 > 10)", async () => {
    expect(await falhaComo(db, SEMTRANSP, "insert into viagem_dia_onibus (viagem_dia_id, onibus_id, compartilhado) values ($1, $2, true)", [ids.v3, ids.onibus])).toMatch(
      /Não cabe.*9 aluno.*3.*10 lugares/,
    );
  });

  it("o motorista vê os alunos das duas linhas numa lista só", async () => {
    const lista = await como(db, M1, "select aluno_id from lista_embarque($1)", [ids.t1]);
    expect(lista).toHaveLength(9);
  });

  it("iniciar e enviar localização num trecho vale para o outro", async () => {
    await relogio(db, "2026-10-26 16:30:00-03");
    await como(db, SEMTRANSP, "select fechar_prazos()");
    await como(db, M1, "select iniciar_trecho($1)", [ids.t1]);
    await como(db, M1, "select enviar_localizacao($1, -21.42, -41.69, 10)", [ids.t1]);
    const t2 = await db.query<{ iniciada_em: string | null }>("select iniciada_em from viagem_dia_onibus where id = $1", [ids.t2]);
    expect(t2.rows[0].iniciada_em).not.toBeNull();
    const loc = await db.query("select 1 from localizacao_motorista where viagem_dia_onibus_id = $1", [ids.t2]);
    expect(loc.rows).toHaveLength(1);
    const v2 = await db.query<{ status: string }>("select status from viagens_dia where id = $1", [ids.v2]);
    expect(v2.rows[0].status).toBe("em_andamento");
  });

  it("encerrar num trecho encerra o outro e lança as faltas das duas linhas", async () => {
    await como(db, M1, "select encerrar_trecho($1)", [ids.t1]);
    const st = await db.query<{ status: string }>("select status from viagens_dia where id in ($1, $2) order by status", [ids.v1, ids.v2]);
    expect(st.rows.map((x) => x.status)).toEqual(["encerrada", "encerrada"]);
    const f = await db.query<{ n: number }>("select count(*)::int as n from frequencia where viagem_dia_id in ($1, $2) and resultado = 'falta'", [ids.v1, ids.v2]);
    expect(f.rows[0].n).toBe(9);
  });
});
