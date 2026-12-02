"use client";

import { useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { cx } from "@/components/ui";

/**
 * Linha da tabela do Painel do dia: clicar abre uma janela com os detalhes e as
 * ações da viagem (em vez de abrir a linha para baixo). A janela continua aberta
 * quando a página atualiza (tempo real ou depois de salvar).
 */
export function LinhaDialogo({
  linha,
  titulo,
  classeLinha,
  classeBotao,
  children,
}: {
  linha: ReactNode;
  titulo: ReactNode;
  classeLinha?: string;
  classeBotao?: string;
  children: ReactNode;
}) {
  const [aberta, setAberta] = useState(false);

  useEffect(() => {
    if (!aberta) return;
    const tecla = (e: KeyboardEvent) => {
      // Esc fecha, a não ser que outra janela (confirmação) esteja por cima.
      if (e.key === "Escape" && !document.querySelector("[role=alertdialog]")) setAberta(false);
    };
    window.addEventListener("keydown", tecla);
    const rolagem = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", tecla);
      document.body.style.overflow = rolagem;
    };
  }, [aberta]);

  return (
    <div className={classeLinha}>
      <button type="button" onClick={() => setAberta(true)} className={cx("w-full text-left", classeBotao)}>
        {linha}
      </button>
      {aberta && (
        <div
          className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:p-8"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAberta(false);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="relative w-full max-w-3xl rounded-3xl bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center gap-3 rounded-t-3xl border-b border-slate-200 bg-white px-5 py-4">
              <div className="min-w-0 flex-1">{titulo}</div>
              <button
                type="button"
                onClick={() => setAberta(false)}
                className="flex size-9 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Fechar"
              >
                <X className="size-5" />
              </button>
            </div>
            {children}
          </div>
        </div>
      )}
    </div>
  );
}
