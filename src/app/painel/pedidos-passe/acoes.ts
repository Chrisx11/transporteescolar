"use server";

import { revalidatePath } from "next/cache";
import sharp from "sharp";
import { sessaoComPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { campo, campoObrigatorio, ErroValidacao, executar, type Estado } from "@/lib/acoes";
import { atualizarUsuario, criarUsuario } from "@/lib/usuarios";
import { diasDoTexto } from "@/lib/dias";
import { DIAS_VALIDADE_LINK, linkCompletar, novoCodigo, urlDoSite } from "@/lib/codigo-link";
import { emailCadastroAprovado, emailCadastroRecusado, emailCompletarPedido, emailConfigurado, enviarEmails, loteDeEnvio, type Email } from "@/lib/email";

/** Avisa o aluno por e-mail (quem pediu ainda não tem o app). Falha no envio não desfaz a análise. */
async function avisarPorEmail(email: Email | null): Promise<string> {
  if (!email || !emailConfigurado()) return "";
  const [r] = await enviarEmails([email]).catch(() => [{ ok: false as const, erro: "" }]);
  return r?.ok ? ` O aluno foi avisado por e-mail (${email.para}).` : " Não foi possível enviar o e-mail de aviso; avise pelo WhatsApp.";
}

/**
 * Copia um arquivo do pedido para a pasta do aluno (bucket de destino pode ser outro).
 * A foto é reduzida (até 800 px, JPEG): no pedido ela pode ter até 10 MB, mas a pasta
 * de fotos aceita até 5 MB e ela só aparece pequena (lista do motorista, ficha do aluno).
 */
async function copiar(origem: string, bucket: "documentos" | "fotos", destino: string, qual: string) {
  const admin = criarClienteAdmin();
  const { data, error } = await admin.storage.from("documentos").download(origem);
  if (error || !data) throw new ErroValidacao(`Não foi possível ler ${qual} do pedido. Tente de novo.`);
  let arquivo: Blob | Buffer = data;
  let tipo = data.type;
  if (bucket === "fotos") {
    try {
      arquivo = await sharp(Buffer.from(await data.arrayBuffer()))
        .rotate()
        .resize({ width: 800, height: 800, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      tipo = "image/jpeg";
    } catch {
      throw new ErroValidacao("A foto do pedido não abriu (arquivo com defeito ou formato estranho). Peça outra foto ao aluno.");
    }
  }
  const { error: e2 } = await admin.storage.from(bucket).upload(destino, arquivo, { contentType: tipo, upsert: true });
  if (e2) throw new ErroValidacao(`Não foi possível copiar ${qual} (${e2.message}). Tente de novo.`);
}

/** Aprova: cria o login do aluno (ativo), copia comprovante e foto, cria o vínculo e devolve a senha provisória. */
export async function aprovarPreCadastro(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    const sessao = await sessaoComPerfil("semeduc");
    const id = campoObrigatorio(fd, "id", "id");
    const validade = campoObrigatorio(fd, "matricula_validade", "Matrícula válida até");
    const supabase = await criarClienteServidor();
    const { data: p, error } = await supabase.from("pre_cadastros").select("*").eq("id", id).single();
    if (error) throw error;
    if (p.status !== "pendente") throw new ErroValidacao("Este cadastro já foi analisado.");

    // A Educação pode corrigir o e-mail antes de aprovar (ex.: e-mail já usado por outro login).
    const email = (campo(fd, "email") ?? p.email ?? "").trim().toLowerCase() || null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErroValidacao("E-mail inválido.");
    if (email) {
      const { data: emUso } = await criarClienteAdmin().from("usuarios").select("id").eq("email", email).maybeSingle();
      if (emUso && emUso.id !== p.aluno_id) {
        throw new ErroValidacao("Este e-mail já é usado por outro login. Troque o e-mail do aluno no campo acima e aprove de novo.");
      }
    }
    if (email !== p.email) await supabase.from("pre_cadastros").update({ email }).eq("id", id);

    // Pedido que voltou para análise: o aluno já tem login e cadastro. Só reativa, sem mexer em
    // senha, documentos, curso ou rotas (podem ter sido ajustados depois da primeira aprovação).
    if (p.aluno_id) return reaprovar(p.id, p.aluno_id, email, validade, sessao.id);

    const novo = await criarUsuario({ nome: p.nome, cpf: p.cpf, email, telefone: p.telefone, perfil: "aluno", senhaInicial: "cpf" });
    const ext = (path: string) => path.split(".").pop();
    const comprovante = `${novo.id}/comprovante-${Date.now()}.${ext(p.comprovante_path)}`;
    const foto = p.foto_path ? `${novo.id}/foto-${Date.now()}.jpg` : null;
    const residencia = p.residencia_path ? `${novo.id}/residencia-${Date.now()}.${ext(p.residencia_path)}` : null;
    try {
      await copiar(p.comprovante_path, "documentos", comprovante, "o comprovante da instituição");
      if (residencia) await copiar(p.residencia_path, "documentos", residencia, "o comprovante de residência");
      if (foto) await copiar(p.foto_path, "fotos", foto, "a foto");
      const { error: e1 } = await supabase.from("alunos").insert({
        usuario_id: novo.id,
        situacao: "ativo",
        matricula_validade: validade,
        data_nascimento: p.data_nascimento,
        endereco: p.endereco,
        bairro: p.bairro,
        comprovante_path: comprovante,
        residencia_path: residencia,
        foto_path: foto,
        // Dias com transporte escritos no pedido (planilha ou cadastro); sem dias = todos.
        dias_semana: diasDoTexto(p.dias),
      });
      if (e1) throw e1;
    } catch (e) {
      await criarClienteAdmin().auth.admin.deleteUser(novo.id);
      throw e;
    }

    // Horários escolhidos no cadastro: já ficam liberados (a Educação ajusta depois, se precisar).
    const rotas = [p.ida_modelo_id, p.volta_modelo_id].filter(Boolean);
    if (rotas.length) await supabase.from("aluno_viagens").insert(rotas.map((viagem_modelo_id) => ({ aluno_id: novo.id, viagem_modelo_id })));

    if (p.instituicao_id) {
      await supabase
        .from("aluno_vinculos")
        .insert({ aluno_id: novo.id, instituicao_id: p.instituicao_id, curso: p.curso, periodo: p.periodo, turno: p.turno });
    }
    const { error: e3 } = await supabase
      .from("pre_cadastros")
      .update({ status: "aprovado", aluno_id: novo.id, analisado_por: sessao.id, analisado_em: new Date().toISOString() })
      .eq("id", id);
    if (e3) throw e3;

    revalidatePath("/painel/pedidos-passe");
    revalidatePath("/painel/alunos");
    const aviso = await avisarPorEmail(email ? emailCadastroAprovado(p.nome, email, await urlDoSite()) : null);
    return {
      ok: `Pedido aprovado. O aluno entra pela página /aluno com o CPF e, no primeiro acesso, a senha também é o CPF (só os números); ele cria uma senha nova ao entrar.${aviso || ` Avise pelo WhatsApp ${p.telefone}.`} Marque as rotas dele na tela do aluno.`,
      dados: { aluno_id: novo.id },
    };
  });
}

async function reaprovar(pedido: string, alunoId: string, email: string | null, validade: string, analista: string): Promise<Estado> {
  const supabase = await criarClienteServidor();
  const { data: u, error } = await supabase.from("usuarios").select("nome, email, telefone, troca_senha_obrigatoria").eq("id", alunoId).single();
  if (error) throw error;
  if (email && email !== u.email) await atualizarUsuario(alunoId, { nome: u.nome, email, telefone: u.telefone });
  const { data: mudou, error: e1 } = await supabase
    .from("alunos")
    .update({ situacao: "ativo", motivo_devolucao: null, matricula_validade: validade })
    .eq("usuario_id", alunoId)
    .select("usuario_id");
  if (e1) throw e1;
  if (!mudou?.length) throw new ErroValidacao("O cadastro deste aluno não foi encontrado.");
  const { error: e2 } = await supabase
    .from("pre_cadastros")
    .update({ status: "aprovado", analisado_por: analista, analisado_em: new Date().toISOString() })
    .eq("id", pedido);
  if (e2) throw e2;
  revalidatePath("/painel/pedidos-passe");
  revalidatePath("/painel/alunos", "layout");

  // Quem já entrou usa a senha dele: aviso no app. Quem nunca entrou recebe o e-mail do primeiro acesso.
  let aviso = " O aluno foi avisado no app.";
  if (u.troca_senha_obrigatoria) aviso = await avisarPorEmail(email ? emailCadastroAprovado(u.nome, email, await urlDoSite()) : null);
  else await avisarNoApp(alunoId, "cadastro_aprovado", "Cadastro aprovado", "A Secretaria de Educação aprovou o seu cadastro. Você já pode reservar as viagens.");
  return { ok: `Pedido aprovado. O aluno já tinha acesso e continua com a mesma senha e as mesmas rotas.${aviso}`, dados: { aluno_id: alunoId } };
}

async function avisarNoApp(usuario: string, evento: string, titulo: string, conteudo: string) {
  await criarClienteAdmin().from("notificacoes").insert({ usuario_id: usuario, evento, titulo, conteudo });
}

/** Recusa com motivo e apaga os documentos enviados (LGPD: não guardar sem necessidade). */
export async function recusarPreCadastro(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    const sessao = await sessaoComPerfil("semeduc");
    const id = campoObrigatorio(fd, "id", "id");
    const motivo = campoObrigatorio(fd, "motivo", "Motivo");
    const supabase = await criarClienteServidor();
    const { data: p, error } = await supabase.from("pre_cadastros").select("status, nome, email, aluno_id, cpf_path, comprovante_path, residencia_path, foto_path").eq("id", id).single();
    if (error) throw error;
    if (p.status !== "pendente") throw new ErroValidacao("Este cadastro já foi analisado.");
    const { error: e1 } = await supabase
      .from("pre_cadastros")
      .update({ status: "recusado", motivo, analisado_por: sessao.id, analisado_em: new Date().toISOString() })
      .eq("id", id);
    if (e1) throw e1;
    // Pedido que voltou para análise: o login continua existindo, mas o aluno deixa de reservar.
    if (p.aluno_id) {
      const { error: e2 } = await supabase.from("alunos").update({ situacao: "inativo", motivo_devolucao: motivo }).eq("usuario_id", p.aluno_id);
      if (e2) throw e2;
    }
    await criarClienteAdmin()
      .storage.from("documentos")
      .remove([p.cpf_path, p.comprovante_path, p.residencia_path, p.foto_path].filter((x): x is string => !!x));
    revalidatePath("/painel/pedidos-passe");
    if (p.aluno_id) {
      revalidatePath("/painel/alunos", "layout");
      await avisarNoApp(p.aluno_id, "cadastro_recusado", "Cadastro não aprovado", `Motivo: ${motivo}. Procure a Secretaria de Educação.`);
      return { ok: "Cadastro recusado. O aluno ficou inativo e foi avisado no app." };
    }
    const aviso = await avisarPorEmail(p.email ? emailCadastroRecusado(p.nome, p.email, motivo, await urlDoSite()) : null);
    return { ok: `Cadastro recusado.${aviso}` };
  });
}


// ---------------------------------------------------------------------
// Pedidos "aguardando complemento" (importados das planilhas): link individual
// ---------------------------------------------------------------------

/** "CHRISTIAN NUNES" → "Christian" */
function primeiroNome(nome: string) {
  const p = (nome ?? "").trim().split(/\s+/)[0] ?? "";
  return p.charAt(0).toLocaleUpperCase("pt-BR") + p.slice(1).toLocaleLowerCase("pt-BR");
}

/** Mensagem pronta para o WhatsApp, com o nome do aluno e o link individual. */
function mensagemWhatsApp(nome: string, link: string) {
  return [
    `Olá, ${primeiroNome(nome)}! Tudo bem?`,
    "",
    "Aqui é da *Secretaria Municipal de Educação de Italva* 🚌",
    "",
    `O transporte universitário está com um sistema novo e, para *renovar o seu passe*, você precisa completar seu cadastro pelo link abaixo. Ele é só seu e vale por ${DIAS_VALIDADE_LINK} dias:`,
    "",
    link,
    "",
    "Tenha em mãos:",
    "• o número do seu CPF;",
    "• foto ou PDF do documento com CPF (CPF, RG ou CNH);",
    "• comprovante de matrícula 2026;",
    "• comprovante de residência (luz, água, telefone ou internet).",
    "",
    "Depois que a secretaria aprovar, você entra no app com o seu CPF (a primeira senha também é o CPF).",
    "",
    "Qualquer dúvida, é só responder esta mensagem.",
  ].join("\n");
}

/** Gera um link novo para o pedido (o anterior deixa de valer) e devolve a mensagem pronta para o WhatsApp. */
export async function gerarLinkPedido(
  id: string,
): Promise<{ ok: true; link: string; mensagem: string; telefone: string | null } | { ok: false; erro: string }> {
  try {
    await sessaoComPerfil("semeduc");
    const supabase = await criarClienteServidor();
    const c = novoCodigo();
    const { data, error } = await supabase
      .from("pre_cadastros")
      .update({ codigo_hash: c.hash, codigo_expira_em: c.expiraEm })
      .eq("id", id)
      .eq("status", "aguardando")
      .select("id, nome, telefone");
    if (error || !data?.length) return { ok: false, erro: "Não foi possível gerar o link (o pedido não está aguardando complemento)." };
    const link = await linkCompletar(c.codigo);
    return { ok: true, link, mensagem: mensagemWhatsApp(data[0].nome, link), telefone: data[0].telefone };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}

type Aguardando = { id: string; nome: string; email: string | null };

/** Gera links novos e envia por e-mail; registra o resultado de cada pedido. */
async function enviarLinks(pedidos: Aguardando[]) {
  const supabase = await criarClienteServidor();
  const comEmail = pedidos.filter((p) => p.email);
  const preparados: { p: Aguardando; link: string }[] = [];
  for (const p of comEmail) {
    const c = novoCodigo();
    const { error } = await supabase.from("pre_cadastros").update({ codigo_hash: c.hash, codigo_expira_em: c.expiraEm }).eq("id", p.id);
    if (!error) preparados.push({ p, link: await linkCompletar(c.codigo) });
  }
  const resultados = await enviarEmails(preparados.map(({ p, link }) => emailCompletarPedido(p.nome, p.email!, link, DIAS_VALIDADE_LINK)));
  let enviados = 0;
  let primeiroErro: string | null = null;
  for (const [i, { p }] of preparados.entries()) {
    const r = resultados[i];
    if (r.ok) enviados++;
    else primeiroErro ??= r.erro;
    await supabase
      .from("pre_cadastros")
      .update(r.ok ? { email_enviado_em: new Date().toISOString(), email_erro: null } : { email_erro: r.erro })
      .eq("id", p.id);
  }
  return { enviados, falhas: preparados.length - enviados, semEmail: pedidos.length - comEmail.length, primeiroErro };
}

export async function enviarLinkPedido(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semeduc");
    const supabase = await criarClienteServidor();
    const { data: p, error } = await supabase
      .from("pre_cadastros")
      .select("id, nome, email")
      .eq("id", campoObrigatorio(fd, "id", "id"))
      .eq("status", "aguardando")
      .single();
    if (error) throw error;
    const r = await enviarLinks([p]);
    revalidatePath("/painel/pedidos-passe");
    if (r.primeiroErro) throw new ErroValidacao(r.primeiroErro);
    return { ok: `Link enviado para ${p.email}.` };
  });
}

/** Envia o link para os pedidos aguardando que ainda não receberam e-mail (um lote por clique). */
export async function enviarLinksNaoEnviados(): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semeduc");
    if (!emailConfigurado()) throw new ErroValidacao("O envio de e-mail ainda não foi configurado (faltam os dados do Gmail nas configurações do site).");
    const supabase = await criarClienteServidor();
    const { data, error } = await supabase
      .from("pre_cadastros")
      .select("id, nome, email")
      .eq("status", "aguardando")
      .is("email_enviado_em", null)
      .order("criado_em")
      .limit(loteDeEnvio());
    if (error) throw error;
    if (!data?.length) return { ok: "Todos os pedidos aguardando já receberam o link." };
    const r = await enviarLinks(data);
    revalidatePath("/painel/pedidos-passe");
    const partes = [`${r.enviados} e-mail(s) enviado(s)`];
    if (r.falhas) partes.push(`${r.falhas} com erro (${r.primeiroErro})`);
    if (r.semEmail) partes.push(`${r.semEmail} sem e-mail`);
    return { ok: partes.join(" · ") + "." };
  });
}
