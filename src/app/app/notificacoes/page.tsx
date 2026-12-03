import type { Metadata } from "next";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { TelaNotificacoes, type TrechoMensagem } from "./tela-notificacoes";
import type { Aviso } from "./caixa-entrada";

export const metadata: Metadata = { title: "Notificações" };

/**
 * Ativar e escolher as notificações no celular (aluno e motorista). O aluno vê a
 * caixa de entrada (lidas, não lidas, limpar); o motorista manda mensagem aos alunos.
 */
export default async function PaginaNotificacoes() {
  const sessao = await exigirPerfil("aluno", "motorista");
  const supabase = await criarClienteServidor();
  let lembretes = true;
  let trechos: TrechoMensagem[] = [];
  let avisos: Aviso[] = [];
  if (sessao.perfil === "aluno") {
    const { data } = await supabase.from("usuarios").select("receber_lembretes").eq("id", sessao.id).maybeSingle();
    lembretes = data?.receber_lembretes ?? true;
    const { data: lista } = await supabase
      .from("notificacoes")
      .select("id, evento, titulo, conteudo, criado_em, lida_em")
      .eq("usuario_id", sessao.id)
      .is("oculta_em", null)
      .order("criado_em", { ascending: false })
      .limit(100);
    avisos = (lista ?? []) as Aviso[];
  } else {
    const { data } = await supabase.rpc("trechos_para_mensagem");
    trechos = (data ?? []) as TrechoMensagem[];
  }
  return <TelaNotificacoes app={sessao.perfil === "motorista" ? "motorista" : "aluno"} lembretes={lembretes} trechos={trechos} avisos={avisos} />;
}
