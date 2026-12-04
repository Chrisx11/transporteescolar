import { NextResponse, type NextRequest } from "next/server";
import { obterSessao } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { respostaExcel } from "@/lib/excel";
import type { Coluna, Linha } from "@/lib/relatorios";
import { formatarCpf } from "@/lib/cpf";
import { textoDosDias } from "@/lib/dias";
import { SITUACOES_ALUNO, TURNOS } from "@/lib/rotulos";
import { hojeSP } from "@/lib/tempo";
import { cidadeDoAluno, filtrarAlunos } from "@/app/painel/alunos/consulta";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const COLUNAS: Coluna[] = [
  { chave: "nome", rotulo: "Aluno", largura: 34 },
  { chave: "cpf", rotulo: "CPF", largura: 16 },
  { chave: "telefone", rotulo: "Telefone", largura: 17 },
  { chave: "email", rotulo: "E-mail", largura: 28 },
  { chave: "cidade", rotulo: "Cidade", largura: 11 },
  { chave: "instituicao", rotulo: "Instituição", largura: 22 },
  { chave: "curso", rotulo: "Curso", largura: 30 },
  { chave: "turno", rotulo: "Turno", largura: 10 },
  { chave: "periodo", rotulo: "Período", largura: 9 },
  { chave: "dias", rotulo: "Dias com transporte", largura: 22 },
  { chave: "rotas", rotulo: "Rotas liberadas", largura: 40 },
  { chave: "matricula", rotulo: "Matrícula válida até", tipo: "data", largura: 14 },
  { chave: "situacao", rotulo: "Situação", largura: 10 },
];

type A = {
  situacao: keyof typeof SITUACOES_ALUNO;
  matricula_validade: string | null;
  dias_semana: number[] | null;
  usuario: { nome: string; cpf: string; telefone: string | null; email: string | null };
  aluno_vinculos: { curso: string; periodo: string | null; turno: keyof typeof TURNOS | null; instituicao: { nome: string; cidade: string } | null }[];
  aluno_viagens: { viagem: { cidade: string; nome: string; sentido: string; hora_saida: string } | null }[];
};

/** Lista de alunos em Excel (Educação → Alunos), com a mesma busca da tela. */
export async function GET(req: NextRequest) {
  const sessao = await obterSessao();
  if (!sessao || sessao.troca_senha_obrigatoria) return NextResponse.json({ erro: "Entre novamente." }, { status: 401 });
  if (sessao.perfil !== "semeduc") return NextResponse.json({ erro: "Sem permissão." }, { status: 403 });

  const q = req.nextUrl.searchParams.get("q") ?? "";
  const situacao = req.nextUrl.searchParams.get("situacao") ?? "";
  const cidade = req.nextUrl.searchParams.get("cidade") ?? "";
  const supabase = await criarClienteServidor();
  const consulta = supabase
    .from("alunos")
    .select(
      "situacao, matricula_validade, dias_semana, usuario:usuarios!inner(nome, cpf, telefone, email), aluno_vinculos(curso, periodo, turno, instituicao:instituicoes(nome, cidade)), aluno_viagens(viagem:viagens_modelo(cidade, nome, sentido, hora_saida))",
    )
    .order("usuario(nome)")
    .limit(5000);
  const { data, error } = await filtrarAlunos(consulta, q, situacao);
  if (error) return NextResponse.json({ erro: "Não foi possível gerar o relatório." }, { status: 500 });

  const linhas: Linha[] = [];
  for (const a of (data ?? []) as unknown as A[]) {
    const viagens = a.aluno_viagens.map((r) => r.viagem).filter((v): v is NonNullable<typeof v> => !!v);
    const cid = cidadeDoAluno(
      viagens.map((v) => v.cidade),
      a.aluno_vinculos.map((v) => v.instituicao?.cidade),
    );
    if (cidade && cid !== cidade && !(cid === "Ambos" && cidade !== "Ambos")) continue;
    // Idas pelo nome da linha; voltas pelo horário (para o aluno, as do mesmo horário são uma só).
    const rotas = [
      ...new Set(
        viagens
          .sort((x, y) => x.sentido.localeCompare(y.sentido) || x.hora_saida.localeCompare(y.hora_saida))
          .map((v) => (v.sentido === "ida" ? `Ida ${v.hora_saida.slice(0, 5)} ${v.nome}` : `Volta ${v.hora_saida.slice(0, 5)}`)),
      ),
    ].join("; ");
    const base = {
      nome: a.usuario.nome,
      cpf: formatarCpf(a.usuario.cpf),
      telefone: a.usuario.telefone,
      email: a.usuario.email,
      cidade: cid,
      dias: a.dias_semana?.length ? textoDosDias(a.dias_semana) : "Todos",
      rotas,
      matricula: a.matricula_validade,
      situacao: SITUACOES_ALUNO[a.situacao] ?? a.situacao,
    };
    const vinculos = a.aluno_vinculos.length ? a.aluno_vinculos : [null];
    // Um aluno com dois cursos sai em duas linhas.
    for (const v of vinculos)
      linhas.push({
        ...base,
        instituicao: v?.instituicao?.nome ?? null,
        curso: v?.curso ?? null,
        turno: v?.turno ? (TURNOS[v.turno] ?? v.turno) : null,
        periodo: v?.periodo ?? null,
      });
  }

  const filtros = [
    q.trim() && `Busca: ${q.trim()}`,
    situacao in SITUACOES_ALUNO ? `Situação: ${SITUACOES_ALUNO[situacao as keyof typeof SITUACOES_ALUNO]}` : "Todas as situações",
    cidade && `Cidade: ${cidade}`,
  ].filter(Boolean);
  return respostaExcel({
    titulo: "Alunos",
    subtitulo: [...filtros, `Gerado em ${hojeSP().split("-").reverse().join("/")}`, `${linhas.length} linha(s)`].join(" · "),
    colunas: COLUNAS,
    linhas,
    arquivo: `alunos-${hojeSP()}.xlsx`,
  });
}
