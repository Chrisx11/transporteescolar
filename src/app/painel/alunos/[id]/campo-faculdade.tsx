"use client";

import { useEffect, useRef, useState } from "react";
import { Campo, Entrada, Selecao } from "@/components/ui";

/** Escolher a faculdade do curso, ou cadastrar uma nova ali mesmo (nome e cidade). */
export function CampoFaculdade({ instituicoes }: { instituicoes: { id: string; nome: string; cidadeNome: string }[] }) {
  const [valor, setValor] = useState("");
  const nova = valor === "nova";
  // Depois de salvar, o formulário é limpo: volta para "Escolha…".
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    const limpar = () => setValor("");
    form?.addEventListener("reset", limpar);
    return () => form?.removeEventListener("reset", limpar);
  }, []);
  return (
    <>
      <span ref={ref} hidden />
      <Campo rotulo="Faculdade" className="sm:col-span-2">
        <Selecao name="instituicao_id" required value={valor} onChange={(e) => setValor(e.target.value)}>
          <option value="" disabled>
            Escolha…
          </option>
          {instituicoes.map((i) => (
            <option key={i.id} value={i.id}>
              {i.nome} ({i.cidadeNome})
            </option>
          ))}
          <option value="nova">+ Nova instituição…</option>
        </Selecao>
      </Campo>
      {nova && (
        <div className="grid gap-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-100 sm:col-span-4 sm:grid-cols-[2fr_1fr]">
          <Campo rotulo="Nome da nova instituição">
            <Entrada name="nova_nome" required placeholder="Ex.: UNIVERSO" autoFocus />
          </Campo>
          <Campo rotulo="Cidade">
            <Selecao name="nova_cidade" required defaultValue="">
              <option value="" disabled>
                Escolha…
              </option>
              <option value="campos">Campos dos Goytacazes</option>
              <option value="itaperuna">Itaperuna</option>
            </Selecao>
          </Campo>
          <p className="text-xs text-slate-500 sm:col-span-2">
            Ela fica cadastrada em Instituições (dá para completar o endereço e o calendário lá).
          </p>
        </div>
      )}
    </>
  );
}
