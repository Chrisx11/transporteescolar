"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowRightLeft, Bus, Loader2 } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Botao, cx } from "@/components/ui";
import { mensagemErro } from "@/lib/acoes";

type OnibusTroca = { id: string; prefixo: string; placa: string | null; capacidade: number; ocupado: string | null };
type Resultado = { trechos: number; avisados: number; prefixo: string; lotacao: string | null };

const MOTIVOS = ["Defeito mecânico", "Pneu furado", "Ar-condicionado quebrado", "Acidente"];

/**
 * Ônibus com defeito: o motorista escolhe outro ônibus. Vale para esta viagem e as
 * seguintes de hoje com o mesmo ônibus; os alunos vão junto e o QR do ônibus novo passa a valer.
 */
export function TrocarOnibus({
  supabase,
  vdo,
  prefixoAtual,
  alunos,
  aoFechar,
  aoTrocar,
}: {
  supabase: SupabaseClient;
  vdo: string;
  prefixoAtual: string;
  alunos: number;
  aoFechar: () => void;
  aoTrocar: () => void;
}) {
  const [lista, setLista] = useState<OnibusTroca[] | null>(null);
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [motivo, setMotivo] = useState<string | null>(null);
  const [outro, setOutro] = useState("");
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    void supabase.rpc("onibus_para_troca", { p_vdo: vdo }).then(({ data, error }) => {
      if (error) {
        toast.error(error.code ? mensagemErro(error) : "Sem internet. Tente de novo quando tiver sinal.");
        aoFechar();
        return;
      }
      setLista((data ?? []) as OnibusTroca[]);
    });
  }, [supabase, vdo, aoFechar]);

  const motivoFinal = motivo === "outro" ? outro.trim() : motivo;
  const novo = lista?.find((o) => o.id === escolhido);

  async function confirmar() {
    if (!escolhido || !motivoFinal) return;
    setEnviando(true);
    const { data, error } = await supabase.rpc("trocar_onibus_motorista", { p_vdo: vdo, p_onibus: escolhido, p_motivo: motivoFinal });
    setEnviando(false);
    if (error) return toast.error(error.code ? mensagemErro(error) : "Sem internet. Tente de novo quando tiver sinal.");
    const r = data as Resultado;
    toast.success(
      `Agora você está no ônibus ${r.prefixo}` +
        (r.trechos > 1 ? ` (esta viagem e mais ${r.trechos - 1} de hoje)` : "") +
        (r.avisados ? `. ${r.avisados} aviso(s) enviados aos alunos.` : "."),
    );
    if (r.lotacao) toast.warning(r.lotacao, { duration: 12_000 });
    aoTrocar();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center" onClick={aoFechar}>
      <div className="flex max-h-[90dvh] w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div>
          <p className="flex items-center gap-2 text-lg font-semibold text-slate-900">
            <ArrowRightLeft className="size-5 text-amber-600" /> Trocar de ônibus
          </p>
          <p className="text-sm text-slate-500">
            Sai o ônibus <strong>{prefixoAtual}</strong>. Os {alunos} aluno(s) desta lista vão para o ônibus novo, que passa a valer no QR.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-slate-800">Ônibus novo</p>
          {lista === null ? (
            <p className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="size-4 animate-spin" /> Carregando os ônibus…
            </p>
          ) : lista.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhum outro ônibus disponível. Fale com a logística.</p>
          ) : (
            lista.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => setEscolhido(o.id)}
                className={cx(
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-left ring-1 ring-inset transition-colors",
                  escolhido === o.id ? "bg-amber-50 ring-2 ring-amber-500" : "bg-white ring-slate-200",
                )}
              >
                <span className="flex items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-sm font-bold text-white">
                  <Bus className="size-4" /> {o.prefixo}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-slate-800">
                    {o.capacidade} lugares{o.placa && o.placa !== o.prefixo ? ` · ${o.placa}` : ""}
                  </span>
                  {o.ocupado ? (
                    <span className="block text-xs text-amber-700">Já está em {o.ocupado}</span>
                  ) : o.capacidade < alunos ? (
                    <span className="block text-xs text-amber-700">Menor que a lista ({alunos} alunos)</span>
                  ) : null}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-slate-800">Motivo</p>
          <div className="flex flex-wrap gap-2">
            {[...MOTIVOS, "outro"].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMotivo(m)}
                className={cx(
                  "rounded-full px-3 py-1.5 text-sm ring-1 ring-inset",
                  motivo === m ? "bg-amber-50 font-semibold text-amber-900 ring-amber-500" : "bg-white text-slate-700 ring-slate-200",
                )}
              >
                {m === "outro" ? "Outro" : m}
              </button>
            ))}
          </div>
          {motivo === "outro" && (
            <input
              value={outro}
              onChange={(e) => setOutro(e.target.value)}
              placeholder="Qual o motivo?"
              className="h-12 rounded-xl border border-slate-200 px-3 text-sm"
              autoFocus
            />
          )}
        </div>

        <Botao className="h-14 w-full text-base" disabled={!escolhido || !motivoFinal || enviando} onClick={() => void confirmar()}>
          {enviando ? <Loader2 className="animate-spin" /> : <ArrowRightLeft />} {novo ? `Trocar para o ${novo.prefixo}` : "Escolha o ônibus"}
        </Botao>
        <button onClick={aoFechar} className="text-sm font-medium text-slate-500">
          Cancelar
        </button>
      </div>
    </div>
  );
}
