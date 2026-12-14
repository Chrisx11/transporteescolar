import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { hojeSP } from "@/lib/tempo";
import { TelaRenovacao, type UltimaRenovacao } from "./tela-renovacao";

export const metadata: Metadata = { title: "Renovar matrícula" };

/** O aluno envia o comprovante novo quando a matrícula está para vencer (ou venceu). */
export default async function PaginaRenovar() {
  const sessao = await exigirPerfil("aluno");
  if (sessao.admin) redirect("/app");
  const supabase = await criarClienteServidor();
  const [{ data: aluno }, { data: ultima }, { data: param }] = await Promise.all([
    supabase.from("alunos").select("matricula_validade, situacao").eq("usuario_id", sessao.id).maybeSingle(),
    supabase
      .from("renovacoes_matricula")
      .select("status, resposta, criado_em, analisado_em")
      .eq("aluno_id", sessao.id)
      .order("criado_em", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("parametros").select("valor").eq("chave", "renovacao_antecedencia_dias").maybeSingle(),
  ]);
  return (
    <TelaRenovacao
      validade={aluno?.matricula_validade ?? null}
      ativo={aluno?.situacao === "ativo"}
      ultima={(ultima as UltimaRenovacao | null) ?? null}
      hoje={hojeSP()}
      antecedencia={Number(param?.valor) || 30}
    />
  );
}
