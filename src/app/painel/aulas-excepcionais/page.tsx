import type { Metadata } from "next";
import { CalendarPlus } from "lucide-react";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { Titulo } from "@/components/ui";
import { hojeSP } from "@/lib/tempo";
import { EditorAulas, type Liberacao, type ViagemOpcao } from "./editor-aulas";

export const metadata: Metadata = { title: "Aulas Excepcionais" };

/** SEMTRANSP: sábados e domingos com transporte (sábado letivo, ENEM, provas). */
export default async function PaginaAulasExcepcionais({ searchParams }: { searchParams: Promise<{ ano?: string }> }) {
  await exigirPerfil("semtransp");
  const hoje = hojeSP();
  const anoAtual = Number(hoje.slice(0, 4));
  const pedido = Number((await searchParams).ano);
  const ano = pedido >= anoAtual - 1 && pedido <= anoAtual + 1 ? pedido : anoAtual;
  const supabase = await criarClienteServidor();
  const [{ data: liberacoes }, { data: viagens }, { data: feriados }, { data: reservas }] = await Promise.all([
    supabase.from("aulas_excepcionais").select("data, motivo, viagens, para_todos").gte("data", `${ano}-01-01`).lte("data", `${ano}-12-31`).order("data"),
    supabase
      .from("viagens_modelo")
      .select("id, cidade, nome, sentido, hora_saida")
      .eq("ativa", true)
      .eq("condicional", false)
      .in("sentido", ["ida", "volta"])
      .order("hora_saida")
      .order("nome"),
    supabase
      .from("calendario")
      .select("data, descricao")
      .is("instituicao_id", null)
      .in("tipo", ["feriado", "recesso"])
      .gte("data", `${ano}-01-01`)
      .lte("data", `${ano}-12-31`),
    // Reservas das datas que já têm viagem criada (para avisar antes de retirar).
    supabase.from("reservas").select("viagem:viagens_dia!inner(data)").eq("status", "ativa").gte("viagem.data", hoje).limit(1000),
  ]);
  const porData: Record<string, number> = {};
  for (const r of (reservas ?? []) as unknown as { viagem: { data: string } }[]) porData[r.viagem.data] = (porData[r.viagem.data] ?? 0) + 1;

  return (
    <>
      <Titulo
        icone={CalendarPlus}
        descricao="Sábados e domingos com transporte (sábado letivo, ENEM, provas). As viagens marcadas funcionam só nos dias liberados aqui; os dias normais das linhas não mudam."
      >
        Aulas Excepcionais
      </Titulo>
      <EditorAulas
        key={ano}
        ano={ano}
        anoAtual={anoAtual}
        hoje={hoje}
        liberacoes={(liberacoes ?? []) as Liberacao[]}
        viagens={(viagens ?? []) as ViagemOpcao[]}
        feriados={Object.fromEntries((feriados ?? []).map((f) => [f.data as string, f.descricao as string]))}
        reservas={porData}
      />
    </>
  );
}
