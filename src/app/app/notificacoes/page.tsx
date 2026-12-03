import type { Metadata } from "next";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { TelaNotificacoes, type TrechoMensagem } from "./tela-notificacoes";

export const metadata: Metadata = { title: "Notificações" };

/**
 * Ativar e escolher as notificações no celular (aluno e motorista). O aluno pode
 * enviar um teste; o motorista manda mensagem para os alunos da lista dele.
 */
export default async function PaginaNotificacoes() {
  const sessao = await exigirPerfil("aluno", "motorista");
  const supabase = await criarClienteServidor();
  let lembretes = true;
  let trechos: TrechoMensagem[] = [];
  if (sessao.perfil === "aluno") {
    const { data } = await supabase.from("usuarios").select("receber_lembretes").eq("id", sessao.id).maybeSingle();
    lembretes = data?.receber_lembretes ?? true;
  } else {
    const { data } = await supabase.rpc("trechos_para_mensagem");
    trechos = (data ?? []) as TrechoMensagem[];
  }
  return <TelaNotificacoes app={sessao.perfil === "motorista" ? "motorista" : "aluno"} lembretes={lembretes} trechos={trechos} />;
}
