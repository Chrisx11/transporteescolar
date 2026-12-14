"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { CalendarCheck2, CalendarClock, CalendarX2, FileText, Hourglass, Loader2, Paperclip, Send, X } from "lucide-react";
import { Aviso, Campo, cx } from "@/components/ui";
import { criarClienteNavegador } from "@/lib/supabase/client";
import { prepararArquivo } from "@/lib/preparar-arquivo";
import { dataBR, dataHoraBR, somarDias } from "@/lib/tempo";
import { enviarRenovacao, iniciarEnvioRenovacao } from "./acoes";

export type UltimaRenovacao = { status: string; resposta: string | null; criado_em: string; analisado_em: string | null };

export function TelaRenovacao({
  validade,
  ativo,
  ultima,
  hoje,
  antecedencia,
}: {
  validade: string | null;
  ativo: boolean;
  ultima: UltimaRenovacao | null;
  hoje: string;
  antecedencia: number;
}) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [observacao, setObservacao] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const seletor = useRef<HTMLInputElement>(null);

  const vencida = !validade || validade < hoje;
  const abreEm = validade ? somarDias(validade, -antecedencia) : hoje;
  const aberta = hoje >= abreEm;
  const emAnalise = enviado || ultima?.status === "pendente";

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (!arquivo) return toast.error("Anexe o comprovante de matrícula.");
    setEnviando(true);
    try {
      const blob = await prepararArquivo(arquivo);
      const tipo = blob.type || arquivo.type;
      const prep = await iniciarEnvioRenovacao(tipo, blob.size);
      if (!prep.ok) throw new Error(prep.erro);
      const { error } = await criarClienteNavegador().storage.from("documentos").uploadToSignedUrl(prep.path, prep.token, blob, { contentType: tipo });
      if (error) throw new Error("Não foi possível enviar o comprovante. Verifique a internet e tente de novo.");
      const r = await enviarRenovacao(prep.path, observacao.trim());
      if (!r.ok) throw new Error(r.erro);
      setEnviado(true);
      toast.success("Comprovante enviado! Você recebe um aviso quando a Secretaria de Educação analisar.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  const Icone = vencida ? CalendarX2 : aberta ? CalendarClock : CalendarCheck2;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4 rounded-3xl bg-white p-5 shadow-elevada">
        <span
          className={cx(
            "flex size-12 shrink-0 items-center justify-center rounded-2xl",
            vencida ? "bg-red-50 text-red-600" : aberta ? "bg-amber-50 text-amber-600" : "bg-emerald-50 text-emerald-600",
          )}
        >
          <Icone className="size-6" />
        </span>
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-slate-900">Renovar matrícula</h1>
          <p className={cx("text-sm", vencida ? "font-semibold text-red-600" : "text-slate-600")}>
            {!validade ? "Sem validade cadastrada." : vencida ? `Venceu em ${dataBR(validade)}. Você não consegue reservar.` : `Sua matrícula vale até ${dataBR(validade)}.`}
          </p>
        </div>
      </div>

      {!ativo ? (
        <Aviso tipo="erro">Seu cadastro não está ativo. Procure a Secretaria de Educação.</Aviso>
      ) : emAnalise ? (
        <div className="flex gap-3 rounded-3xl bg-white p-5 shadow-suave">
          <Hourglass className="mt-0.5 size-5 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold text-slate-900">Comprovante em análise</p>
            <p className="mt-1 text-sm text-slate-600">
              {!enviado && ultima && <>Enviado em {dataHoraBR(ultima.criado_em)}. </>}
              A Secretaria de Educação vai conferir e você recebe um aviso aqui no app.
              {!vencida && validade && <> Enquanto isso, pode reservar normalmente até {dataBR(validade)}.</>}
            </p>
          </div>
        </div>
      ) : !aberta ? (
        <p className="rounded-3xl bg-white p-5 text-sm text-slate-600 shadow-suave">
          Está tudo certo. Você pode enviar o comprovante novo a partir de <strong>{dataBR(abreEm)}</strong>.
        </p>
      ) : (
        <>
          {ultima?.status === "recusada" && (
            <Aviso tipo="erro">
              O último comprovante não foi aceito{ultima.resposta ? `: ${ultima.resposta}` : ""}. Envie outro.
            </Aviso>
          )}
          <form onSubmit={enviar} className="flex flex-col gap-4 rounded-3xl bg-white p-5 shadow-suave">
            <Campo rotulo="Comprovante de matrícula do novo período" ajuda="Foto ou PDF, até 8 MB. Precisa mostrar o seu nome, a faculdade e o período.">
              {arquivo ? (
                <div className="flex items-center gap-3 rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200">
                  <FileText className="size-5 shrink-0 text-azul-600" />
                  <span className="min-w-0 flex-1 truncate text-sm text-slate-700">{arquivo.name}</span>
                  <button type="button" onClick={() => setArquivo(null)} className="flex size-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white" aria-label="Tirar arquivo">
                    <X className="size-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => seletor.current?.click()}
                  className="flex h-14 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 text-sm font-medium text-slate-600 hover:border-azul-300 hover:text-azul-700"
                >
                  <Paperclip className="size-4" /> Anexar foto ou PDF
                </button>
              )}
              <input
                ref={seletor}
                type="file"
                accept="image/*,application/pdf"
                className="hidden"
                onChange={(e) => {
                  setArquivo(e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
              />
            </Campo>
            <Campo rotulo="Mudou alguma coisa? (opcional)" ajuda="Curso, faculdade, turno ou dias da semana. A Secretaria ajusta o seu cadastro.">
              <textarea
                value={observacao}
                onChange={(e) => setObservacao(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder="Ex.: passei para a noite e não vou mais às sextas."
                className="w-full rounded-xl border border-slate-200 px-3.5 py-3 text-base outline-none focus:border-azul-400 focus:ring-2 focus:ring-azul-100"
              />
            </Campo>
            <button
              type="submit"
              disabled={enviando}
              className="flex h-12 items-center justify-center gap-2 rounded-xl bg-azul-600 text-base font-semibold text-white active:scale-[0.98] disabled:opacity-60"
            >
              {enviando ? <Loader2 className="size-5 animate-spin" /> : <Send className="size-5" />} Enviar comprovante
            </button>
          </form>
        </>
      )}
    </div>
  );
}
