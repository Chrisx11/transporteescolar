import type { Metadata } from "next";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { hojeSP, somarDias } from "@/lib/tempo";
import { TelaTrocaHorario, type Modelo, type Pedido } from "./tela-troca-horario";

export const metadata: Metadata = { title: "Trocar horário" };

/** Exceção de data (RN19): o aluno pede outra ida/volta para um dia específico. */
export default async function PaginaTrocaHorario() {
  const sessao = await exigirPerfil("aluno");
  const supabase = await criarClienteServidor();
  const [{ data: modelos }, { data: pedidos }, { data: p }] = await Promise.all([
    supabase
      .from("viagens_modelo")
      .select("id, nome, cidade, sentido, hora_saida, dias_semana")
      .eq("ativa", true)
      .eq("condicional", false)
      .in("sentido", ["ida", "volta"])
      .order("hora_saida"),
    supabase
      .from("excecoes")
      .select("id, data, motivo, status, resposta, criado_em, ida:viagens_modelo!excecoes_viagem_ida_modelo_id_fkey(nome, cidade, hora_saida), volta:viagens_modelo!excecoes_viagem_volta_modelo_id_fkey(nome, cidade, hora_saida)")
      .eq("aluno_id", sessao.id)
      .order("data", { ascending: false })
      .limit(30),
    supabase.from("parametros").select("valor").eq("chave", "excecao_antecedencia_max_dias").maybeSingle(),
  ]);
  const hoje = hojeSP();
  // Cada linha tem a sua volta; para o aluno, uma volta por horário ("Volta 22:00").
  const lista = ((modelos ?? []) as Modelo[]).filter(
    (m, i, todos) => m.sentido === "ida" || todos.findIndex((x) => x.sentido === "volta" && x.cidade === m.cidade && x.hora_saida === m.hora_saida) === i,
  );
  const comVolta = (m: Modelo) => (m.sentido === "volta" ? { ...m, nome: `Volta ${m.hora_saida.slice(0, 5)}` } : m);
  const listaPedidos = ((pedidos ?? []) as unknown as Pedido[]).map((p) => ({
    ...p,
    volta: p.volta ? { ...p.volta, nome: `Volta ${p.volta.hora_saida.slice(0, 5)}` } : p.volta,
  }));
  return (
    <TelaTrocaHorario
      modelos={lista.map(comVolta)}
      pedidos={listaPedidos}
      hoje={hoje}
      maximo={somarDias(hoje, Number(p?.valor ?? 60))}
    />
  );
}
