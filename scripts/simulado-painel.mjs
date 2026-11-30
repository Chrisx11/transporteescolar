// Simulado do Painel do dia: ~120 alunos FICTÍCIOS com rotas liberadas e reservas
// para hoje e amanhã, em Campos e Itaperuna, usando as viagens e os pontos reais.
// Nada é enviado a ninguém (e-mails internos, sem celular inscrito).
//
// Marcação para sair depois: nome termina com "(TESTE)" e CPF começa com 97.
//
// Criar:   node --env-file=.env.local scripts/simulado-painel.mjs
// Remover: node --env-file=.env.local scripts/simulado-painel.mjs --remover
import { createClient } from "@supabase/supabase-js";
import { randomInt } from "node:crypto";

const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const ok = (r, o) => {
  if (r.error) throw new Error(`${o}: ${r.error.message}`);
  return r.data;
};
const PREFIXO = "97";
const MARCA = "(TESTE)";

function cpfDe(base) {
  const d = String(base).padStart(9, "0").split("").map(Number);
  for (const n of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += d[i] * (n + 1 - i);
    const r = (soma * 10) % 11;
    d.push(r === 10 ? 0 : r);
  }
  return d.join("");
}
const sorteia = (lista) => (lista.length ? lista[randomInt(lista.length)] : undefined);

async function remover() {
  const alvo = ok(await s.from("usuarios").select("id").like("cpf", `${PREFIXO}%`).like("nome", `%${MARCA}`).eq("perfil", "aluno"), "listar");
  let n = 0;
  for (const u of alvo) {
    await s.auth.admin.deleteUser(u.id);
    await s.from("usuarios").delete().eq("id", u.id);
    n++;
  }
  console.log(`Simulado removido: ${n} aluno(s) fictício(s) (com reservas, avisos e frequência).`);
}

if (process.argv.includes("--remover")) {
  await remover();
  process.exit(0);
}

const PRIMEIROS = ["ANA", "BRUNO", "CARLA", "DANIEL", "EDUARDA", "FELIPE", "GABRIELA", "HUGO", "ISABELA", "JOÃO", "KAREN", "LUCAS", "MARIANA", "NATAN", "OLÍVIA", "PEDRO", "RAFAELA", "SAMUEL", "TAINÁ", "VITOR", "YASMIN", "LARISSA", "MATHEUS", "JÚLIA", "GUSTAVO", "BEATRIZ", "THIAGO", "LETÍCIA", "RODRIGO", "CAMILA"];
const SOBRENOMES = ["SILVA", "SOUZA", "OLIVEIRA", "PEREIRA", "COSTA", "RODRIGUES", "ALMEIDA", "NASCIMENTO", "LIMA", "ARAÚJO", "FERREIRA", "CARVALHO", "GOMES", "MARTINS", "ROCHA", "RIBEIRO", "BARBOSA", "MOREIRA", "CARDOSO", "TEIXEIRA"];

const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const amanha = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(Date.now() + 86_400_000));

const modelos = ok(await s.from("viagens_modelo").select("id, nome, cidade, sentido, hora_saida").eq("ativa", true).eq("condicional", false), "modelos");
const m = (cidade, nome) => {
  const x = modelos.find((v) => v.cidade === cidade && v.nome === nome);
  if (!x) throw new Error(`Viagem modelo não encontrada: ${cidade} / ${nome}`);
  return x.id;
};
const pontos = ok(await s.from("pontos").select("id, cidade, linha, embarque, desembarque").eq("ativo", true), "pontos");
const pontosDe = (cidade, linha, uso) => pontos.filter((p) => p.cidade === cidade && (!p.linha || p.linha === linha) && p[uso] !== false).map((p) => p.id);

// Perfis de aluno: [cidade, ida, volta, quantos]. Algumas idas passam da capacidade de propósito (alerta de excesso).
const GRUPOS = [
  ["itaperuna", "ONIBUS IFF", "VOLTA NOITE 22:00", 34],
  ["itaperuna", "ONIBUS UNIG", "VOLTA NOITE 22:00", 12],
  ["itaperuna", "ONIBUS REDENTOR E IPE", "VOLTA 18:30", 8],
  ["itaperuna", "ONIBUS FUNDAÇÃO E SENAI", "VOLTA NOITE 22:00", 6],
  ["campos", "CAMPOS NOITE CENTRO", "CAMPOS VOLTA NOITE", 22],
  ["campos", "CAMPOS NOITE 28 DE MARÇO", "CAMPOS VOLTA NOITE", 14],
  ["campos", "CAMPOS MANHÃ", "CAMPOS VOLTA 12H", 14],
  ["campos", "CAMPOS ALTERNATIVO", "CAMPOS VOLTA TARDE", 10],
];

// Viagens do dia de hoje e amanhã que ainda não saíram e não foram canceladas.
const agora = new Date().toISOString();
const doDia = ok(
  await s.from("viagens_dia").select("id, viagem_modelo_id, data, saida_em, status").in("data", [hoje, amanha]).neq("status", "cancelada").gt("saida_em", agora),
  "viagens do dia",
);
const viagemDe = (modelo, data) => doDia.find((v) => v.viagem_modelo_id === modelo && v.data === data)?.id;

let base = 700000000 + randomInt(100000);
const criados = [];
for (const [cidade, ida, volta, qtd] of GRUPOS) {
  const idaId = m(cidade, ida);
  const voltaId = m(cidade, volta);
  for (let i = 0; i < qtd; i++) {
    let cpf;
    do cpf = PREFIXO + cpfDe(base++).slice(2);
    while (!/^\d{11}$/.test(cpf));
    criados.push({ cpf, cidade, idaId, voltaId, nome: `${sorteia(PRIMEIROS)} ${sorteia(SOBRENOMES)} ${sorteia(SOBRENOMES)} ${MARCA}` });
  }
}

// CPF com prefixo 97 precisa continuar válido: recalcula os dígitos a partir dos 9 primeiros.
for (const c of criados) c.cpf = cpfDe(Number(c.cpf.slice(0, 9)));

let feitos = 0;
const reservas = [];
for (let i = 0; i < criados.length; i += 10) {
  await Promise.all(
    criados.slice(i, i + 10).map(async (c) => {
      const { data, error } = await s.auth.admin.createUser({
        email: `${c.cpf}@login.italva.invalid`,
        password: `Sim-${randomInt(100000, 999999)}-x`,
        email_confirm: true,
        app_metadata: { perfil: "aluno" },
      });
      if (error) throw new Error("auth: " + error.message);
      c.id = data.user.id;
      ok(await s.from("usuarios").insert({ id: c.id, cpf: c.cpf, nome: c.nome, perfil: "aluno", troca_senha_obrigatoria: true }), "usuarios");
      ok(await s.from("alunos").insert({ usuario_id: c.id, situacao: "ativo", matricula_validade: "2026-12-31" }), "alunos");
      ok(await s.from("aluno_viagens").insert([{ aluno_id: c.id, viagem_modelo_id: c.idaId }, { aluno_id: c.id, viagem_modelo_id: c.voltaId }]), "rotas");
      const linha = c.cidade;
      for (const data of [hoje, amanha]) {
        const vIda = viagemDe(c.idaId, data);
        const vVolta = viagemDe(c.voltaId, data);
        // ~85% reservam a ida e ~80% a volta (nem todos vão todo dia).
        if (vIda && randomInt(100) < 85) {
          reservas.push({
            aluno_id: c.id,
            viagem_dia_id: vIda,
            ponto_id: sorteia(pontosDe("italva", linha, "embarque")) ?? null,
            ponto_desembarque_id: sorteia(pontosDe(cidade(linha), linha, "desembarque")) ?? null,
          });
        }
        if (vVolta && randomInt(100) < 80) {
          reservas.push({
            aluno_id: c.id,
            viagem_dia_id: vVolta,
            ponto_id: sorteia(pontosDe(cidade(linha), linha, "embarque")) ?? null,
            ponto_desembarque_id: sorteia(pontosDe("italva", linha, "desembarque")) ?? null,
          });
        }
      }
      feitos++;
    }),
  );
}
function cidade(linha) {
  return linha;
}

for (let i = 0; i < reservas.length; i += 200) ok(await s.from("reservas").insert(reservas.slice(i, i + 200)), "reservas");

// Viagens com prazo já fechado e ônibus escolhido: distribui os alunos nos ônibus.
const fechadas = doDia.filter((v) => v.status === "prazo_fechado").map((v) => v.id);
for (const id of fechadas) await s.rpc("alocar_viagem", { p_viagem: id });

console.log(`Simulado criado: ${feitos} aluno(s) fictício(s), ${reservas.length} reserva(s) para ${hoje} e ${amanha}.`);
console.log("Para remover: node --env-file=.env.local scripts/simulado-painel.mjs --remover");
