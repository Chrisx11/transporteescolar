"use client";

import { useRouter } from "next/navigation";
import type { PrefetchOptions } from "next/dist/shared/lib/app-router-context.shared-runtime";

/**
 * Carrega a página inteira assim que o mouse passa (ou o dedo encosta) no link,
 * para o clique abrir na hora. O que foi carregado vale por 30 s
 * (`staleTimes.static` no next.config); depois disso o clique busca de novo.
 */
export function usePrefetchAoPassar(href: string) {
  const router = useRouter();
  const carregar = () => router.prefetch(href, { kind: "full" } as unknown as PrefetchOptions);
  return { onMouseEnter: carregar, onPointerDown: carregar, onFocus: carregar };
}
