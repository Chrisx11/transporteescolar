"use server";

import { revalidatePath } from "next/cache";
import { sessaoComPerfil } from "@/lib/auth";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { chavesVapid } from "@/lib/push";
import { criarClienteServidor } from "@/lib/supabase/server";
import { mensagemErro } from "@/lib/acoes";

/**
 * Inscrição do celular para receber notificações. A gravação usa a chave de
 * serviço porque o mesmo celular pode ter sido de outra pessoa antes (troca
 * de login): a inscrição passa a ser de quem está logado agora.
 */

type Resultado = { ok: true } | { ok: false; erro: string };

const logado = () => sessaoComPerfil("aluno", "motorista");

export async function chavePublicaPush(): Promise<string> {
  await logado();
  return (await chavesVapid()).publica;
}

export async function salvarInscricao(sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }, aparelho: string): Promise<Resultado> {
  try {
    const sessao = await logado();
    const { endpoint, keys } = sub;
    if (!endpoint?.startsWith("https://") || !keys?.p256dh || !keys?.auth) return { ok: false, erro: "Inscrição inválida." };
    const { error } = await criarClienteAdmin()
      .from("push_inscricoes")
      .upsert(
        {
          usuario_id: sessao.id,
          endpoint,
          p256dh: keys.p256dh,
          auth: keys.auth,
          aparelho: aparelho.slice(0, 120),
          atualizado_em: new Date().toISOString(),
        },
        { onConflict: "endpoint" },
      );
    if (error) return { ok: false, erro: "Não foi possível ativar. Tente de novo." };
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}

/** Ao desativar ou sair: este celular deixa de receber as notificações desta conta. */
export async function removerInscricao(endpoint: string): Promise<Resultado> {
  try {
    const sessao = await logado();
    await criarClienteAdmin().from("push_inscricoes").delete().eq("endpoint", endpoint).eq("usuario_id", sessao.id);
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}


export async function alterarLembretes(ativo: boolean): Promise<Resultado> {
  try {
    const sessao = await sessaoComPerfil("aluno");
    const { error } = await criarClienteAdmin().from("usuarios").update({ receber_lembretes: ativo }).eq("id", sessao.id);
    if (error) return { ok: false, erro: "Não foi possível salvar." };
    revalidatePath("/app/notificacoes");
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}

/** Motorista: mensagem para os alunos da lista do ônibus dele naquele trecho (push + Avisos). */
export async function enviarMensagemAlunos(trecho: string, texto: string): Promise<{ ok: true; alunos: number } | { ok: false; erro: string }> {
  try {
    await sessaoComPerfil("motorista");
    const supabase = await criarClienteServidor();
    const { data, error } = await supabase.rpc("mensagem_motorista", { p_vdo: trecho, p_texto: texto });
    if (error) return { ok: false, erro: mensagemErro(error) };
    return { ok: true, alunos: data as number };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}

/** Caixa de entrada do aluno: marca uma mensagem como lida. */
export async function marcarLido(id: number): Promise<Resultado> {
  try {
    await sessaoComPerfil("aluno");
    const { error } = await (await criarClienteServidor()).rpc("marcar_aviso_lido", { p_id: id });
    if (error) return { ok: false, erro: mensagemErro(error) };
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}

export async function marcarTodosLidos(): Promise<Resultado> {
  try {
    await sessaoComPerfil("aluno");
    const { error } = await (await criarClienteServidor()).rpc("marcar_avisos_lidos");
    if (error) return { ok: false, erro: mensagemErro(error) };
    revalidatePath("/app", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}

/** Limpa a caixa de entrada: as mensagens somem daqui (o registro continua guardado). */
export async function limparCaixa(): Promise<Resultado> {
  try {
    await sessaoComPerfil("aluno");
    const { error } = await (await criarClienteServidor()).rpc("limpar_avisos");
    if (error) return { ok: false, erro: mensagemErro(error) };
    revalidatePath("/app", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}
