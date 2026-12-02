"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDownLeft, Bus, CheckCircle2, Clock3, Loader2, Users, XCircle } from "lucide-react";
import { Botao } from "@/components/ui";
import { useConfirmacao } from "@/components/confirmacao";
import { liberarVolta2030 } from "./acoes";

type OnibusOpcao = { id: string; prefixo: string; placa: string; capacidade: number; fica: number; minimo: number; possivel: boolean };
export type InfoVolta2030 = {
  existe: boolean;
  pode_ver?: boolean;
  /** Linha com a permissão para adiantar hoje. */
  linha?: string | null;
  saida_em?: string;
  reservas_ate?: string;
  liberacao?: {
    status: "aberta" | "confirmada" | "cancelada";
    vagas: number;
    reservados: number;
    prefixo: string;
    liberada_por: string | null;
    minha: boolean;
  } | null;
  pode_liberar?: boolean;
  motivo?: string | null;
  reservas_22?: number;
  capacidade_22?: number;
  onibus?: OnibusOpcao[];
};

const HORA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

/** Cartão da volta 20:30 de Itaperuna no app do motorista: liberar ou acompanhar (seção 9). */
export function Volta2030({ info }: { info: InfoVolta2030 }) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [janela, confirmar] = useConfirmacao();

  if (!info.existe || !info.pode_ver) return null;
  const hora = info.saida_em ? HORA.format(new Date(info.saida_em)) : "20:30";
  const ate = info.reservas_ate ? HORA.format(new Date(info.reservas_ate)) : "20:00";
  const l = info.liberacao;
  // O ônibus é o da linha com a permissão; o mínimo já vem calculado.
  const o: OnibusOpcao | undefined = info.onibus?.[0];

  async function liberar() {
    if (!o) return;
    if (!(await confirmar(`Liberar a volta ${hora} com o ônibus ${o.prefixo}? Ela confirma quando ${o.minimo} alunos reservarem. Depois de liberada, não dá para desfazer.`)))
      return;
    iniciar(async () => {
      const r = await liberarVolta2030();
      if (r.ok) toast.success(`Volta ${hora} liberada! Os alunos da volta das 22:00 já podem reservar.`);
      else toast.error(r.erro);
      if (!r.ok) router.refresh();
    });
  }

  return (
    <section className="overflow-hidden rounded-2xl bg-white shadow-suave ring-1 ring-violet-100">
      {janela}
      <div className="flex items-center gap-3 p-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-600 text-white shadow-lg">
          <ArrowDownLeft className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-violet-500">Itaperuna → Italva</p>
          <p className="font-semibold text-slate-900">Volta {hora} (adiantar)</p>
          {info.linha && <p className="text-xs text-slate-500">Permissão de hoje: linha {info.linha}</p>}
        </div>
        {l && (
          <span className="flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-sm font-bold text-white">
            <Bus className="size-4" /> {l.prefixo}
          </span>
        )}
      </div>

      <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-3">
        {l ? (
          l.status === "aberta" ? (
            <div className="flex flex-col gap-2">
              <p className="flex items-center gap-2 text-sm text-slate-700">
                <Users className="size-4 text-violet-500" />
                <strong className="tabular-nums">{l.reservados}</strong> de {l.vagas} alunos reservaram
              </p>
              <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full rounded-full bg-violet-500 transition-all" style={{ width: `${Math.min(100, (l.reservados / l.vagas) * 100)}%` }} />
              </div>
              <p className="text-xs text-slate-500">
                {l.minha ? "Você liberou." : `Liberada por ${l.liberada_por ?? "outro motorista"}.`} Os alunos reservam até as {ate}; se não completar, é cancelada e todos voltam às 22:00.
              </p>
            </div>
          ) : l.status === "confirmada" ? (
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-700">
              <CheckCircle2 className="size-5 shrink-0" /> Confirmada com {l.vagas} alunos. O ônibus {l.prefixo} sai assim que todos embarcarem.
            </p>
          ) : (
            <p className="flex items-center gap-2 text-sm text-slate-600">
              <XCircle className="size-5 shrink-0 text-slate-400" /> Não completou o mínimo. Todos voltam às 22:00.
            </p>
          )
        ) : !info.pode_liberar ? (
          <p className="flex items-center gap-2 text-sm text-slate-500">
            <Clock3 className="size-4 shrink-0" /> {info.motivo}
          </p>
        ) : o ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-slate-700">
              <strong>{info.reservas_22}</strong> alunos na volta das 22:00. Se o ônibus <strong>{o.prefixo}</strong> ({o.capacidade} lugares) sair às {hora},
              os outros ônibus ficam com <strong>{o.fica}</strong> lugares.
            </p>
            <p className="rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-900">
              A volta {hora} confirma quando <strong>{o.minimo}</strong> aluno(s) reservarem. Eles reservam até as {ate}.
            </p>
            <Botao className="h-11 bg-violet-600 hover:bg-violet-700" onClick={() => void liberar()} disabled={pendente}>
              {pendente ? <Loader2 className="animate-spin" /> : <ArrowDownLeft />} Liberar volta {hora}
            </Botao>
          </div>
        ) : null}
      </div>
    </section>
  );
}
