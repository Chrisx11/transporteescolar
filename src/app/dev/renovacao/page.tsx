import { notFound } from "next/navigation";
import { TelaRenovacao } from "@/app/app/renovar-matricula/tela-renovacao";
import { CartaoRenovacao, type Renovacao } from "@/app/painel/solicitacoes/cartao-renovacao";
import { hojeSP, somarDias } from "@/lib/tempo";

/** Prévia local (dados fictícios) da renovação de matrícula. */
export default async function PreviaRenovacao({ searchParams }: { searchParams: Promise<{ tela?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { tela } = await searchParams;
  const hoje = hojeSP();
  const base: Renovacao = {
    id: "1", comprovante_path: "x/renovacao-1.pdf", observacao: "Passei para a noite.", validade_anterior: somarDias(hoje, 17), validade_nova: null,
    status: "pendente", resposta: null, criado_em: new Date().toISOString(),
    aluno: { usuario_id: "1", usuario: { nome: "ALUNA DE EXEMPLO" }, vinculos: [{ curso: "Direito", turno: "noite", instituicao: { nome: "Faculdade Exemplo" } }] },
  };
  if (tela === "painel")
    return (
      <div data-tema="semeduc" className="grid gap-3 p-6 lg:grid-cols-2">
        <CartaoRenovacao r={base} link="#" />
        <CartaoRenovacao r={{ ...base, id: "2", validade_anterior: somarDias(hoje, -3), observacao: null }} link="#" />
        <CartaoRenovacao r={{ ...base, id: "3", status: "aprovada", validade_nova: somarDias(hoje, 200) }} link="#" />
        <CartaoRenovacao r={{ ...base, id: "4", status: "recusada", resposta: "Foto ilegível" }} />
      </div>
    );
  const ultima = { status: "recusada", resposta: "Foto ilegível", criado_em: new Date().toISOString(), analisado_em: null };
  return (
    <div className="mx-auto flex max-w-md flex-col gap-8 bg-slate-100 p-4">
      <TelaRenovacao validade={somarDias(hoje, 17)} ativo ultima={ultima} hoje={hoje} antecedencia={30} />
      <TelaRenovacao validade={somarDias(hoje, -3)} ativo ultima={{ ...ultima, status: "pendente" }} hoje={hoje} antecedencia={30} />
      <TelaRenovacao validade={somarDias(hoje, 90)} ativo ultima={null} hoje={hoje} antecedencia={30} />
    </div>
  );
}
