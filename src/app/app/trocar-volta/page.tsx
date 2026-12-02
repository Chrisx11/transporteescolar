import type { Metadata } from "next";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { TelaTrocarVolta, type OpcaoTroca } from "./tela-trocar-volta";

export const metadata: Metadata = { title: "Trocar a volta" };

/**
 * Depois do prazo: o aluno que vai ficar até mais tarde troca a volta reservada por
 * uma mais tarde do mesmo dia, até 30 min antes da saída, se houver vaga.
 */
export default async function PaginaTrocarVolta() {
  const sessao = await exigirPerfil("aluno");
  const supabase = await criarClienteServidor();
  const [{ data: opcoes }, { data: atual }] = await Promise.all([
    supabase.rpc("voltas_para_troca"),
    supabase
      .from("reservas")
      .select("id, viagem:viagens_dia!inner(nome, saida_em, sentido, data)")
      .eq("aluno_id", sessao.id)
      .eq("status", "ativa")
      .eq("viagem.sentido", "volta")
      .order("criada_em", { ascending: false })
      .limit(5),
  ]);
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const minha = ((atual ?? []) as unknown as { viagem: { nome: string; saida_em: string; data: string } }[]).find((r) => r.viagem.data === hoje);
  return <TelaTrocarVolta opcoes={(opcoes ?? []) as OpcaoTroca[]} saidaAtual={minha?.viagem.saida_em ?? null} />;
}
