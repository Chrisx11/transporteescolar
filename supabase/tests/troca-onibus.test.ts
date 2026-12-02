/**
 * Motorista troca de ônibus pelo app: vale para o trecho e os seguintes do dia
 * com o mesmo ônibus; a lista de alunos vai junto, o QR do ônibus novo vale e
 * os alunos já avisados recebem o ônibus novo.
 * Calendário: 26/10/2026 = segunda.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { como, cpfDe, criarBanco, falhaComo, relogio, uid } from "./apoio";

let db: PGlite;
const SEMTRANSP = uid("aaaaaaaa", 1);
const M1 = uid("eeeeeeee", 1);
const M2 = uid("eeeeeeee", 2);
const ALUNOS = [1, 2, 3].map((n) => uid("bbbbbbbb", n));
const ids: Record<string, string> = {};
let cpf = 850000000;

async function usuario(id: string, perfil: string) {
  await db.query("insert into auth.users (id) values ($1)", [id]);
  await db.query("insert into usuarios (id, cpf, nome, perfil, troca_senha_obrigatoria) values ($1, $2, $3, $4, false)", [id, cpfDe(cpf++), `P ${id.slice(-3)}`, perfil]);
}
const modelo = async (nome: string, sentido: string) =>
  (await db.query<{ id: string }>("select id from viagens_modelo where cidade = 'itaperuna' and nome = $1 and sentido = $2", [nome, sentido])).rows[0].id;
const doDia = async (modeloId: string) =>
  (await db.query<{ id: string }>("select id from viagens_dia where viagem_modelo_id = $1 and data = '2026-10-26'", [modeloId])).rows[0].id;
const trecho = async (viagem: string) =>
  (await db.query<{ id: string; prefixo: string }>("select x.id, o.prefixo from viagem_dia_onibus x join onibus o on o.id = x.onibus_id where x.viagem_dia_id = $1", [viagem])).rows;
const onibus = async (prefixo: string, cap: number) =>
  (await db.query<{ id: string; qr_token: string }>("insert into onibus (prefixo, placa, capacidade) values ($1, $1, $2) returning id, qr_token", [prefixo, cap])).rows[0];
const trocar = (quem: string, vdo: string, onibusId: string, motivo = "Defeito no motor") =>
  como<{ r: { trechos: number; avisados: number; prefixo: string; lotacao: string | null } }>(
    db,
    quem,
    "select trocar_onibus_motorista($1, $2, $3) as r",
    [vdo, onibusId, motivo],
  ).then((x) => x[0].r);

beforeAll(async () => {
  db = await criarBanco();
  await usuario(SEMTRANSP, "semtransp");
  for (const m of [M1, M2]) {
    await usuario(m, "motorista");
    await db.query("insert into motoristas (usuario_id) values ($1)", [m]);
  }
  ids.ida = await modelo("Ida noite", "ida");
  ids.volta = await modelo("Volta noite", "volta");
  const l1 = await onibus("L1", 40);
  const l2 = await onibus("L2", 2);
  const l3 = await onibus("L3", 30);
  const l4 = await onibus("L4", 30);
  Object.assign(ids, { l1: l1.id, l2: l2.id, l3: l3.id, l4: l4.id, tokenL2: l2.qr_token, tokenL3: l3.qr_token });

  // Linha: ida 17:00 e volta 22:00 no mesmo ônibus; segunda, L1 com M1.
  await como(db, SEMTRANSP, "update viagens_modelo set volta_modelo_id = $2 where id = $1", [ids.ida, ids.volta]);
  await como(db, SEMTRANSP, "insert into escala_modelo (viagem_modelo_id, dia_semana, onibus_id, motorista_id) values ($1, 1, $2, $3)", [ids.ida, ids.l1, M1]);
  // Outra viagem das 22:00 com o L4 e o M2 (para testar o conflito de horário).
  const outra = (
    await db.query<{ id: string }>(
      `insert into viagens_modelo (cidade, nome, sentido, hora_saida, duracao_min, prazo_tipo, prazo_hora, dias_semana)
       values ('itaperuna', 'Outra volta', 'volta', '22:00', 60, 'mesmo_dia', '15:00', '{1,2,3,4,5,6}') returning id`,
    )
  ).rows[0].id;
  await como(db, SEMTRANSP, "insert into escala_modelo (viagem_modelo_id, dia_semana, onibus_id, motorista_id) values ($1, 1, $2, $3)", [outra, ids.l4, M2]);

  for (const a of ALUNOS) {
    await usuario(a, "aluno");
    await db.query("insert into alunos (usuario_id, situacao, matricula_validade) values ($1, 'ativo', '2026-12-31')", [a]);
    await db.query("insert into aluno_viagens (aluno_id, viagem_modelo_id) values ($1, $2), ($1, $3)", [a, ids.ida, ids.volta]);
  }
  await relogio(db, "2026-10-25 10:00:00-03");
  await como(db, SEMTRANSP, "select gerar_viagens_dia(2)");
  ids.vIda = await doDia(ids.ida);
  ids.vVolta = await doDia(ids.volta);
  await relogio(db, "2026-10-26 09:00:00-03");
  for (const a of ALUNOS) {
    await como(db, a, "select reservar($1)", [ids.vIda]);
    await como(db, a, "select reservar($1)", [ids.vVolta]);
  }
  await relogio(db, "2026-10-26 15:05:00-03");
  await como(db, SEMTRANSP, "select fechar_prazos()");
  ids.tIda = (await trecho(ids.vIda))[0].id;
  ids.tVolta = (await trecho(ids.vVolta))[0].id;
}, 180_000);

describe("motorista troca de ônibus", () => {
  it("só o motorista da viagem troca, com motivo e ônibus ativo", async () => {
    expect(await falhaComo(db, M2, "select trocar_onibus_motorista($1, $2, 'Pneu')", [ids.tIda, ids.l3])).toMatch(/escala/);
    expect(await falhaComo(db, M1, "select trocar_onibus_motorista($1, $2, '  ')", [ids.tIda, ids.l3])).toMatch(/motivo/);
    expect(await falhaComo(db, M1, "select trocar_onibus_motorista($1, $2, 'Pneu')", [ids.tIda, ids.l1])).toMatch(/já é o ônibus/);
  });

  it("lista dos ônibus para trocar: mostra o que já está em outra viagem no horário", async () => {
    const lista = await como<{ prefixo: string; ocupado: string | null }>(db, M1, "select prefixo, ocupado from onibus_para_troca($1)", [ids.tVolta]);
    expect(lista.map((o) => o.prefixo)).toEqual(["L2", "L3", "L4"]);
    expect(lista.find((o) => o.prefixo === "L4")?.ocupado).toMatch(/Outra volta às 22:00/);
  });

  it("trocar na ida vale também para a volta da linha; os alunos vão junto", async () => {
    await relogio(db, "2026-10-26 16:00:00-03");
    const r = await trocar(M1, ids.tIda, ids.l3, "Pneu furado");
    expect(r.trechos).toBe(2);
    expect(r.avisados).toBe(6); // 3 alunos × ida e volta
    expect((await trecho(ids.vIda))[0]).toEqual({ id: ids.tIda, prefixo: "L3" });
    expect((await trecho(ids.vVolta))[0]).toEqual({ id: ids.tVolta, prefixo: "L3" });
    const n = await db.query<{ n: number }>("select count(*)::int as n from reservas where viagem_dia_onibus_id = $1 and status = 'ativa'", [ids.tVolta]);
    expect(n.rows[0].n).toBe(3);
    const x = await db.query<{ motivo: string; antes: string }>("select troca_motivo as motivo, onibus_trocado_de as antes from viagem_dia_onibus where id = $1", [ids.tIda]);
    expect(x.rows[0]).toEqual({ motivo: "Pneu furado", antes: ids.l1 });
  });

  it("chegou ao destino: troca só a volta; ônibus em outra viagem no horário é recusado", async () => {
    await relogio(db, "2026-10-26 17:00:00-03");
    await como(db, M1, "select iniciar_trecho($1)", [ids.tIda]);
    await relogio(db, "2026-10-26 18:30:00-03");
    await como(db, M1, "select encerrar_trecho($1)", [ids.tIda]);
    expect(await falhaComo(db, M1, "select trocar_onibus_motorista($1, $2, 'Pane')", [ids.tIda, ids.l2])).toMatch(/encerrada/);
    expect(await falhaComo(db, M1, "select trocar_onibus_motorista($1, $2, 'Pane')", [ids.tVolta, ids.l4])).toMatch(/Conflito de horário/);

    // Ônibus menor: troca, mas avisa que não cabe todo mundo.
    const r = await trocar(M1, ids.tVolta, ids.l2, "Ar-condicionado quebrado");
    expect(r.trechos).toBe(1);
    expect(r.avisados).toBe(3);
    expect(r.lotacao).toMatch(/2 lugares.*3 alunos/);
    expect((await trecho(ids.vIda))[0].prefixo).toBe("L3");
    expect((await trecho(ids.vVolta))[0].prefixo).toBe("L2");
  });

  it("na volta, o QR do ônibus novo vale e o do antigo diz qual é o ônibus", async () => {
    await relogio(db, "2026-10-26 21:30:00-03");
    expect(await falhaComo(db, ALUNOS[0], "select embarcar_qr($1, null, null)", [ids.tokenL3])).toMatch(/prefixo L2/);
    const [r] = await como<{ r: { ok: boolean; prefixo: string } }>(db, ALUNOS[0], "select embarcar_qr($1, null, null) as r", [ids.tokenL2]);
    expect(r.r).toMatchObject({ ok: true, prefixo: "L2" });
    const aviso = await db.query<{ titulo: string }>(
      "select titulo from notificacoes where usuario_id = $1 and evento = 'onibus_alterado' order by criado_em desc, titulo limit 1",
      [ALUNOS[1]],
    );
    expect(aviso.rows[0].titulo).toMatch(/Seu ônibus mudou: L/);
  });
});
