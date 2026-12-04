import { limparCpf } from "@/lib/cpf";

/**
 * Busca da lista de alunos (nome ou CPF e situação), usada na tela e no relatório
 * em Excel, para os dois mostrarem os mesmos alunos.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function filtrarAlunos<T extends { eq: any; like: any; ilike: any }>(consulta: T, q: string, situacao: string): T {
  let c = consulta;
  if (situacao === "ativo" || situacao === "pendente" || situacao === "inativo") c = c.eq("situacao", situacao);
  const termo = q.trim();
  if (termo) {
    const digitos = limparCpf(termo);
    c =
      digitos.length >= 3 && digitos.length === termo.replace(/[.\-\s]/g, "").length
        ? c.like("usuario.cpf", `${digitos}%`)
        : c.ilike("usuario.nome", `%${termo.replace(/[%_]/g, "")}%`);
  }
  return c;
}

/**
 * Cidade em que o aluno usa o transporte: pelas rotas liberadas (idas e voltas);
 * sem rota liberada, pela cidade da instituição do curso.
 */
export function cidadeDoAluno(rotas: (string | null | undefined)[], instituicoes: (string | null | undefined)[]): "Campos" | "Itaperuna" | "Ambos" | null {
  const destino = (l: (string | null | undefined)[]) => new Set(l.filter((c) => c === "campos" || c === "itaperuna"));
  let s = destino(rotas);
  if (s.size === 0) s = destino(instituicoes);
  if (s.size === 2) return "Ambos";
  if (s.has("campos")) return "Campos";
  if (s.has("itaperuna")) return "Itaperuna";
  return null;
}
