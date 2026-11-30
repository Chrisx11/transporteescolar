/**
 * Distribuição automática com o prazo aberto: com ônibus escolhido, cada reserva
 * já entra num ônibus (sem aviso); sem ônibus, fica sem ônibus até escolherem.
 * Calendário: 25/10/2026 = domingo, 26/10 = segunda.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, relogio, uid } from "./apoio";

let db: PGlite;
const SEMTRANSP = uid("aaaaaaaa", 1);
const A = uid("bbbbbbbb", 1);
const B = uid("bbbbbbbb", 2);
const ids: Record<string, string> = {};
let cpf = 810000000;

async function usuario(id: string, perfil: string) {
  await db.query("insert into auth.users (id) values ($1)", [id]);
  await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [id, cpfDe(cpf++), `P ${id.slice(-2)}`, perfil]);
}
const onibusDe = async (aluno: string) =>
  (await db.query<{ viagem_dia_onibus_id: string | null }>("select viagem_dia_onibus_id from reservas where aluno_id = $1 and status = 'ativa'", [aluno])).rows[0]
    ?.viagem_dia_onibus_id;

beforeAll(async () => {
  db = await criarBanco();
  await usuario(SEMTRANSP, "semtransp");
  ids.modelo = (await db.query<{ id: string }>("select id from viagens_modelo where cidade = 'campos' and nome = 'Ida noite'")).rows[0].id;
  for (const a of [A, B]) {
    await usuario(a, "aluno");
    await db.query("insert into alunos (usuario_id, situacao, matricula_validade) values ($1, 'ativo', '2026-12-31')", [a]);
    await db.query("insert into aluno_viagens (aluno_id, viagem_modelo_id) values ($1, $2)", [a, ids.modelo]);
  }
  ids.onibus = (await db.query<{ id: string }>("insert into onibus (prefixo, placa, capacidade) values ('01', '01', 40) returning id")).rows[0].id;
  await relogio(db, "2026-10-26 08:00:00-03");
  await como(db, SEMTRANSP, "select gerar_viagens_dia(2)");
  ids.v = (await db.query<{ id: string }>("select id from viagens_dia where viagem_modelo_id = $1 and data = '2026-10-26'", [ids.modelo])).rows[0].id;
}, 180_000);

describe("distribuição com o prazo aberto", () => {
  it("sem ônibus escolhido, a reserva fica sem ônibus", async () => {
    await como(db, A, "select reservar($1)", [ids.v]);
    expect(await onibusDe(A)).toBeNull();
  });

  it("ao escolher o ônibus e redistribuir, quem já reservou entra nele, sem aviso", async () => {
    ids.t = (await db.query<{ id: string }>("insert into viagem_dia_onibus (viagem_dia_id, onibus_id) values ($1, $2) returning id", [ids.v, ids.onibus])).rows[0].id;
    await como(db, SEMTRANSP, "select alocar_viagem($1)", [ids.v]);
    expect(await onibusDe(A)).toBe(ids.t);
  });

  it("reserva nova já entra no ônibus, sem aviso antes do prazo", async () => {
    await como(db, B, "select reservar($1)", [ids.v]);
    expect(await onibusDe(B)).toBe(ids.t);
    const n = await db.query<{ n: number }>("select count(*)::int as n from notificacoes where evento in ('onibus_atribuido', 'onibus_alterado')");
    expect(n.rows[0].n).toBe(0);
  });

  it("no fechamento do prazo, os alunos são avisados do ônibus", async () => {
    await relogio(db, "2026-10-26 15:05:00-03");
    await como(db, SEMTRANSP, "select fechar_prazos()");
    const n = await db.query<{ n: number }>("select count(*)::int as n from notificacoes where evento = 'onibus_atribuido'");
    expect(n.rows[0].n).toBe(2);
  });
});
