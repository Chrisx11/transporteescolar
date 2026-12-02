import type { Metadata } from "next";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { FormCadastro, type Instituicao } from "./form-cadastro";
import type { ModeloHorario } from "./escolher-horarios";

export const metadata: Metadata = { title: "Cadastro no transporte" };
export const revalidate = 300; // lista de instituições atualizada a cada 5 minutos

/** Pré-cadastro para quem ainda não tem acesso ao transporte. */
export default async function PaginaCadastro() {
  const admin = criarClienteAdmin();
  const [{ data }, { data: modelos }] = await Promise.all([
    admin.from("instituicoes").select("id, nome, cidade").eq("ativa", true).order("nome"),
    // Linhas (idas) e horários de volta para o aluno escolher conforme o turno.
    admin.from("viagens_modelo").select("id, cidade, sentido, nome, hora_saida").eq("ativa", true).eq("condicional", false).in("sentido", ["ida", "volta"]),
  ]);
  return <FormCadastro instituicoes={(data ?? []) as Instituicao[]} modelos={(modelos ?? []) as ModeloHorario[]} />;
}
