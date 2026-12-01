"use client";

import { useActionState, useEffect, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import type { Estado } from "@/lib/acoes";
import { Botao, cx, Selecao } from "@/components/ui";

type Acao = (estado: Estado, fd: FormData) => Promise<Estado>;

function useAvisos(estado: Estado) {
  useEffect(() => {
    if (estado?.erro) toast.error(estado.erro);
    else if (estado?.ok && estado.ok !== "Salvo com sucesso.") toast.success(estado.ok);
  }, [estado]);
}

function Icone({ children, titulo, perigo, desativado }: { children: ReactNode; titulo: string; perigo?: boolean; desativado?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      title={titulo}
      aria-label={titulo}
      disabled={pending || desativado}
      className={cx(
        "inline-flex size-8 items-center justify-center rounded-lg text-slate-500 transition-colors disabled:cursor-not-allowed disabled:opacity-30 [&_svg]:size-4",
        perigo ? "hover:bg-red-50 hover:text-red-600" : "hover:bg-slate-100 hover:text-slate-900",
      )}
    >
      {pending ? <Loader2 className="animate-spin" /> : children}
    </button>
  );
}

/** Botão só com ícone (subir, descer, tirar) que envia um formulário. */
export function BotaoIcone({
  acao,
  campos,
  titulo,
  perigo,
  desativado,
  children,
}: {
  acao: Acao;
  campos: Record<string, string>;
  titulo: string;
  perigo?: boolean;
  desativado?: boolean;
  children: ReactNode;
}) {
  const [estado, despachar] = useActionState(acao, null);
  useAvisos(estado);
  return (
    <form action={despachar} className="inline-flex">
      {Object.entries(campos).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Icone titulo={titulo} perigo={perigo} desativado={desativado}>
        {children}
      </Icone>
    </form>
  );
}

function Enviar({ children, variante = "secundario" }: { children: ReactNode; variante?: "secundario" | "link" }) {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" variante={variante} disabled={pending} className={variante === "link" ? "text-xs" : "h-10 shrink-0"}>
      {pending ? <Loader2 className="animate-spin" /> : children}
    </Botao>
  );
}

/** Escolher um ponto (ainda fora da lista) e colocá-lo no fim; ou colocar todos os que faltam de uma vez. */
export function AdicionarPonto({
  acao,
  modelo,
  tipo,
  opcoes,
}: {
  acao: Acao;
  modelo: string;
  tipo: "embarque" | "desembarque";
  opcoes: { id: string; nome: string }[];
}) {
  const [estado, despachar] = useActionState(acao, null);
  useAvisos(estado);
  if (opcoes.length === 0) return null;
  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <form action={despachar} className="flex gap-2">
        <input type="hidden" name="viagem_modelo_id" value={modelo} />
        <input type="hidden" name="tipo" value={tipo} />
        <Selecao name="ponto_id" defaultValue="" required className="min-w-0 flex-1">
          <option value="" disabled>
            Escolha um ponto para colocar no fim…
          </option>
          {opcoes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
            </option>
          ))}
        </Selecao>
        <Enviar>
          <Plus /> Adicionar
        </Enviar>
      </form>
      {opcoes.length > 1 && (
        <form action={despachar} className="self-start">
          <input type="hidden" name="viagem_modelo_id" value={modelo} />
          <input type="hidden" name="tipo" value={tipo} />
          {opcoes.map((p) => (
            <input key={p.id} type="hidden" name="ponto_id" value={p.id} />
          ))}
          <Enviar variante="link">Adicionar todos os {opcoes.length} que faltam</Enviar>
        </form>
      )}
    </div>
  );
}
