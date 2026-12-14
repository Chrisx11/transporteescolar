/** Renovação da matrícula pelo app: envio pelo aluno e análise da SEMEDUC. */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, falhaComo, relogio, uid } from "./apoio";

let db: PGlite;
const SEMEDUC = uid("aaaaaaaa", 2);
const SEMTRANSP = uid("aaaaaaaa", 1);
const A = uid("bbbbbbbb", 1);
const B = uid("bbbbbbbb", 2);
let cpf = 610000000;

async function usuario(id: string, perfil: string) {
  await db.query("insert into auth.users (id) values ($1)", [id]);
  await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [id, cpfDe(cpf++), `Pessoa ${id.slice(-2)}`, perfil]);
}
const avisos = async (id: string, evento: string) =>
  (await db.query<{ titulo: string }>("select titulo from notificacoes where usuario_id = $1 and evento = $2 order by id", [id, evento])).rows.map((r) => r.titulo);
const pendente = async (id: string) =>
  (await db.query<{ id: string }>("select id from renovacoes_matricula where aluno_id = $1 and status = 'pendente'", [id])).rows[0]?.id;

beforeAll(async () => {
  db = await criarBanco();
  await usuario(SEMEDUC, "semeduc");
  await usuario(SEMTRANSP, "semtransp");
  for (const id of [A, B]) {
    await usuario(id, "aluno");
    await db.query("insert into alunos (usuario_id, situacao, matricula_validade, comprovante_path) values ($1, 'ativo', '2026-12-31', $2)", [id, `${id}/comprovante-1.pdf`]);
  }
  await relogio(db, "2026-11-20 10:00:00-03");
});

describe("renovação da matrícula", () => {
  it("antes dos 30 dias não abre", async () => {
    expect(await falhaComo(db, A, "select enviar_renovacao($1)", [`${A}/renovacao-1.pdf`])).toMatch(/abre em 01\/12\/2026/);
    await relogio(db, "2026-12-14 10:00:00-03");
  });

  it("exige comprovante da pasta do próprio aluno e só aceita um pedido por vez", async () => {
    expect(await falhaComo(db, A, "select enviar_renovacao($1)", [`${B}/renovacao-1.pdf`])).toMatch(/comprovante/);
    expect(await falhaComo(db, A, "select enviar_renovacao(null)")).toMatch(/comprovante/);
    expect(await falhaComo(db, SEMEDUC, "select enviar_renovacao($1)", [`${SEMEDUC}/renovacao-1.pdf`])).toMatch(/aluno/);
    await como(db, A, "select enviar_renovacao($1, 'Mudei para a noite')", [`${A}/renovacao-1.pdf`]);
    expect(await falhaComo(db, A, "select enviar_renovacao($1)", [`${A}/renovacao-2.pdf`])).toMatch(/já enviou/);
  });

  it("o aluno vê só o próprio pedido; a SEMEDUC vê", async () => {
    expect(await como(db, B, "select id from renovacoes_matricula")).toHaveLength(0);
    expect(await como(db, A, "select id from renovacoes_matricula")).toHaveLength(1);
    expect(await como(db, SEMEDUC, "select id from renovacoes_matricula")).toHaveLength(1);
  });

  it("o aluno não muda a própria validade nem aprova", async () => {
    expect(await falhaComo(db, A, "select analisar_renovacao($1, true, '2027-07-31')", [await pendente(A)])).toMatch(/Educação/);
    expect(await falhaComo(db, SEMTRANSP, "select analisar_renovacao($1, true, '2027-07-31')", [await pendente(A)])).toMatch(/Educação/);
  });

  it("aviso de 15 dias não vai para quem já enviou", async () => {
    await relogio(db, "2026-12-16 08:00:00-03");
    await db.query("select avisar_matriculas()");
    expect(await avisos(A, "matricula_vencendo")).toEqual([]);
    expect(await avisos(B, "matricula_vencendo")).toEqual(["Sua matrícula vence em 15 dias"]);
  });

  it("recusar exige motivo, avisa o aluno e deixa enviar outro", async () => {
    const id = await pendente(A);
    expect(await falhaComo(db, SEMEDUC, "select analisar_renovacao($1, false)", [id])).toMatch(/motivo/);
    const r = await como<{ analisar_renovacao: string }>(db, SEMEDUC, "select analisar_renovacao($1, false, null, 'Foto ilegível')", [id]);
    expect(r[0].analisar_renovacao).toBe(`${A}/renovacao-1.pdf`);
    expect(await avisos(A, "renovacao_recusada")).toHaveLength(1);
    await como(db, A, "select enviar_renovacao($1)", [`${A}/renovacao-2.pdf`]);
  });

  it("aprovar confere a data, muda a validade e o comprovante e devolve o arquivo antigo", async () => {
    const id = await pendente(A);
    expect(await falhaComo(db, SEMEDUC, "select analisar_renovacao($1, true)", [id])).toMatch(/até quando/);
    expect(await falhaComo(db, SEMEDUC, "select analisar_renovacao($1, true, '2026-12-01')", [id])).toMatch(/Confira/);
    expect(await falhaComo(db, SEMEDUC, "select analisar_renovacao($1, true, '2026-12-31')", [id])).toMatch(/depois da atual/);
    const r = await como<{ analisar_renovacao: string }>(db, SEMEDUC, "select analisar_renovacao($1, true, '2027-07-31')", [id]);
    expect(r[0].analisar_renovacao).toBe(`${A}/comprovante-1.pdf`);
    const a = (await db.query<{ v: string; c: string }>("select matricula_validade::text v, comprovante_path c from alunos where usuario_id = $1", [A])).rows[0];
    expect(a).toEqual({ v: "2027-07-31", c: `${A}/renovacao-2.pdf` });
    expect(await avisos(A, "renovacao_aprovada")).toEqual(["Matrícula renovada"]);
    expect(await falhaComo(db, SEMEDUC, "select analisar_renovacao($1, true, '2027-08-31')", [id])).toMatch(/já foi analisada/);
  });

  it("vencida também pode renovar", async () => {
    await relogio(db, "2027-01-01 08:00:00-03");
    await db.query("select avisar_matriculas()");
    expect(await avisos(B, "matricula_vencida")).toHaveLength(1);
    await como(db, B, "select enviar_renovacao($1)", [`${B}/renovacao-1.pdf`]);
    expect(await pendente(B)).toBeTruthy();
  });
});
