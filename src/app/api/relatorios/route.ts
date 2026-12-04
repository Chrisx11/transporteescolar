import { NextResponse, type NextRequest } from "next/server";
import { obterSessao } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { RELATORIOS, descreverFiltros, lerFiltros } from "@/lib/relatorios";
import { respostaExcel } from "@/lib/excel";
import { hojeSP } from "@/lib/tempo";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Baixa o relatório em Excel (.xlsx), com os mesmos filtros da tela. */
export async function GET(req: NextRequest) {
  const sessao = await obterSessao();
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const rel = RELATORIOS.find((r) => r.chave === sp.r);
  if (!sessao || sessao.troca_senha_obrigatoria) return NextResponse.json({ erro: "Entre novamente." }, { status: 401 });
  if (!rel || rel.perfil !== sessao.perfil) return NextResponse.json({ erro: "Relatório não encontrado." }, { status: 404 });

  const filtros = lerFiltros(sp);
  const supabase = await criarClienteServidor();
  let instituicaoNome: string | undefined;
  if (filtros.instituicao) {
    const { data } = await supabase.from("instituicoes").select("nome").eq("id", filtros.instituicao).maybeSingle();
    instituicaoNome = data?.nome;
  }
  let linhas;
  try {
    linhas = await rel.carregar(supabase, filtros);
  } catch {
    return NextResponse.json({ erro: "Não foi possível gerar o relatório." }, { status: 500 });
  }

  return respostaExcel({
    titulo: rel.titulo,
    subtitulo: [descreverFiltros(rel, filtros, instituicaoNome), `Gerado em ${hojeSP().split("-").reverse().join("/")}`, `${linhas.length} linha(s)`]
      .filter(Boolean)
      .join(" · "),
    colunas: rel.colunas,
    linhas,
    totais: rel.totais && linhas.length ? rel.totais(linhas) : undefined,
    arquivo: `relatorio-${rel.chave}-${hojeSP()}.xlsx`,
  });
}
