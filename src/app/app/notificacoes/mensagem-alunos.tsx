"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2, MessageSquareText, Send } from "lucide-react";
import { cx } from "@/components/ui";
import { enviarMensagemAlunos } from "./acoes";

export type TrechoMensagem = {
  viagem_dia_onibus_id: string;
  nome: string;
  sentido: "ida" | "volta";
  saida_em: string;
  prefixo: string;
  alunos: number;
};

const HORA = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  hour: "2-digit",
  minute: "2-digit",
});
const MAX = 300;
const PRONTAS = ["Estou chegando ao ponto.", "Vou atrasar uns 10 minutos.", "O ônibus já está no ponto, venham embarcar.", "Saindo em 5 minutos."];

/** Motorista: escreve uma mensagem e ela chega no celular dos alunos da lista do ônibus. */
export function MensagemAlunos({ trechos }: { trechos: TrechoMensagem[] }) {
  const [trecho, setTrecho] = useState(trechos.length === 1 ? trechos[0].viagem_dia_onibus_id : "");
  const [texto, setTexto] = useState("");
  const [enviando, iniciar] = useTransition();
  const escolhido = trechos.find((t) => t.viagem_dia_onibus_id === trecho);

  function enviar() {
    if (!escolhido || texto.trim().length < 3) return;
    iniciar(async () => {
      const r = await enviarMensagemAlunos(escolhido.viagem_dia_onibus_id, texto);
      if (!r.ok) {
        toast.error(r.erro);
        return;
      }
      toast.success(`Mensagem enviada para ${r.alunos} aluno${r.alunos === 1 ? "" : "s"}.`);
      setTexto("");
    });
  }

  return (
    <section className="flex flex-col gap-3 rounded-3xl bg-white p-5 shadow-suave">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-azul-50 text-azul-600">
          <MessageSquareText className="size-5" />
        </span>
        <div>
          <p className="font-semibold text-slate-900">Enviar mensagem</p>
          <p className="text-sm text-slate-500">Chega no celular dos alunos da lista do seu ônibus.</p>
        </div>
      </div>

      {trechos.length === 0 ? (
        <p className="rounded-xl bg-slate-50 px-3 py-3 text-sm text-slate-600">Você não tem viagem em andamento hoje para mandar mensagem.</p>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            {trechos.map((t) => (
              <button
                key={t.viagem_dia_onibus_id}
                type="button"
                onClick={() => setTrecho(t.viagem_dia_onibus_id)}
                className={cx(
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-left ring-1 ring-inset",
                  trecho === t.viagem_dia_onibus_id ? "bg-azul-50 ring-2 ring-azul-500" : "bg-white ring-slate-200",
                )}
              >
                <span className="text-lg font-bold tabular-nums text-slate-900">{HORA.format(new Date(t.saida_em))}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-800">
                    {t.sentido === "ida" ? "Ida" : "Volta"} · {t.nome}
                  </span>
                  <span className="block text-xs text-slate-500">
                    Ônibus {t.prefixo} · {t.alunos} aluno
                    {t.alunos === 1 ? "" : "s"}
                  </span>
                </span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PRONTAS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setTexto(p)}
                className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 active:bg-slate-200"
              >
                {p}
              </button>
            ))}
          </div>

          <div>
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value.slice(0, MAX))}
              rows={3}
              placeholder="Escreva a mensagem para os alunos"
              className="w-full resize-none rounded-xl border border-slate-200 px-3 py-2.5 text-base text-slate-900 outline-none focus:border-azul-500 focus:ring-2 focus:ring-azul-500/20"
            />
            <p className="text-right text-xs text-slate-400">
              {texto.length}/{MAX}
            </p>
          </div>

          <button
            type="button"
            disabled={!escolhido || texto.trim().length < 3 || enviando || escolhido.alunos === 0}
            onClick={enviar}
            className="flex h-12 items-center justify-center gap-2 rounded-xl bg-azul-600 text-base font-semibold text-white active:scale-[0.98] disabled:opacity-50"
          >
            {enviando ? <Loader2 className="size-5 animate-spin" /> : <Send className="size-5" />}
            {escolhido
              ? escolhido.alunos === 0
                ? "Nenhum aluno na lista"
                : `Enviar para ${escolhido.alunos} aluno${escolhido.alunos === 1 ? "" : "s"}`
              : "Escolha a viagem"}
          </button>
        </>
      )}
    </section>
  );
}
