"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { cx } from "@/components/ui";

const ESPERA_TEXTO = 300;
const ESPERA_DATA = 600;

/** Enquanto a data é digitada o navegador já informa anos como 0002: só vale com o ano completo. */
function dataIncompleta(form: HTMLFormElement) {
  return [...form.querySelectorAll<HTMLInputElement>('input[type="date"]')].some((i) => i.validity.badInput || (i.value !== "" && i.value < "2000"));
}

/**
 * Filtros e busca de uma lista, sem botão: a lista muda enquanto se digita ou ao escolher uma opção.
 * Os campos vão para o endereço (?q=...), como num formulário comum, e a página do servidor filtra.
 */
export function FiltroAutomatico({ action, className, children }: { action: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  const endereco = useSearchParams().toString();
  const [carregando, iniciar] = useTransition();
  const [versao, setVersao] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Endereços pedidos por este filtro; qualquer outro veio de um link (aba, "voltar" etc.).
  const pedidos = useRef(new Set([endereco]));
  const ultimo = useRef(endereco);

  function parar() {
    if (espera.current) clearTimeout(espera.current);
    espera.current = null;
  }

  useEffect(() => parar, []);

  useEffect(() => {
    if (pedidos.current.has(endereco)) {
      if (endereco === ultimo.current) pedidos.current = new Set([endereco]);
      return;
    }
    // Mudou por fora: remonta os campos para mostrarem os valores da página nova.
    parar();
    pedidos.current = new Set([endereco]);
    ultimo.current = endereco;
    setVersao((v) => v + 1);
  }, [endereco]);

  function aplicar() {
    parar();
    if (!form.current || dataIncompleta(form.current)) return;
    const campos = new URLSearchParams();
    new FormData(form.current).forEach((v, k) => campos.append(k, String(v).trim()));
    const novo = campos.toString();
    if (novo === ultimo.current) return;
    ultimo.current = novo;
    pedidos.current.add(novo);
    iniciar(() => router.replace(`${action}?${novo}`, { scroll: false }));
  }

  return (
    <form
      key={versao}
      ref={form}
      action={action}
      role="search"
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        aplicar();
      }}
      onChange={(e) => {
        const alvo = e.target as unknown as HTMLInputElement | HTMLSelectElement;
        parar();
        if (alvo instanceof HTMLSelectElement) aplicar();
        else espera.current = setTimeout(aplicar, alvo.type === "date" ? ESPERA_DATA : ESPERA_TEXTO);
      }}
    >
      {children}
      <span role="status" className="inline-flex h-10 w-5 shrink-0 items-center">
        <Loader2 className={cx("size-4 animate-spin text-azul-600 transition-opacity", carregando ? "opacity-100" : "opacity-0")} aria-hidden />
        <span className="sr-only">{carregando ? "Buscando" : ""}</span>
      </span>
    </form>
  );
}
