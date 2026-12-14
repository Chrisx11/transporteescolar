import type { Metadata } from "next";
import { ArrowLeft, ArrowRight, FileSpreadsheet, GraduationCap, Trash2 } from "lucide-react";
import Link from "next/link";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { BotaoLink, Entrada, Selecao, Selo, Tabela, Titulo, Vazio } from "@/components/ui";
import { FiltroAutomatico } from "@/components/filtro-automatico";
import { Validade } from "@/components/validade";
import { formatarCpf } from "@/lib/cpf";
import { SITUACOES_ALUNO } from "@/lib/rotulos";
import { AcaoRapida } from "@/components/formulario";
import { excluirAluno } from "./acoes";
import { cidadeDoAluno, filtrarAlunos } from "./consulta";

export const metadata: Metadata = { title: "Alunos" };

const POR_PAGINA = 50;

type Linha = {
  usuario_id: string;
  situacao: keyof typeof SITUACOES_ALUNO;
  matricula_validade: string | null;
  usuario: { nome: string; cpf: string; telefone: string | null; perfil: string };
  aluno_vinculos: { curso: string; instituicao: { nome: string; cidade: string } | null }[];
  aluno_viagens: { viagem: { cidade: string } | null }[];
};

const COR_SITUACAO = { ativo: "verde", pendente: "amarelo", inativo: "cinza" } as const;
const CIDADES_FILTRO = ["Campos", "Itaperuna", "Ambos"];
const COR_CIDADE = { Campos: "azul", Itaperuna: "amarelo", Ambos: "cinza" } as const;

const cidadeDe = (a: Linha) =>
  cidadeDoAluno(
    a.aluno_viagens.map((r) => r.viagem?.cidade),
    a.aluno_vinculos.map((v) => v.instituicao?.cidade),
  );

export default async function PaginaAlunos({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; situacao?: string; cidade?: string; pagina?: string }>;
}) {
  await exigirPerfil("semeduc");
  const { q = "", situacao = "", cidade: cidadePedida = "", pagina = "1" } = await searchParams;
  const cidade = CIDADES_FILTRO.includes(cidadePedida) ? cidadePedida : "";
  const pag = Math.max(1, Number(pagina) || 1);
  const supabase = await criarClienteServidor();

  let consulta = supabase
    .from("alunos")
    .select(
      "usuario_id, situacao, matricula_validade, usuario:usuarios!inner(nome, cpf, telefone, perfil), aluno_vinculos(curso, instituicao:instituicoes(nome, cidade)), aluno_viagens(viagem:viagens_modelo(cidade))",
      { count: "exact" },
    )
    .order("usuario(nome)");
  // A cidade é calculada aqui (rotas liberadas ou instituição): com esse filtro, busca todos e pagina depois.
  consulta = cidade ? consulta.limit(5000) : consulta.range((pag - 1) * POR_PAGINA, pag * POR_PAGINA - 1);
  consulta = filtrarAlunos(consulta, q, situacao);

  const { data, count } = await consulta;
  let lista = (data ?? []) as unknown as Linha[];
  let total = count ?? 0;
  if (cidade) {
    lista = lista.filter((a) => {
      const c = cidadeDe(a);
      return c === cidade || (c === "Ambos" && cidade !== "Ambos");
    });
    total = lista.length;
    lista = lista.slice((pag - 1) * POR_PAGINA, pag * POR_PAGINA);
  }
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const link = (p: number) => `/painel/alunos?${new URLSearchParams({ q, situacao, cidade, pagina: String(p) })}`;
  const relatorio = `/api/alunos/relatorio?${new URLSearchParams({ q, situacao, cidade })}`;

  return (
    <>
      <Titulo
        icone={GraduationCap}
        descricao={`${total} aluno(s) encontrado(s)`}
        acoes={
          <>
            <a
              href={relatorio}
              download
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-inset ring-slate-200 hover:bg-slate-50"
            >
              <FileSpreadsheet className="size-4 text-emerald-600" /> Gerar relatório (Excel)
            </a>
            <BotaoLink href="/painel/alunos/novo">Novo aluno</BotaoLink>
          </>
        }
      >
        Alunos
      </Titulo>

      <FiltroAutomatico className="mb-4 flex flex-wrap gap-2" action="/painel/alunos">
        <Entrada type="search" name="q" defaultValue={q} placeholder="Buscar por nome ou CPF" className="max-w-sm" />
        <Selecao name="situacao" defaultValue={situacao} className="w-44">
          <option value="">Todas as situações</option>
          {Object.entries(SITUACOES_ALUNO).map(([v, r]) => (
            <option key={v} value={v}>
              {r}
            </option>
          ))}
        </Selecao>
        <Selecao name="cidade" defaultValue={cidade} className="w-44">
          <option value="">Todas as cidades</option>
          <option value="Campos">Campos</option>
          <option value="Itaperuna">Itaperuna</option>
          <option value="Ambos">Ambos (as duas)</option>
        </Selecao>
      </FiltroAutomatico>

      {lista.length === 0 ? (
        <Vazio icone={GraduationCap}>Nenhum aluno encontrado.</Vazio>
      ) : (
        <Tabela>
          <thead>
            <tr>
              <th>Nome</th>
              <th>CPF</th>
              <th>Instituição / curso</th>
              <th>Cidade</th>
              <th>Matrícula</th>
              <th>Situação</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {lista.map((a) => {
              const c = cidadeDe(a);
              return (
                <tr key={a.usuario_id}>
                  <td>
                    <Link href={`/painel/alunos/${a.usuario_id}`} className="font-medium text-azul-700 hover:underline">
                      {a.usuario.nome}
                    </Link>
                    {a.usuario.telefone && <p className="text-xs text-slate-500">{a.usuario.telefone}</p>}
                  </td>
                  <td className="whitespace-nowrap">{formatarCpf(a.usuario.cpf)}</td>
                  <td className="text-xs">
                    {a.aluno_vinculos.map((v, i) => (
                      <p key={i}>
                        {v.instituicao?.nome} · {v.curso}
                      </p>
                    ))}
                  </td>
                  <td>{c ? <Selo cor={COR_CIDADE[c]}>{c}</Selo> : <span className="text-xs text-slate-400">—</span>}</td>
                  <td>
                    <Validade data={a.matricula_validade} diasAviso={15} />
                  </td>
                  <td>
                    <Selo cor={COR_SITUACAO[a.situacao]}>{SITUACOES_ALUNO[a.situacao]}</Selo>
                  </td>
                  <td className="text-right">
                    {a.usuario.perfil === "aluno" && (
                      <AcaoRapida
                        acao={excluirAluno}
                        campos={{ id: a.usuario_id }}
                        rotulo="Excluir"
                        icone={<Trash2 />}
                        variante="fantasma"
                        confirmar={`Excluir ${a.usuario.nome}? O login, as reservas, as rotas e os documentos dele serão apagados. Não dá para desfazer.`}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Tabela>
      )}

      {paginas > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          {pag > 1 && (
            <BotaoLink variante="secundario" href={link(pag - 1)}>
              <ArrowLeft /> Anterior
            </BotaoLink>
          )}
          <span>
            Página {pag} de {paginas}
          </span>
          {pag < paginas && (
            <BotaoLink variante="secundario" href={link(pag + 1)}>
              Próxima <ArrowRight />
            </BotaoLink>
          )}
        </div>
      )}
    </>
  );
}
