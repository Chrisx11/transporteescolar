"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowDownLeft,
  Ban,
  Bell,
  BellRing,
  Bus,
  CalendarClock,
  CheckCheck,
  CheckCircle2,
  GraduationCap,
  Inbox,
  Loader2,
  MapPin,
  Merge,
  MessageSquareText,
  Repeat2,
  ShieldCheck,
  Shuffle,
  Trash2,
  XCircle,
} from "lucide-react";
import { cx } from "@/components/ui";
import { useConfirmacao } from "@/components/confirmacao";
import { limparCaixa, marcarLido, marcarTodosLidos } from "./acoes";

export type Aviso = { id: number; evento: string; titulo: string; conteudo: string | null; criado_em: string; lida_em: string | null };

const ICONE: Record<string, { icone: typeof Bell; cor: string }> = {
  onibus_atribuido: { icone: Bus, cor: "bg-azul-50 text-azul-600" },
  onibus_alterado: { icone: Shuffle, cor: "bg-amber-50 text-amber-600" },
  viagem_cancelada: { icone: Ban, cor: "bg-red-50 text-red-600" },
  volta_2030_liberada: { icone: ArrowDownLeft, cor: "bg-violet-50 text-violet-600" },
  volta_2030_confirmada: { icone: CheckCircle2, cor: "bg-emerald-50 text-emerald-600" },
  volta_2030_cancelada: { icone: Ban, cor: "bg-slate-100 text-slate-500" },
  onibus_no_ponto: { icone: MapPin, cor: "bg-emerald-50 text-emerald-600" },
  lembrete_reserva: { icone: CalendarClock, cor: "bg-amber-50 text-amber-600" },
  matricula_vencendo: { icone: GraduationCap, cor: "bg-amber-50 text-amber-600" },
  matricula_vencida: { icone: GraduationCap, cor: "bg-red-50 text-red-600" },
  renovacao_aprovada: { icone: GraduationCap, cor: "bg-emerald-50 text-emerald-600" },
  renovacao_recusada: { icone: XCircle, cor: "bg-red-50 text-red-600" },
  mensagem_motorista: { icone: MessageSquareText, cor: "bg-azul-50 text-azul-600" },
  teste: { icone: BellRing, cor: "bg-azul-50 text-azul-600" },
  justificativa_aprovada: { icone: ShieldCheck, cor: "bg-emerald-50 text-emerald-600" },
  justificativa_recusada: { icone: XCircle, cor: "bg-red-50 text-red-600" },
  viagem_unida: { icone: Merge, cor: "bg-azul-50 text-azul-600" },
  excecao_aprovada: { icone: Repeat2, cor: "bg-emerald-50 text-emerald-600" },
  excecao_recusada: { icone: XCircle, cor: "bg-red-50 text-red-600" },
};

const QUANDO = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

type Filtro = "todas" | "nao_lidas" | "lidas";

/** Caixa de entrada do aluno: todas, não lidas e lidas; tocar marca como lida; limpar esconde tudo. */
export function CaixaEntrada({ avisos: inicial }: { avisos: Aviso[] }) {
  const router = useRouter();
  const [avisos, setAvisos] = useState(inicial);
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [aberto, setAberto] = useState<number | null>(null);
  const [pendente, iniciar] = useTransition();
  const [janela, confirmar] = useConfirmacao();

  const naoLidas = avisos.filter((a) => !a.lida_em).length;
  const lista = avisos.filter((a) => (filtro === "todas" ? true : filtro === "nao_lidas" ? !a.lida_em : !!a.lida_em));

  function abrir(a: Aviso) {
    setAberto(aberto === a.id ? null : a.id);
    if (a.lida_em) return;
    setAvisos((l) => l.map((x) => (x.id === a.id ? { ...x, lida_em: new Date().toISOString() } : x)));
    void marcarLido(a.id).then(() => router.refresh());
  }

  function lerTodas() {
    iniciar(async () => {
      const r = await marcarTodosLidos();
      if (!r.ok) return void toast.error(r.erro);
      setAvisos((l) => l.map((x) => ({ ...x, lida_em: x.lida_em ?? new Date().toISOString() })));
      toast.success("Todas marcadas como lidas.");
    });
  }

  async function limpar() {
    if (!(await confirmar("Limpar a caixa de entrada? Todas as mensagens saem daqui (lidas e não lidas)."))) return;
    iniciar(async () => {
      const r = await limparCaixa();
      if (!r.ok) return void toast.error(r.erro);
      setAvisos([]);
      toast.success("Caixa de entrada limpa.");
    });
  }

  const abas: { valor: Filtro; rotulo: string; n: number }[] = [
    { valor: "todas", rotulo: "Todas", n: avisos.length },
    { valor: "nao_lidas", rotulo: "Não lidas", n: naoLidas },
    { valor: "lidas", rotulo: "Lidas", n: avisos.length - naoLidas },
  ];

  return (
    <section className="flex flex-col gap-3 rounded-3xl bg-white p-5 shadow-suave">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-azul-50 text-azul-600">
          <Inbox className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-slate-900">Mensagens</p>
          <p className="text-sm text-slate-500">{naoLidas > 0 ? `${naoLidas} não lida${naoLidas === 1 ? "" : "s"}` : "Nenhuma mensagem nova"}</p>
        </div>
      </div>

      <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
        {abas.map((a) => (
          <button
            key={a.valor}
            type="button"
            onClick={() => setFiltro(a.valor)}
            className={cx(
              "flex-1 rounded-lg px-2 py-2 text-xs font-semibold transition-colors",
              filtro === a.valor ? "bg-white text-azul-800 shadow-sm" : "text-slate-500",
            )}
          >
            {a.rotulo} ({a.n})
          </button>
        ))}
      </div>

      {lista.length === 0 ? (
        <p className="rounded-xl bg-slate-50 px-3 py-6 text-center text-sm text-slate-500">
          {avisos.length === 0
            ? "Sua caixa de entrada está vazia. Os avisos do transporte (seu ônibus, cancelamentos, mensagens do motorista) aparecem aqui."
            : filtro === "nao_lidas"
              ? "Nenhuma mensagem não lida."
              : "Nenhuma mensagem lida."}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {lista.map((a) => {
            const { icone: Icone, cor } = ICONE[a.evento] ?? { icone: Bell, cor: "bg-slate-100 text-slate-600" };
            const lida = !!a.lida_em;
            return (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => abrir(a)}
                  className={cx("flex w-full gap-3 rounded-2xl p-3 text-left ring-1 ring-inset", lida ? "bg-white ring-slate-100" : "bg-azul-50/60 ring-azul-100")}
                >
                  <span className={cx("flex size-10 shrink-0 items-center justify-center rounded-xl", cor)}>
                    <Icone className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-2">
                      <span className={cx("text-sm text-slate-900", lida ? "font-medium" : "font-bold")}>{a.titulo}</span>
                      {!lida && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-destaque-500" aria-label="não lida" />}
                    </span>
                    {a.conteudo && <span className={cx("mt-0.5 block text-sm text-slate-600", aberto !== a.id && "line-clamp-2")}>{a.conteudo}</span>}
                    <span className="mt-1 block text-xs text-slate-400">
                      {QUANDO.format(new Date(a.criado_em))} · {lida ? "Lida" : "Não lida"}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {avisos.length > 0 && (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={pendente || naoLidas === 0}
            onClick={lerTodas}
            className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-100 text-sm font-semibold text-slate-700 active:scale-[0.98] disabled:opacity-50"
          >
            <CheckCheck className="size-4" /> Marcar lidas
          </button>
          <button
            type="button"
            disabled={pendente}
            onClick={limpar}
            className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-50 text-sm font-semibold text-red-700 active:scale-[0.98] disabled:opacity-50"
          >
            {pendente ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />} Limpar caixa
          </button>
        </div>
      )}
      {janela}
    </section>
  );
}
