"use client";

import { useActionState, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { ArrowDown, ArrowUp, GripVertical, Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import type { Estado } from "@/lib/acoes";
import { Botao, cx, Selecao, Selo } from "@/components/ui";
import { removerPontoViagem, reordenarPontosViagem } from "./acoes";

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

export type ItemLista = { id: string; nome: string; inativo: boolean };

/**
 * Lista de pontos da viagem: arraste (pela alça ou pela linha) para mudar a ordem,
 * ou use as setas. A tela muda na hora e a nova ordem é gravada em seguida.
 */
export function ListaPontosViagem({ modelo, tipo, itens }: { modelo: string; tipo: "embarque" | "desembarque"; itens: ItemLista[] }) {
  const [lista, setLista] = useState(itens);
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [salvando, iniciar] = useTransition();
  const antes = useRef<string[]>([]);

  // Quando o servidor devolve a lista (depois de salvar, adicionar ou tirar), ela vale.
  const chave = itens.map((x) => `${x.id}:${x.nome}:${x.inativo}`).join("|");
  useEffect(() => setLista(itens), [chave]); // eslint-disable-line react-hooks/exhaustive-deps

  function gravar(nova: ItemLista[], anterior: ItemLista[]) {
    if (nova.map((x) => x.id).join() === anterior.map((x) => x.id).join()) return;
    setLista(nova);
    iniciar(async () => {
      const r = await reordenarPontosViagem(modelo, tipo, nova.map((x) => x.id));
      if (r?.erro) {
        toast.error(r.erro);
        setLista(anterior);
      }
    });
  }

  function mover(de: number, para: number, base = lista) {
    const nova = [...base];
    const [x] = nova.splice(de, 1);
    nova.splice(para, 0, x);
    return nova;
  }

  return (
    <ol className={cx("divide-y divide-slate-100", salvando && "opacity-70")}>
      {lista.map((x, i) => (
        <li
          key={x.id}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", x.id);
            antes.current = lista.map((y) => y.id);
            setArrastando(x.id);
          }}
          onDragOver={(e) => {
            if (!arrastando) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            const de = lista.findIndex((y) => y.id === arrastando);
            if (de < 0 || de === i) return;
            setLista(mover(de, i));
          }}
          onDrop={(e) => e.preventDefault()}
          onDragEnd={() => {
            const porId = new Map(lista.map((y) => [y.id, y]));
            const anterior = antes.current.map((id) => porId.get(id)!).filter(Boolean);
            setArrastando(null);
            gravar(lista, anterior);
          }}
          className={cx(
            "flex cursor-grab items-center gap-2 rounded-lg py-1.5 transition-colors active:cursor-grabbing",
            x.inativo && "opacity-50",
            arrastando === x.id && "bg-azul-50 ring-1 ring-azul-200",
          )}
        >
          <GripVertical className="size-4 shrink-0 text-slate-300" aria-hidden />
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold tabular-nums text-slate-600">{i + 1}</span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800">
            {x.nome}{" "}
            {x.inativo && <Selo>inativo</Selo>}
          </span>
          <Seta titulo="Subir" desativado={i === 0 || salvando} onClick={() => gravar(mover(i, i - 1), lista)}>
            <ArrowUp />
          </Seta>
          <Seta titulo="Descer" desativado={i === lista.length - 1 || salvando} onClick={() => gravar(mover(i, i + 1), lista)}>
            <ArrowDown />
          </Seta>
          <BotaoIcone acao={removerPontoViagem} campos={{ id: x.id }} titulo="Tirar desta viagem" perigo>
            <X />
          </BotaoIcone>
        </li>
      ))}
    </ol>
  );
}

function Seta({ children, titulo, desativado, onClick }: { children: ReactNode; titulo: string; desativado?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={titulo}
      aria-label={titulo}
      disabled={desativado}
      onClick={onClick}
      className="inline-flex size-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30 [&_svg]:size-4"
    >
      {children}
    </button>
  );
}
