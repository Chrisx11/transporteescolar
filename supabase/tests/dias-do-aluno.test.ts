/**
 * Dias com transporte do aluno: fora dos dias dele, não reserva (salvo exceção de data aprovada).
 * Calendário: 26/10/2026 = segunda, 27/10 = terça.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, falhaComo, relogio, uid } from "./apoio";

let db: PGlite;
const SEMTRANSP = uid("aaaaaaaa", 1);
const ALUNO = uid("bbbbbbbb", 1);
const ids: Record<string, string> = {};

beforeAll(async () => {
  db = await criarBanco();
  let n = 850000000;
  for (const [id, perfil] of [[SEMTRANSP, "semtransp"], [ALUNO, "aluno"]] as const) {
    await db.query("insert into auth.users (id) values ($1)", [id]);
    await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [id, cpfDe(n++), `P ${n}`, perfil]);
  }
  // Segunda e quarta.
  await db.query("insert into alunos (usuario_id, situacao, matricula_validade, dias_semana) values ($1, 'ativo', '2026-12-31', '{1,3}')", [ALUNO]);
  ids.ida = (await db.query<{ id: string }>("select id from viagens_modelo where cidade = 'campos' and nome = 'Ida noite'")).rows[0].id;
  await db.query("insert into aluno_viagens (aluno_id, viagem_modelo_id) values ($1, $2)", [ALUNO, ids.ida]);
  await relogio(db, "2026-10-26 08:00:00-03");
  await como(db, SEMTRANSP, "select gerar_viagens_dia(2)");
  const dia = async (d: string) => (await db.query<{ id: string }>("select id from viagens_dia where viagem_modelo_id = $1 and data = $2", [ids.ida, d])).rows[0].id;
  ids.seg = await dia("2026-10-26");
  ids.ter = await dia("2026-10-27");
}, 180_000);

describe("dias com transporte do aluno", () => {
  it("lê os dias escritos nas planilhas", async () => {
    const r = await db.query<{ a: number[]; b: number[]; c: number[] | null }>(
      "select dias_do_texto('Seg, Ter, Qua, Qui, Sex') a, dias_do_texto('Ter, Qui, sábado') b, dias_do_texto('') c",
    );
    expect(r.rows[0]).toEqual({ a: [1, 2, 3, 4, 5], b: [2, 4, 6], c: null });
  });

  it("no dia dele, reserva; fora, não", async () => {
    await como(db, ALUNO, "select reservar($1)", [ids.seg]);
    expect(await falhaComo(db, ALUNO, "select reservar($1)", [ids.ter])).toMatch(/não tem transporte neste dia da semana/);
    const m = await como<{ motivo: string }>(db, ALUNO, "select motivo from minhas_viagens('2026-10-27') where sentido = 'ida'");
    expect(m[0].motivo).toBe("fora_dos_dias");
  });

  it("com exceção de data aprovada, reserva fora dos dias dele", async () => {
    await db.query("insert into excecoes (aluno_id, data, viagem_ida_modelo_id, motivo, status) values ($1, '2026-10-27', $2, 'prova', 'aprovada')", [ALUNO, ids.ida]);
    await como(db, ALUNO, "select reservar($1)", [ids.ter]);
  });

  it("sem dias marcados, vale todos os dias da viagem", async () => {
    await db.query("update alunos set dias_semana = null where usuario_id = $1", [ALUNO]);
    const m = await como<{ motivo: string | null }>(db, ALUNO, "select motivo from minhas_viagens('2026-10-27') where sentido = 'ida'");
    expect(m[0].motivo).not.toBe("fora_dos_dias");
  });
});
