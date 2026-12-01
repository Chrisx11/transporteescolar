import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDown, ArrowUp, Copy, MapPin, Pencil, Plus, Route, Trash2, X } from "lucide-react";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { AcaoRapida, BotaoEnviar, Formulario } from "@/components/formulario";
import { BotaoLink, Campo, Cartao, cx, Entrada, LinkAcao, Selecao, Selo, Tabela, Titulo, Vazio } from "@/components/ui";
import { CIDADES_CURTO, type Cidade } from "@/lib/rotulos";
import { adicionarPontoViagem, copiarPontosViagem, excluirPonto, moverPontoViagem, removerPontoViagem, salvarPonto } from "./acoes";
import { AdicionarPonto, BotaoIcone } from "./controles";

export const metadata: Metadata = { title: "Pontos de embarque" };

type Ponto = { id: string; nome: string; cidade: Cidade; endereco: string | null; lat: number | null; lng: number | null; ativo: boolean };
type Modelo = { id: string; nome: string; cidade: "campos" | "itaperuna"; sentido: "ida" | "volta"; hora_saida: string; ativa: boolean };
type NaViagem = { id: string; viagem_modelo_id: string; ponto_id: string; tipo: "embarque" | "desembarque"; ordem: number };

const ORDEM_CIDADE: Cidade[] = ["italva", "campos", "itaperuna"];
const hora = (h: string) => h.slice(0, 5);

export default async function PaginaPontos({ searchParams }: { searchParams: Promise<{ editar?: string; aba?: string; viagem?: string }> }) {
  await exigirPerfil("semtransp");
  const { editar, aba, viagem } = await searchParams;
  const supabase = await criarClienteServidor();
  const [{ data: p }, { data: m }, { data: vp }] = await Promise.all([
    supabase.from("pontos").select("id, nome, cidade, endereco, lat, lng, ativo").order("nome"),
    supabase.from("viagens_modelo").select("id, nome, cidade, sentido, hora_saida, ativa").order("cidade").order("sentido").order("hora_saida"),
    supabase.from("viagem_pontos").select("id, viagem_modelo_id, ponto_id, tipo, ordem").order("ordem"),
  ]);
  const pontos = (p ?? []) as Ponto[];
  const modelos = (m ?? []) as Modelo[];
  const naViagem = (vp ?? []) as NaViagem[];
  const emViagens = (id: string) => new Set(naViagem.filter((x) => x.ponto_id === id).map((x) => x.viagem_modelo_id)).size;

  const deViagens = aba === "viagens" || !!viagem;
  const abas = (
    <div className="mb-6 inline-flex rounded-xl bg-slate-100 p-1 text-sm font-semibold">
      {[
        { chave: false, rotulo: "Cadastro de pontos", href: "/painel/pontos", icone: MapPin },
        { chave: true, rotulo: "Pontos de cada viagem", href: "/painel/pontos?aba=viagens", icone: Route },
      ].map(({ chave, rotulo, href, icone: I }) => (
        <Link
          key={rotulo}
          href={href}
          className={cx(
            "flex items-center gap-2 rounded-lg px-4 py-2 transition-colors",
            deViagens === chave ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800",
          )}
        >
          <I className="size-4" /> {rotulo}
        </Link>
      ))}
    </div>
  );

  return (
    <>
      <Titulo
        icone={MapPin}
        descricao="Cadastre os pontos uma vez só e depois escolha, em cada viagem, quais são de embarque e de desembarque, na ordem da rota."
      >
        Pontos de embarque
      </Titulo>
      {abas}
      {deViagens ? (
        <PontosDasViagens modelos={modelos} pontos={pontos} naViagem={naViagem} selecionada={viagem} />
      ) : (
        <Cadastro pontos={pontos} atual={pontos.find((x) => x.id === editar)} emViagens={emViagens} />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Aba 1: cadastro geral
// ---------------------------------------------------------------------------
function Cadastro({ pontos, atual, emViagens }: { pontos: Ponto[]; atual?: Ponto; emViagens: (id: string) => number }) {
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1fr_340px]">
      <div className="flex flex-col gap-6">
        {ORDEM_CIDADE.map((cidade) => {
          const daCidade = pontos.filter((x) => x.cidade === cidade);
          return (
            <div key={cidade}>
              <h2 className="mb-1 font-semibold">Pontos em {CIDADES_CURTO[cidade]}</h2>
              <p className="mb-2 text-xs text-slate-500">
                {cidade === "italva" ? "Embarque das idas e desembarque das voltas." : "Desembarque das idas e embarque das voltas."}
              </p>
              {daCidade.length === 0 ? (
                <Vazio icone={MapPin}>Nenhum ponto em {CIDADES_CURTO[cidade]}.</Vazio>
              ) : (
                <Tabela>
                  <thead>
                    <tr>
                      <th>Nome</th>
                      <th>Endereço</th>
                      <th>Viagens</th>
                      <th>Mapa</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {daCidade.map((x) => {
                      const n = emViagens(x.id);
                      return (
                        <tr key={x.id} className={x.ativo ? "" : "opacity-50"}>
                          <td className="font-medium">
                            {x.nome} {!x.ativo && <Selo>inativo</Selo>}
                          </td>
                          <td>{x.endereco}</td>
                          <td className="whitespace-nowrap text-xs">
                            {n ? <span className="text-slate-600">em {n} viagem{n > 1 ? "s" : ""}</span> : <Selo cor="amarelo">em nenhuma</Selo>}
                          </td>
                          <td>
                            {x.lat != null && x.lng != null ? (
                              <a className="text-sm text-azul-700 hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${x.lat},${x.lng}`}>
                                Ver
                              </a>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                          <td>
                            <div className="flex items-start gap-2">
                              <LinkAcao icone={Pencil} href={`/painel/pontos?editar=${x.id}`}>
                                Editar
                              </LinkAcao>
                              <AcaoRapida
                                acao={excluirPonto}
                                campos={{ id: x.id }}
                                rotulo="Excluir"
                                icone={<Trash2 />}
                                confirmar={`Excluir o ponto "${x.nome}"? Ele sai de todas as viagens. Se já estiver em uso, prefira desativar.`}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Tabela>
              )}
            </div>
          );
        })}
      </div>

      <Cartao
        icone={atual ? Pencil : Plus}
        titulo={atual ? "Editar ponto" : "Novo ponto"}
        acoes={
          atual && (
            <BotaoLink variante="link" href="/painel/pontos">
              Cancelar
            </BotaoLink>
          )
        }
      >
        <Formulario key={atual?.id ?? "novo"} acao={salvarPonto} limpar={!atual}>
          {atual && <input type="hidden" name="id" value={atual.id} />}
          <Campo rotulo="Nome">
            <Entrada name="nome" defaultValue={atual?.nome} required placeholder="Ex.: Praça da Matriz" />
          </Campo>
          <Campo rotulo="Cidade" ajuda={atual ? "Se mudar a cidade, o ponto sai das viagens em que está." : undefined}>
            <Selecao name="cidade" defaultValue={atual?.cidade ?? ""} required>
              <option value="" disabled>
                — escolha —
              </option>
              {ORDEM_CIDADE.map((c) => (
                <option key={c} value={c}>
                  {CIDADES_CURTO[c]}
                </option>
              ))}
            </Selecao>
          </Campo>
          <Campo rotulo="Endereço">
            <Entrada name="endereco" defaultValue={atual?.endereco ?? ""} />
          </Campo>
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo="Latitude (opcional)">
              <Entrada name="lat" inputMode="decimal" defaultValue={atual?.lat ?? ""} placeholder="-21.42" />
            </Campo>
            <Campo rotulo="Longitude (opcional)">
              <Entrada name="lng" inputMode="decimal" defaultValue={atual?.lng ?? ""} placeholder="-41.69" />
            </Campo>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="ativo" defaultChecked={atual?.ativo ?? true} className="size-4 accent-azul-600" />
            Ponto ativo
          </label>
          <BotaoEnviar>{atual ? "Salvar alterações" : "Cadastrar ponto"}</BotaoEnviar>
        </Formulario>
      </Cartao>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Aba 2: pontos de cada viagem
// ---------------------------------------------------------------------------
function PontosDasViagens({ modelos, pontos, naViagem, selecionada }: { modelos: Modelo[]; pontos: Ponto[]; naViagem: NaViagem[]; selecionada?: string }) {
  const atual = modelos.find((x) => x.id === selecionada) ?? modelos.find((x) => x.ativa) ?? modelos[0];
  if (!atual) return <Vazio icone={Route}>Nenhuma viagem modelo cadastrada.</Vazio>;
  const conta = (id: string, tipo: string) => naViagem.filter((x) => x.viagem_modelo_id === id && x.tipo === tipo).length;

  const grupos: { titulo: string; lista: Modelo[] }[] = (["campos", "itaperuna"] as const).flatMap((c) =>
    (["ida", "volta"] as const).map((s) => ({
      titulo: `${s === "ida" ? "Ida" : "Volta"} · ${s === "ida" ? `Italva x ${CIDADES_CURTO[c]}` : `${CIDADES_CURTO[c]} x Italva`}`,
      lista: modelos.filter((x) => x.cidade === c && x.sentido === s),
    })),
  );
  const parecidas = modelos.filter((x) => x.id !== atual.id && x.cidade === atual.cidade && x.sentido === atual.sentido && conta(x.id, "embarque") + conta(x.id, "desembarque") > 0);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[300px_1fr]">
      <nav className="flex flex-col gap-4 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-suave">
        {grupos.map(({ titulo, lista }) =>
          lista.length === 0 ? null : (
            <div key={titulo}>
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{titulo}</p>
              {lista.map((x) => {
                const e = conta(x.id, "embarque");
                const d = conta(x.id, "desembarque");
                return (
                  <Link
                    key={x.id}
                    href={`/painel/pontos?aba=viagens&viagem=${x.id}`}
                    className={cx(
                      "flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm",
                      x.id === atual.id ? "bg-azul-50 font-semibold text-azul-800" : "text-slate-700 hover:bg-slate-50",
                      !x.ativa && "opacity-50",
                    )}
                  >
                    <span className="min-w-0 truncate">
                      <span className="tabular-nums text-slate-500">{hora(x.hora_saida)}</span> {x.nome}
                    </span>
                    <span className={cx("shrink-0 text-[11px] tabular-nums", e && d ? "text-slate-400" : "font-semibold text-amber-600")}>
                      {e}·{d}
                    </span>
                  </Link>
                );
              })}
            </div>
          ),
        )}
        <p className="px-2 text-[11px] text-slate-400">Os números são: pontos de embarque · pontos de desembarque.</p>
      </nav>

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {atual.nome} <span className="font-normal text-slate-500">· {hora(atual.hora_saida)}</span>
            </h2>
            <p className="text-sm text-slate-500">
              {atual.sentido === "ida" ? "Ida" : "Volta"} · {CIDADES_CURTO[atual.cidade]}. O aluno escolhe só entre estes pontos ao reservar, e a lista do motorista segue
              esta ordem.
            </p>
          </div>
          {parecidas.length > 0 && (
            <Formulario acao={copiarPontosViagem} className="flex-row items-center gap-2" confirmar="Os pontos desta viagem serão trocados pelos da viagem escolhida. Continuar?">
              <input type="hidden" name="viagem_modelo_id" value={atual.id} />
              <Selecao name="origem_id" defaultValue="" required className="w-56">
                <option value="" disabled>
                  Copiar pontos de…
                </option>
                {parecidas.map((x) => (
                  <option key={x.id} value={x.id}>
                    {hora(x.hora_saida)} {x.nome}
                  </option>
                ))}
              </Selecao>
              <BotaoEnviar variante="secundario">
                <Copy /> Copiar
              </BotaoEnviar>
            </Formulario>
          )}
        </div>
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {(["embarque", "desembarque"] as const).map((tipo) => {
            const cidade: Cidade = (atual.sentido === "ida") === (tipo === "embarque") ? "italva" : atual.cidade;
            return (
              <ListaDaViagem
                key={tipo}
                modelo={atual.id}
                tipo={tipo}
                cidade={cidade}
                itens={naViagem.filter((x) => x.viagem_modelo_id === atual.id && x.tipo === tipo)}
                pontos={pontos}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ListaDaViagem({ modelo, tipo, cidade, itens, pontos }: { modelo: string; tipo: "embarque" | "desembarque"; cidade: Cidade; itens: NaViagem[]; pontos: Ponto[] }) {
  const porId = new Map(pontos.map((x) => [x.id, x]));
  const usados = new Set(itens.map((x) => x.ponto_id));
  const opcoes = pontos.filter((x) => x.cidade === cidade && x.ativo && !usados.has(x.id));
  return (
    <Cartao titulo={`${tipo === "embarque" ? "Embarque" : "Desembarque"} em ${CIDADES_CURTO[cidade]}`} descricao={`${itens.length} ponto(s), na ordem da rota`}>
      {itens.length === 0 ? (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
          Nenhum ponto ainda. Sem pontos, o aluno reserva sem escolher onde {tipo === "embarque" ? "embarca" : "desce"}.
        </p>
      ) : (
        <ol className="divide-y divide-slate-100">
          {itens.map((x, i) => {
            const pt = porId.get(x.ponto_id);
            return (
              <li key={x.id} className={cx("flex items-center gap-2 py-1.5", pt && !pt.ativo && "opacity-50")}>
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold tabular-nums text-slate-600">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800">
                  {pt?.nome ?? "—"} {pt && !pt.ativo && <Selo>inativo</Selo>}
                </span>
                <BotaoIcone acao={moverPontoViagem} campos={{ id: x.id, direcao: "subir" }} titulo="Subir" desativado={i === 0}>
                  <ArrowUp />
                </BotaoIcone>
                <BotaoIcone acao={moverPontoViagem} campos={{ id: x.id, direcao: "descer" }} titulo="Descer" desativado={i === itens.length - 1}>
                  <ArrowDown />
                </BotaoIcone>
                <BotaoIcone acao={removerPontoViagem} campos={{ id: x.id }} titulo="Tirar desta viagem" perigo>
                  <X />
                </BotaoIcone>
              </li>
            );
          })}
        </ol>
      )}
      <AdicionarPonto acao={adicionarPontoViagem} modelo={modelo} tipo={tipo} opcoes={opcoes} />
      {opcoes.length === 0 && pontos.every((x) => x.cidade !== cidade) && (
        <p className="mt-3 text-xs text-slate-500">
          Cadastre pontos em {CIDADES_CURTO[cidade]} na aba{" "}
          <Link href="/painel/pontos" className="font-semibold text-azul-700">
            Cadastro de pontos
          </Link>
          .
        </p>
      )}
    </Cartao>
  );
}
