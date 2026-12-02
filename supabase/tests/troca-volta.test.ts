/**
 * Troca da volta depois do prazo: o aluno com a volta das 18:20 passa para a das
 * 22:00 até 30 min antes da saída, se houver vaga. Calendário: 26/10/2026 = segunda.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, falhaComo, relogio, uid } from "./apoio";

let db: PGlite;
const SEMTRANSP = uid("aaaaaaaa", 1);
const M1 = uid("eeeeeeee", 1);
const [A, B, C] = [1, 2, 3].map((n) => uid("bbbbbbbb", n));
const ids: Record<string, string> = {};
let cpf = 860000000;

async function usuario(id: string, perfil: string) {
  await db.query("insert into auth.users (id) values ($1)", [id]);
  await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [id, cpfDe(cpf++), `P ${id.slice(-3)}`, perfil]);
}
const modelo = async (nome: string) =>
  (await db.query<{ id: string }>("select id from viagens_modelo where cidade = 'itaperuna' and nome = $1 and sentido = 'volta'", [nome])).rows[0].id;
const doDia = async (modeloId: string) =>
  (await db.query<{ id: string }>("select id from viagens_dia where viagem_modelo_id = $1 and data = '2026-10-26'", [modeloId])).rows[0].id;
const reservaAtiva = async (aluno: string) =>
  (
    await db.query<{ viagem_dia_id: string; prefixo: string | null; ponto_id: string | null }>(
      `select r.viagem_dia_id, o.prefixo, r.ponto_id from reservas r
         left join viagem_dia_onibus x on x.id = r.viagem_dia_onibus_id left join onibus o on o.id = x.onibus_id
        where r.aluno_id = $1 and r.status = 'ativa'`,
      [aluno],
    )
  ).rows;

beforeAll(async () => {
  db = await criarBanco();
  await usuario(SEMTRANSP, "semtransp");
  await usuario(M1, "motorista");
  await db.query("insert into motoristas (usuario_id) values ($1)", [M1]);
  ids.tarde = await modelo("Volta tarde");
  ids.noite = await modelo("Volta noite");
  const onibus = async (p: string, cap: number) =>
    (await db.query<{ id: string }>("insert into onibus (prefixo, placa, capacidade) values ($1, $1, $2) returning id", [p, cap])).rows[0].id;
  ids.l1 = await onibus("L1", 40);
  ids.l2 = await onibus("L2", 2);
  await como(db, SEMTRANSP, "insert into escala_modelo (viagem_modelo_id, dia_semana, onibus_id, motorista_id) values ($1, 1, $2, $3), ($4, 1, $5, null)", [
    ids.tarde,
    ids.l1,
    M1,
    ids.noite,
    ids.l2,
  ]);
  ids.ponto = (await db.query<{ id: string }>("insert into pontos (nome, cidade) values ('TESTE FACULDADE', 'itaperuna') returning id")).rows[0].id;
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
  ids.vTarde = await doDia(ids.tarde);
  ids.vNoite = await doDia(ids.noite);
  await relogio(db, "2026-10-26 09:00:00-03");
  await como(db, A, "select reservar($1, $2)", [ids.vTarde, ids.ponto]);
  await como(db, B, "select reservar($1, $2)", [ids.vTarde, ids.ponto]);
  await como(db, C, "select reservar($1, $2)", [ids.vNoite, ids.ponto]);
}, 180_000);

describe("troca da volta depois do prazo", () => {
  it("com o prazo aberto, não troca por aqui (cancela e reserva normalmente)", async () => {
    expect(await falhaComo(db, A, "select trocar_volta_tardia($1, $2)", [[ids.vNoite], ids.ponto])).toMatch(/Não dá mais para trocar/);
  });

  it("depois do prazo: mostra a volta das 22:00 com as vagas", async () => {
    await relogio(db, "2026-10-26 15:05:00-03");
    await como(db, SEMTRANSP, "select fechar_prazos()");
    const op = await como<{ viagem_dia_id: string; vagas: number }>(db, A, "select viagem_dia_id, vagas from voltas_para_troca() where ponto_id = $1", [ids.ponto]);
    expect(op).toEqual([{ viagem_dia_id: ids.vNoite, vagas: 1 }]);
    // Quem já está na última volta não tem para onde trocar.
    expect(await como(db, C, "select * from voltas_para_troca()")).toEqual([]);
  });

  it("troca para as 22:00: cancela a das 18:20, entra no ônibus e é avisado", async () => {
    const [r] = await como<{ r: { prefixo: string } }>(db, A, "select trocar_volta_tardia($1, $2) as r", [[ids.vNoite], ids.ponto]);
    expect(r.r.prefixo).toBe("L2");
    expect(await reservaAtiva(A)).toEqual([{ viagem_dia_id: ids.vNoite, prefixo: "L2", ponto_id: ids.ponto }]);
    const aviso = await db.query<{ titulo: string }>("select titulo from notificacoes where usuario_id = $1 and evento = 'onibus_atribuido' order by id desc limit 1", [A]);
    expect(aviso.rows[0].titulo).toBe("Seu ônibus: L2");
  });

  it("sem vaga, recusa e o aluno continua na volta dele", async () => {
    expect(await falhaComo(db, B, "select trocar_volta_tardia($1, $2)", [[ids.vNoite], ids.ponto])).toMatch(/Não há vaga.*18:20/);
    expect((await reservaAtiva(B))[0].viagem_dia_id).toBe(ids.vTarde);
  });

  it("depois de 30 min antes da saída, não troca mais", async () => {
    await db.query("update viagem_dia_onibus set onibus_id = $1 where viagem_dia_id = $2", [ids.l1, ids.vNoite]); // agora tem vaga
    await relogio(db, "2026-10-26 17:51:00-03");
    expect(await falhaComo(db, B, "select trocar_volta_tardia($1, $2)", [[ids.vNoite], ids.ponto])).toMatch(/Não dá mais para trocar/);
    expect(await como(db, B, "select * from voltas_para_troca()")).toEqual([]);
  });
});
