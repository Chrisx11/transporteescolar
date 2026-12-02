import Link from "next/link";
import { AlertTriangle, ArrowRight, BadgeAlert, MapPin, Users } from "lucide-react";
import { criarClienteServidor } from "@/lib/supabase/server";
import { hojeSP, somarDias } from "@/lib/tempo";
import { CIDADES_CURTO } from "@/lib/rotulos";
import { carregarDia } from "./dia/dados";

type Vencimento = { tipo: string; quem: string; detalhe: string; validade: string | null; dias: number | null };

const HORA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

/**
 * Alertas da SEMTRANSP no painel (Fase 6): documentos da frota vencidos ou
 * vencendo e, opcionalmente, viagens de hoje e amanhã com mais reservas que lugares.
 */
/** compacto: uma linha só ("Avisos: …") que abre ao clicar (Painel do dia, para a tabela ficar mais acima). */
export async function AlertasSemtransp({ excesso = false, compacto = false }: { excesso?: boolean; compacto?: boolean }) {
  const supabase = await criarClienteServidor();
  const hoje = hojeSP();
  const [{ data }, dias, { data: modelos }, { data: naViagem }] = await Promise.all([
    supabase.rpc("vencimentos_frota"),
    excesso ? Promise.all([carregarDia(hoje), carregarDia(somarDias(hoje, 1))]) : Promise.resolve([[], []]),
    supabase.from("viagens_modelo").select("id, nome, cidade, hora_saida").eq("ativa", true).eq("condicional", false).order("cidade").order("hora_saida"),
    supabase.from("viagem_pontos").select("viagem_modelo_id, tipo"),
  ]);
  // Viagens ativas sem pontos de embarque ou de desembarque (aba "Pontos de cada viagem").
  const tem = new Set((naViagem ?? []).map((x) => `${x.viagem_modelo_id}-${x.tipo}`));
  const faltaPonto = (modelos ?? []).flatMap((m) => {
    const falta = [!tem.has(`${m.id}-embarque`) && "embarque", !tem.has(`${m.id}-desembarque`) && "desembarque"].filter(Boolean);
    return falta.length ? [{ id: m.id as string, texto: `${m.nome} ${String(m.hora_saida).slice(0, 5)} (${CIDADES_CURTO[m.cidade as "campos" | "itaperuna"]}): sem ${falta.join(" e ")}` }] : [];
  });
  const vencimentos = (data ?? []) as Vencimento[];
  const lotadas = dias
    .flat()
    .filter((v) => v.status !== "cancelada" && v.reservas > v.capacidade && new Date(v.saida_em) > new Date())
    .slice(0, 6);
  if (vencimentos.length === 0 && lotadas.length === 0 && faltaPonto.length === 0) return null;

  const situacao = (d: number | null) => (d === null ? "sem validade" : d < 0 ? `vencido há ${-d} dia(s)` : d === 0 ? "vence hoje" : `vence em ${d} dia(s)`);
  const grade = (
    <div className={compacto ? "grid gap-3 p-3 pt-0 lg:grid-cols-2" : "mb-6 grid gap-4 lg:grid-cols-2"}>
      {faltaPonto.length > 0 && (
        <section className="rounded-2xl border border-red-200 bg-red-50/60 p-4 lg:col-span-2">
          <p className="mb-1 flex items-center gap-2 font-semibold text-red-800">
            <MapPin className="size-5" /> Faltam pontos de embarque e desembarque
          </p>
          <p className="text-sm text-red-900">Nestas viagens os alunos não conseguem escolher onde embarcam ou descem ao reservar:</p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-red-900">
            {faltaPonto.slice(0, 8).map((x) => (
              <li key={x.id}>
                <Link href={`/painel/pontos?aba=viagens&viagem=${x.id}`} className="hover:underline">
                  {x.texto}
                </Link>
              </li>
            ))}
            {faltaPonto.length > 8 && <li>e mais {faltaPonto.length - 8}</li>}
          </ul>
          <Link href="/painel/pontos?aba=viagens" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-red-800 hover:underline">
            Escolher os pontos das viagens <ArrowRight className="size-3.5" />
          </Link>
        </section>
      )}
      {lotadas.length > 0 && (
        <section className="rounded-2xl border border-red-200 bg-red-50/60 p-4">
          <p className="mb-2 flex items-center gap-2 font-semibold text-red-800">
            <Users className="size-5" /> Excesso de reservas
          </p>
          <ul className="flex flex-col gap-1.5 text-sm text-red-900">
            {lotadas.map((v) => (
              <li key={v.id}>
                <Link href={`/painel/dia/${v.id}`} className="flex items-center justify-between gap-2 hover:underline">
                  <span>
                    {v.nome} · {CIDADES_CURTO[v.cidade]} · {new Date(v.saida_em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" })} às{" "}
                    {HORA.format(new Date(v.saida_em))}
                  </span>
                  <strong className="shrink-0">
                    {v.reservas} reservas / {v.capacidade} lugares
                  </strong>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-red-700">Coloque um ônibus extra na viagem e use “Realocar alunos”.</p>
        </section>
      )}
      {vencimentos.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
          <p className="mb-2 flex items-center gap-2 font-semibold text-amber-900">
            <BadgeAlert className="size-5" /> Documentos da frota
          </p>
          <ul className="flex flex-col gap-1.5 text-sm text-amber-950">
            {vencimentos.slice(0, 6).map((v, i) => (
              <li key={i} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  {v.dias !== null && v.dias < 0 && <AlertTriangle className="size-4 text-red-600" />}
                  {v.tipo} · {v.quem}
                </span>
                <span className={v.dias !== null && v.dias < 0 ? "shrink-0 font-semibold text-red-700" : "shrink-0 font-medium"}>{situacao(v.dias)}</span>
              </li>
            ))}
          </ul>
          <Link href="/painel/relatorios?r=vencimentos" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:underline">
            Ver todos ({vencimentos.length}) <ArrowRight className="size-3.5" />
          </Link>
        </section>
      )}
    </div>
  );
  if (!compacto) return grade;

  const partes = [
    faltaPonto.length > 0 && `${faltaPonto.length} viagem(ns) sem pontos`,
    lotadas.length > 0 && `${lotadas.length} com excesso de reservas`,
    vencimentos.length > 0 && `${vencimentos.length} documento(s) da frota`,
  ].filter(Boolean);
  const grave = faltaPonto.length > 0 || lotadas.length > 0 || vencimentos.some((v) => v.dias !== null && v.dias < 0);
  return (
    <details className={grave ? "group mb-3 rounded-xl border border-red-200 bg-red-50/40" : "group mb-3 rounded-xl border border-amber-200 bg-amber-50/40"}>
      <summary
        className={
          "flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden " +
          (grave ? "text-red-800" : "text-amber-900")
        }
      >
        <AlertTriangle className="size-4 shrink-0" />
        <span className="font-semibold">Avisos:</span>
        <span className="truncate">{partes.join(" · ")}</span>
        <span className="ml-auto shrink-0 text-xs font-semibold underline-offset-2 group-open:hidden hover:underline">ver</span>
        <span className="ml-auto hidden shrink-0 text-xs font-semibold group-open:inline">fechar</span>
      </summary>
      {grade}
    </details>
  );
}
