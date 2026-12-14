import { Check, Paperclip } from "lucide-react";
import { BotaoEnviar, Formulario } from "@/components/formulario";
import { Entrada, Selo } from "@/components/ui";
import { dataBR, dataHoraBR, hojeSP, somarDias } from "@/lib/tempo";
import { analisarRenovacao } from "./acoes";
import { NomeAluno, Recusar, SITUACAO } from "./partes";

export type Renovacao = {
  id: string;
  comprovante_path: string;
  observacao: string | null;
  validade_anterior: string | null;
  validade_nova: string | null;
  status: string;
  resposta: string | null;
  criado_em: string;
  aluno: {
    usuario_id: string;
    usuario: { nome: string };
    vinculos: { curso: string | null; turno: string | null; instituicao: { nome: string } | null }[];
  } | null;
};

/** Comprovante novo enviado pelo aluno: aprovar pede até quando vale a matrícula. */
export function CartaoRenovacao({ r, link }: { r: Renovacao; link?: string }) {
  const s = SITUACAO[r.status] ?? SITUACAO.pendente;
  const hoje = hojeSP();
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-suave">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <NomeAluno aluno={r.aluno} />
          {r.aluno?.vinculos.map((v, i) => (
            <p key={i} className="text-sm text-slate-500">
              {[v.instituicao?.nome, v.curso].filter(Boolean).join(" · ")}
            </p>
          ))}
        </div>
        <Selo cor={s.cor}>{s.rotulo}</Selo>
      </div>
      <p className="text-sm text-slate-700">
        {r.validade_anterior ? (
          <>
            Matrícula {r.validade_anterior < hoje ? "venceu" : r.status === "pendente" ? "vence" : "valia até"} {r.status === "pendente" || r.validade_anterior < hoje ? "em " : ""}
            <strong>{dataBR(r.validade_anterior)}</strong>
          </>
        ) : (
          "Sem validade cadastrada"
        )}
        {r.validade_nova && (
          <>
            {" "}
            → nova validade <strong>{dataBR(r.validade_nova)}</strong>
          </>
        )}
      </p>
      {r.observacao && <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">“{r.observacao}”</p>}
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
        <span>Enviada em {dataHoraBR(r.criado_em)}</span>
        {link && (
          <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-azul-700 hover:underline">
            <Paperclip className="size-3.5" /> Ver comprovante
          </a>
        )}
      </div>
      {r.resposta && <p className="text-xs text-slate-500">Motivo: {r.resposta}</p>}
      {r.status === "pendente" && (
        <div className="flex flex-col gap-2 border-t border-slate-100 pt-3">
          <Formulario acao={analisarRenovacao} className="!flex-row flex-wrap items-center !gap-2">
            <input type="hidden" name="id" value={r.id} />
            <input type="hidden" name="aprovar" value="sim" />
            <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
              Nova validade
              <Entrada name="validade" type="date" min={somarDias(hoje, 1)} max={somarDias(hoje, 730)} className="h-8 w-36 text-xs" required />
            </label>
            <BotaoEnviar className="h-8 rounded-lg px-2.5 text-xs">
              <Check className="size-3.5" /> Aprovar renovação
            </BotaoEnviar>
          </Formulario>
          <Recusar id={r.id} acao={analisarRenovacao} />
        </div>
      )}
    </div>
  );
}
