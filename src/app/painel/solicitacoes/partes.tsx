import Link from "next/link";
import { X } from "lucide-react";
import { BotaoEnviar, Formulario } from "@/components/formulario";
import { Entrada } from "@/components/ui";
import type { Estado } from "@/lib/acoes";

export type Aluno = { usuario_id: string; usuario: { nome: string } } | null;

export const SITUACAO: Record<string, { rotulo: string; cor: "amarelo" | "verde" | "vermelho" | "cinza" }> = {
  pendente: { rotulo: "Em análise", cor: "amarelo" },
  aprovada: { rotulo: "Aprovada", cor: "verde" },
  recusada: { rotulo: "Recusada", cor: "vermelho" },
  cancelada: { rotulo: "Cancelada pelo aluno", cor: "cinza" },
};

export function NomeAluno({ aluno }: { aluno: Aluno }) {
  if (!aluno) return <span className="font-semibold text-slate-900">Aluno</span>;
  return (
    <Link href={`/painel/alunos/${aluno.usuario_id}`} className="font-semibold text-slate-900 hover:text-azul-700 hover:underline">
      {aluno.usuario.nome}
    </Link>
  );
}

/** Recusar com motivo (o aluno vê o motivo). */
export function Recusar({ id, acao }: { id: string; acao: (estado: Estado, fd: FormData) => Promise<Estado> }) {
  return (
    <Formulario acao={acao} className="flex-1 !flex-row !gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="aprovar" value="nao" />
      <Entrada name="resposta" placeholder="Motivo da recusa (o aluno vê)" className="h-8 min-w-48 flex-1 text-xs" required />
      <BotaoEnviar variante="perigo" className="h-8 rounded-lg px-2.5 text-xs">
        <X className="size-3.5" /> Recusar
      </BotaoEnviar>
    </Formulario>
  );
}
