"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { criarClienteNavegador } from "@/lib/supabase/client";
import { cx } from "@/components/ui";

/**
 * Atualiza a página sozinha quando reservas, viagens ou escala **da data mostrada**
 * mudam (Supabase Realtime). Mudanças de outros dias não recarregam a página; as
 * mudanças em sequência são agrupadas; com a aba escondida, espera ela voltar.
 */
export function TempoReal({
  data,
  hoje,
  viagens,
  liberacao,
}: {
  data: string;
  /** Embarques só acontecem hoje: nos outros dias não precisa ouvir. */
  hoje: boolean;
  viagens: string[];
  liberacao: string | null;
}) {
  const router = useRouter();
  const [conectado, setConectado] = useState(false);
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendente = useRef(false);
  // Chave estável: só refaz a inscrição quando muda a data ou a lista de viagens.
  const chave = `${data}|${hoje}|${liberacao ?? ""}|${[...viagens].sort().join(",")}`;

  useEffect(() => {
    const [d, h, lib, lista] = chave.split("|");
    const ids = lista ? lista.split(",") : [];
    const supabase = criarClienteNavegador();
    let canal: ReturnType<typeof supabase.channel> | null = null;
    let ativo = true;

    const recarregar = () => {
      if (document.visibilityState !== "visible") {
        pendente.current = true;
        return;
      }
      if (espera.current) clearTimeout(espera.current);
      espera.current = setTimeout(() => router.refresh(), 800);
    };
    const aoVoltar = () => {
      if (document.visibilityState === "visible" && pendente.current) {
        pendente.current = false;
        router.refresh();
      }
    };
    document.addEventListener("visibilitychange", aoVoltar);

    (async () => {
      // O tempo real precisa da sessão do usuário: sem ela, as permissões do
      // banco (RLS) escondem os eventos e o painel nunca atualiza.
      const { data: sessao } = await supabase.auth.getSession();
      if (sessao.session) supabase.realtime.setAuth(sessao.session.access_token);
      if (!ativo) return;
      let c = supabase
        .channel(`painel-do-dia-${d}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "viagens_dia", filter: `data=eq.${d}` }, recarregar)
        .on("postgres_changes", { event: "*", schema: "public", table: "liberacoes_2030", filter: `data=eq.${d}` }, recarregar);
      if (ids.length > 0 && ids.length <= 100) {
        const emIds = `viagem_dia_id=in.(${ids.join(",")})`;
        c = c
          .on("postgres_changes", { event: "*", schema: "public", table: "reservas", filter: emIds }, recarregar)
          .on("postgres_changes", { event: "*", schema: "public", table: "viagem_dia_onibus", filter: emIds }, recarregar);
      } else if (ids.length > 100) {
        c = c
          .on("postgres_changes", { event: "*", schema: "public", table: "reservas" }, recarregar)
          .on("postgres_changes", { event: "*", schema: "public", table: "viagem_dia_onibus" }, recarregar);
      }
      if (h === "true") c = c.on("postgres_changes", { event: "INSERT", schema: "public", table: "embarques" }, recarregar);
      // Volta 20:30 de Itaperuna: reservas antes de confirmar.
      if (lib) c = c.on("postgres_changes", { event: "*", schema: "public", table: "reservas_2030", filter: `liberacao_id=eq.${lib}` }, recarregar);
      canal = c.subscribe((status) => setConectado(status === "SUBSCRIBED"));
    })();

    return () => {
      ativo = false;
      document.removeEventListener("visibilitychange", aoVoltar);
      if (espera.current) clearTimeout(espera.current);
      if (canal) void supabase.removeChannel(canal);
    };
  }, [chave, router]);

  return (
    <span
      className={cx(
        "inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset",
        conectado ? "bg-emerald-50 text-emerald-700 ring-emerald-600/15" : "bg-slate-100 text-slate-500 ring-slate-500/15",
      )}
      title={conectado ? "O painel atualiza sozinho quando algo muda" : "Conectando à atualização automática…"}
    >
      <span className="relative flex size-2">
        {conectado && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />}
        <span className={cx("relative inline-flex size-2 rounded-full", conectado ? "bg-emerald-500" : "bg-slate-400")} />
      </span>
      {conectado ? "Ao vivo" : "Conectando…"}
    </span>
  );
}
