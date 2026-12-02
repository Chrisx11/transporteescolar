"use client";

import { useActionState, useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { Estado } from "@/lib/acoes";
import { marcarAdiantar } from "./acoes";

/** Caixa "Permissão para adiantar rota" (volta 20:30): marcar já salva. */
export function CaixaAdiantar({
  viagem,
  marcada,
  bloqueada,
  nome,
}: {
  viagem: string;
  marcada: boolean;
  bloqueada?: string;
  /** Versão curta (faixa do topo do painel): só o nome da linha. */
  nome?: string;
}) {
  const [estado, despachar, pendente] = useActionState<Estado, FormData>(marcarAdiantar, null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (estado?.erro) toast.error(estado.erro);
    else if (estado?.ok) toast.success(estado.ok);
  }, [estado]);

  if (nome) {
    return (
      <form ref={form} action={despachar}>
        <input type="hidden" name="id" value={viagem} />
        <input type="hidden" name="marcar" value={marcada ? "nao" : "sim"} />
        <label
          className={
            "flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm ring-1 ring-inset " +
            (marcada ? "bg-violet-600 font-semibold text-white ring-violet-600" : "bg-white text-violet-950 ring-violet-200 hover:bg-violet-100") +
            (bloqueada ? " cursor-not-allowed opacity-70" : "")
          }
          title={bloqueada}
        >
          <input
            type="checkbox"
            checked={marcada}
            disabled={pendente || !!bloqueada}
            onChange={() => form.current?.requestSubmit()}
            className="size-4 accent-violet-300"
          />
          {nome} {pendente && <Loader2 className="size-3.5 animate-spin" />}
        </label>
      </form>
    );
  }

  return (
    <form ref={form} action={despachar} className="rounded-xl bg-violet-50 px-3 py-2.5 ring-1 ring-violet-100">
      <input type="hidden" name="id" value={viagem} />
      <input type="hidden" name="marcar" value={marcada ? "nao" : "sim"} />
      <label className="flex cursor-pointer items-start gap-2 text-sm text-violet-950">
        <input
          type="checkbox"
          checked={marcada}
          disabled={pendente || !!bloqueada}
          onChange={() => form.current?.requestSubmit()}
          className="mt-0.5 size-4 accent-violet-600"
        />
        <span>
          <strong>Permissão para adiantar rota</strong> {pendente && <Loader2 className="inline size-3.5 animate-spin" />}
          <span className="block text-xs text-violet-800/80">
            {bloqueada ??
              "O motorista desta linha poderá liberar a volta das 20:30 (no lugar das 22:00). Uma linha por dia: marcar aqui tira das outras."}
          </span>
        </span>
      </label>
    </form>
  );
}
