/**
 * Volta para "Esperando análise" os pedidos de passe aprovados pelo Admin (29/12/2026).
 * Não apaga nada: login, senha, documentos, rotas e histórico do aluno continuam.
 *
 *   node --env-file=.env.local scripts/voltar-pedidos-para-analise.mjs             (só simula)
 *   node --env-file=.env.local scripts/voltar-pedidos-para-analise.mjs --gravar
 *   node --env-file=.env.local scripts/voltar-pedidos-para-analise.mjs --desfazer <copia.json>
 */
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const ok = async (p) => {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data ?? [];
};

const i = process.argv.indexOf("--desfazer");
if (i > 0) {
  const copia = JSON.parse(fs.readFileSync(process.argv[i + 1], "utf8"));
  let n = 0;
  for (const c of copia) {
    // Só desfaz o que ninguém analisou depois.
    const r = await ok(s.from("pre_cadastros").update({ status: "aprovado", analisado_por: c.analisado_por, analisado_em: c.analisado_em }).eq("id", c.id).eq("status", "pendente").select("id"));
    if (!r.length) continue;
    await ok(s.from("alunos").update({ situacao: c.situacao }).eq("usuario_id", c.aluno_id).eq("situacao", "pendente"));
    n++;
  }
  console.log(`${n} pedido(s) voltaram a aprovado.`);
  process.exit(0);
}

const admins = (await ok(s.from("usuarios").select("id").eq("perfil", "admin"))).map((u) => u.id);
const pedidos = await ok(s.from("pre_cadastros").select("id, aluno_id, cpf, analisado_por, analisado_em").eq("status", "aprovado").in("analisado_por", admins).not("aluno_id", "is", null));
const alunos = new Map((await ok(s.from("alunos").select("usuario_id, situacao").in("usuario_id", pedidos.map((p) => p.aluno_id)))).map((a) => [a.usuario_id, a.situacao]));
const pendentes = new Set((await ok(s.from("pre_cadastros").select("cpf").eq("status", "pendente"))).map((p) => p.cpf));
const conflito = pedidos.filter((p) => pendentes.has(p.cpf));
const mudar = pedidos.filter((p) => !pendentes.has(p.cpf));
console.log(`${pedidos.length} aprovados pelo Admin; ${mudar.length} voltam para análise; ${conflito.length} já têm outro pedido pendente (ficam como estão).`);
if (!process.argv.includes("--gravar")) {
  console.log("Simulação: nada foi alterado.");
  process.exit(0);
}

const arquivo = `voltar-pedidos-${Date.now()}.local.json`;
fs.writeFileSync(arquivo, JSON.stringify(mudar.map(({ id, aluno_id, analisado_por, analisado_em }) => ({ id, aluno_id, analisado_por, analisado_em, situacao: alunos.get(aluno_id) }))));
console.log("Cópia para desfazer:", arquivo);
for (const p of mudar) {
  await ok(s.from("alunos").update({ situacao: "pendente" }).eq("usuario_id", p.aluno_id).eq("situacao", "ativo"));
  await ok(s.from("pre_cadastros").update({ status: "pendente", analisado_por: null, analisado_em: null }).eq("id", p.id).eq("status", "aprovado"));
}
console.log("Pronto.");
