"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDownLeft, ArrowLeft, Clock3, Loader2, MapPin, Repeat2 } from "lucide-react";
import { Botao, cx } from "@/components/ui";
import { trocarVoltaTardia } from "../acoes";

export type OpcaoTroca = {
  viagem_dia_id: string;
  nome: string;
  saida_em: string;
  ponto_id: string;
  ponto_nome: string;
  ordem: number;
  vagas: number;
  ate: string;
};

const HORA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

export function TelaTrocarVolta({ opcoes, saidaAtual }: { opcoes: OpcaoTroca[]; saidaAtual: string | null }) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();

  // Um grupo por horário (as linhas daquele horário juntas); em cada um, os pontos sem repetir.
  const horarios = useMemo(() => {
    const mapa = new Map<string, { saida: string; viagens: Set<string>; vagas: Map<string, number>; pontos: Map<string, { nome: string; ordem: number }> }>();
    for (const o of opcoes) {
      const g = mapa.get(o.saida_em) ?? { saida: o.saida_em, viagens: new Set(), vagas: new Map(), pontos: new Map() };
      g.viagens.add(o.viagem_dia_id);
      g.vagas.set(o.viagem_dia_id, o.vagas);
      if (!g.pontos.has(o.ponto_id)) g.pontos.set(o.ponto_id, { nome: o.ponto_nome, ordem: o.ordem });
      mapa.set(o.saida_em, g);
    }
    return [...mapa.values()]
      .sort((a, b) => a.saida.localeCompare(b.saida))
      .map((g) => ({
        saida: g.saida,
        viagens: [...g.viagens],
        vagas: [...g.vagas.values()].reduce((s, n) => s + n, 0),
        pontos: [...g.pontos.entries()].map(([id, p]) => ({ id, ...p })).sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome)),
      }));
  }, [opcoes]);

  const [saida, setSaida] = useState<string | null>(horarios.length === 1 ? horarios[0].saida : null);
  const [ponto, setPonto] = useState<string | null>(null);
  const escolhido = horarios.find((h) => h.saida === saida);
  const ate = opcoes[0]?.ate;

  function trocar() {
    if (!escolhido || !ponto) return;
    iniciar(async () => {
      const r = await trocarVoltaTardia(escolhido.viagens, ponto);
      if (!r.ok) {
        toast.error(r.erro);
        router.refresh();
        return;
      }
      toast.success(`Volta trocada: você volta às ${HORA.format(new Date(r.saida_em))}${r.prefixo ? ` no ônibus ${r.prefixo}` : ""}.`);
      router.push("/app");
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-elevada">
        <Link href="/app" className="flex size-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100" aria-label="Voltar">
          <ArrowLeft className="size-5" />
        </Link>
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">Hoje</p>
          <p className="font-semibold text-slate-900">Trocar a volta</p>
        </div>
      </div>

      {horarios.length === 0 ? (
        <p className="rounded-2xl bg-white p-5 text-sm text-slate-600 shadow-suave">
          Agora não há volta mais tarde com vaga para trocar. A troca vale depois do prazo de reserva, até 30 minutos antes da saída da sua volta.
          {saidaAtual ? ` Você continua na volta das ${HORA.format(new Date(saidaAtual))}.` : ""}
        </p>
      ) : (
        <>
          <p className="rounded-2xl bg-azul-50 px-4 py-3 text-sm text-azul-900">
            Vai ficar até mais tarde? Troque{saidaAtual ? ` a sua volta das ${HORA.format(new Date(saidaAtual))}` : " a sua volta"} por uma mais tarde, se tiver
            vaga{ate ? `. Dá para trocar até as ${HORA.format(new Date(ate))}` : ""}.
          </p>

          <div className="flex flex-col gap-2 rounded-3xl bg-white p-5 shadow-suave">
            <p className="text-sm font-semibold text-slate-800">Nova volta</p>
            {horarios.map((h) => (
              <button
                key={h.saida}
                type="button"
                disabled={h.vagas === 0}
                onClick={() => {
                  setSaida(h.saida);
                  setPonto(null);
                }}
                className={cx(
                  "flex items-center gap-3 rounded-xl px-3 py-3 text-left ring-1 ring-inset transition-colors disabled:opacity-50",
                  saida === h.saida ? "bg-emerald-50 ring-2 ring-emerald-500" : "bg-white ring-slate-200",
                )}
              >
                <span className="flex size-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                  <ArrowDownLeft className="size-5" />
                </span>
                <span className="flex-1">
                  <span className="flex items-center gap-1.5 text-lg font-bold tabular-nums text-slate-900">
                    <Clock3 className="size-4 text-slate-300" /> Volta {HORA.format(new Date(h.saida))}
                  </span>
                  <span className="block text-xs text-slate-500">{h.vagas > 0 ? `${h.vagas} vaga${h.vagas === 1 ? "" : "s"}` : "Sem vaga"}</span>
                </span>
              </button>
            ))}
          </div>

          {escolhido && (
            <div className="flex flex-col gap-2 rounded-3xl bg-white p-5 shadow-suave">
              <p className="text-sm font-semibold text-slate-800">Onde vai embarcar?</p>
              {escolhido.pontos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPonto(p.id)}
                  className={cx(
                    "flex items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm ring-1 ring-inset",
                    ponto === p.id ? "bg-emerald-50 font-semibold text-emerald-900 ring-2 ring-emerald-500" : "bg-white text-slate-700 ring-slate-200",
                  )}
                >
                  <MapPin className="size-4 shrink-0 text-slate-400" /> {p.nome}
                </button>
              ))}
            </div>
          )}

          <Botao className="h-14 w-full text-base" disabled={!escolhido || !ponto || pendente} onClick={trocar}>
            {pendente ? <Loader2 className="animate-spin" /> : <Repeat2 />} {escolhido ? `Trocar para a volta das ${HORA.format(new Date(escolhido.saida))}` : "Escolha a nova volta"}
          </Botao>
        </>
      )}
    </div>
  );
}
