import type { Metadata } from "next";
import { Pencil, Plus, Route, Trash2 } from "lucide-react";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { AcaoRapida, BotaoEnviar, Formulario } from "@/components/formulario";
import { BotaoLink, Campo, Cartao, Entrada, Selecao, Selo, Tabela, Titulo, LinkAcao } from "@/components/ui";
import { CIDADES, PRAZO_TIPOS, SENTIDOS, type Cidade, type Sentido } from "@/lib/rotulos";
import { DIAS_SEMANA, hhmm } from "@/lib/tempo";
import { excluirViagemModelo, salvarLinha, salvarViagemModelo } from "./acoes";

export const metadata: Metadata = { title: "Linhas e horários" };

type ViagemModelo = {
  id: string;
  cidade: Cidade;
  nome: string;
  sentido: Sentido;
  hora_saida: string;
  duracao_min: number;
  prazo_tipo: keyof typeof PRAZO_TIPOS | null;
  prazo_hora: string | null;
  dias_semana: number[];
  condicional: boolean;
  bloqueia_ao_lotar: boolean;
  km_estimado: number | null;
  km_retorno_vazio: number;
  ativa: boolean;
  /** Ida de uma linha: a volta que o mesmo ônibus faz (nulo = volta vazio). */
  volta_modelo_id?: string | null;
  pode_adiantar?: boolean;
};

function textoPrazo(v: ViagemModelo) {
  if (v.sentido === "deslocamento_vazio") return "Não reservável";
  if (v.condicional) return "Condicional (liberada pelo motorista)";
  return `${hhmm(v.prazo_hora)} ${v.prazo_tipo === "dia_anterior" ? "do dia anterior" : "do mesmo dia"}`;
}

function textoDias(dias: number[]) {
  const ordenados = [...dias].sort((a, b) => a - b);
  const seguidos = ordenados.every((d, i) => i === 0 || d === ordenados[i - 1] + 1);
  const curto = (n: number) => DIAS_SEMANA.find((d) => d.valor === n)?.curto;
  if (ordenados.length === 7) return "Todos os dias";
  if (seguidos && ordenados.length > 2) return `${curto(ordenados[0])} a ${curto(ordenados[ordenados.length - 1])}`;
  return ordenados.map(curto).join(", ");
}

function Km({ v }: { v: ViagemModelo }) {
  return (
    <>
      {v.km_estimado ?? <span className="text-xs text-amber-700">preencher</span>}
      {v.km_retorno_vazio > 0 && <span className="block text-xs text-slate-500">+ {v.km_retorno_vazio} vazio</span>}
    </>
  );
}

function Acoes({ v, editar, excluir = true }: { v: ViagemModelo; editar?: string; excluir?: boolean }) {
  return (
    <div className="flex items-start gap-2">
      <LinkAcao icone={Pencil} href={`/painel/viagens?editar=${editar ?? v.id}`}>
        Editar
      </LinkAcao>
      {excluir && (
        <AcaoRapida
          acao={excluirViagemModelo}
          campos={{ id: v.id }}
          rotulo="Excluir"
          icone={<Trash2 />}
          confirmar={`Excluir "${v.nome}"${v.volta_modelo_id ? " (ida e volta)" : ""}? As viagens geradas e as reservas dos alunos nelas também serão apagadas.`}
        />
      )}
    </div>
  );
}

export default async function PaginaViagens({ searchParams }: { searchParams: Promise<{ editar?: string; outro?: string }> }) {
  await exigirPerfil("semtransp");
  const { editar, outro } = await searchParams;
  const supabase = await criarClienteServidor();
  const { data } = await supabase.from("viagens_modelo").select("*").order("cidade").order("hora_saida").order("nome");
  const lista = (data ?? []) as ViagemModelo[];
  const atual = lista.find((v) => v.id === editar);
  const porId = new Map(lista.map((v) => [v.id, v]));
  // Linha (ida) dona de cada volta.
  const linhaDaVolta = new Map(lista.filter((v) => v.volta_modelo_id).map((v) => [v.volta_modelo_id!, v]));
  // Editar uma ida (ou a volta de uma linha) abre o formulário da linha; o resto, o de horário avulso.
  const linhaAtual = atual ? (atual.sentido === "ida" ? atual : linhaDaVolta.get(atual.id)) : undefined;
  const voltaAtual = linhaAtual?.volta_modelo_id ? porId.get(linhaAtual.volta_modelo_id) : undefined;
  const formularioAvulso = (!!atual && !linhaAtual) || (!atual && outro === "1");

  return (
    <>
      <Titulo
        icone={Route}
        descricao="Cada linha é um ônibus: a ida e, se tiver, a volta que ele mesmo faz. O ônibus escolhido para a ida (na escala ou no Painel do dia) entra sozinho na volta da linha. O aluno reserva a ida pela linha e escolhe o horário da volta."
      >
        Linhas e horários
      </Titulo>
      <div className="grid items-start gap-6 2xl:grid-cols-[1fr_420px]">
        <div className="flex flex-col gap-8">
          {(["campos", "itaperuna"] as Cidade[]).map((cidade) => {
            const daCidade = lista.filter((v) => v.cidade === cidade);
            const linhas = daCidade.filter((v) => v.sentido === "ida");
            const outros = daCidade.filter((v) => v.sentido !== "ida" && !linhaDaVolta.has(v.id));
            return (
              <section key={cidade} className="flex flex-col gap-3">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500">{CIDADES[cidade]}</h2>
                <Tabela>
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>Ida</th>
                      <th>Volta no mesmo ônibus</th>
                      <th>Dias</th>
                      <th>Km</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {linhas.map((v) => {
                      const volta = v.volta_modelo_id ? porId.get(v.volta_modelo_id) : undefined;
                      return (
                        <tr key={v.id} className={v.ativa ? "" : "opacity-50"}>
                          <td>
                            <div className="flex flex-wrap items-center gap-1 font-medium">
                              {v.nome}
                              {v.pode_adiantar && <Selo cor="azul">pode adiantar 20:30</Selo>}
                              {!v.ativa && <Selo>inativa</Selo>}
                            </div>
                          </td>
                          <td>
                            <strong>{hhmm(v.hora_saida)}</strong>
                            <span className="block text-xs text-slate-500">prazo {textoPrazo(v)}</span>
                          </td>
                          <td>
                            {volta ? (
                              <>
                                <strong>{hhmm(volta.hora_saida)}</strong>
                                <span className="block text-xs text-slate-500">prazo {textoPrazo(volta)}</span>
                              </>
                            ) : (
                              <span className="text-xs text-slate-500">sem volta (volta vazio)</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap text-xs text-slate-600">{textoDias(v.dias_semana)}</td>
                          <td className="whitespace-nowrap">
                            <Km v={v} />
                            {volta && <span className="block text-xs text-slate-500">volta: {volta.km_estimado ?? "—"}</span>}
                          </td>
                          <td>
                            <Acoes v={v} />
                          </td>
                        </tr>
                      );
                    })}
                    {linhas.length === 0 && (
                      <tr>
                        <td colSpan={6} className="text-sm text-slate-500">
                          Nenhuma linha.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </Tabela>

                {outros.length > 0 && (
                  <>
                    <h3 className="mt-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Outros horários (sem linha)</h3>
                    <Tabela>
                      <thead>
                        <tr>
                          <th>Saída</th>
                          <th>Nome</th>
                          <th>Prazo</th>
                          <th>Dias</th>
                          <th>Km</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {outros.map((v) => (
                          <tr key={v.id} className={v.ativa ? "" : "opacity-50"}>
                            <td className="font-semibold">{hhmm(v.hora_saida)}</td>
                            <td>
                              <div className="flex flex-wrap items-center gap-1">
                                {v.nome}
                                <Selo cor={v.sentido === "volta" ? "verde" : "cinza"}>{SENTIDOS[v.sentido]}</Selo>
                                {v.condicional && <Selo cor="azul">ônibus da linha com a permissão do dia</Selo>}
                                {!v.ativa && <Selo>inativa</Selo>}
                              </div>
                            </td>
                            <td>{textoPrazo(v)}</td>
                            <td className="whitespace-nowrap text-xs text-slate-600">{textoDias(v.dias_semana)}</td>
                            <td className="whitespace-nowrap">
                              <Km v={v} />
                            </td>
                            <td>
                              <Acoes v={v} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </Tabela>
                  </>
                )}
              </section>
            );
          })}
          <p className="text-xs text-slate-500">
            Para o aluno, as voltas do mesmo horário são uma escolha só (ex.: &quot;Volta 22:00&quot;). Com várias linhas no mesmo horário, o
            ponto de embarque que ele escolhe decide a linha.
          </p>
        </div>

        {formularioAvulso ? (
          <Cartao
            icone={atual ? Pencil : Plus}
            titulo={atual ? `Editar ${atual.nome}` : "Novo horário avulso"}
            descricao="Volta sem linha, volta condicional (20:30) ou deslocamento vazio."
            acoes={
              <BotaoLink variante="link" href="/painel/viagens">
                Cancelar
              </BotaoLink>
            }
          >
            <FormularioAvulso atual={atual} />
          </Cartao>
        ) : (
          <Cartao
            icone={linhaAtual ? Pencil : Plus}
            titulo={linhaAtual ? `Editar linha ${linhaAtual.nome}` : "Nova linha"}
            descricao="Uma linha é um ônibus: a ida e, se tiver, a volta que ele mesmo faz."
            acoes={
              linhaAtual ? (
                <BotaoLink variante="link" href="/painel/viagens">
                  Cancelar
                </BotaoLink>
              ) : (
                <BotaoLink variante="link" href="/painel/viagens?outro=1">
                  Horário avulso
                </BotaoLink>
              )
            }
          >
            <FormularioLinha linha={linhaAtual} volta={voltaAtual} />
          </Cartao>
        )}
      </div>
    </>
  );
}

function CamposPrazo({ prefixo, tipo, hora }: { prefixo: string; tipo?: string | null; hora?: string | null }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Campo rotulo="Prazo: dia">
        <Selecao name={`${prefixo}prazo_tipo`} defaultValue={tipo ?? "mesmo_dia"}>
          {Object.entries(PRAZO_TIPOS).map(([v, r]) => (
            <option key={v} value={v}>
              {r}
            </option>
          ))}
        </Selecao>
      </Campo>
      <Campo rotulo="Prazo: hora">
        <Entrada name={`${prefixo}prazo_hora`} type="time" defaultValue={hhmm(hora)} />
      </Campo>
    </div>
  );
}

function Dias({ marcados }: { marcados?: number[] }) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium text-slate-700">Dias em que opera</legend>
      <div className="flex flex-wrap gap-3">
        {DIAS_SEMANA.map((d) => (
          <label key={d.valor} className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              name="dias_semana"
              value={d.valor}
              defaultChecked={(marcados ?? [1, 2, 3, 4, 5, 6]).includes(d.valor)}
              className="size-4 accent-azul-600"
            />
            {d.curto}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function FormularioLinha({ linha, volta }: { linha?: ViagemModelo; volta?: ViagemModelo }) {
  return (
    <Formulario key={linha?.id ?? "nova"} acao={salvarLinha} limpar={!linha}>
      {linha && <input type="hidden" name="id" value={linha.id} />}
      <div className="grid grid-cols-[1fr_1.6fr] gap-3">
        <Campo rotulo="Cidade">
          <Selecao name="cidade" defaultValue={linha?.cidade ?? "campos"}>
            <option value="campos">{CIDADES.campos}</option>
            <option value="itaperuna">{CIDADES.itaperuna}</option>
          </Selecao>
        </Campo>
        <Campo rotulo="Nome da linha">
          <Entrada name="nome" defaultValue={linha?.nome} required placeholder="Ex.: ITAPERUNA UNIG" />
        </Campo>
      </div>

      <fieldset className="flex flex-col gap-3 rounded-xl border border-azul-100 bg-azul-50/40 p-3">
        <legend className="px-1 text-sm font-semibold text-azul-800">Ida (Italva → cidade)</legend>
        <div className="grid grid-cols-3 gap-3">
          <Campo rotulo="Saída">
            <Entrada name="hora_saida" type="time" defaultValue={hhmm(linha?.hora_saida)} required />
          </Campo>
          <Campo rotulo="Duração (min)">
            <Entrada name="duracao_min" type="number" min={1} defaultValue={linha?.duracao_min ?? 75} required />
          </Campo>
          <Campo rotulo="Km">
            <Entrada name="km_estimado" inputMode="decimal" defaultValue={linha?.km_estimado ?? ""} />
          </Campo>
        </div>
        <CamposPrazo prefixo="" tipo={linha?.prazo_tipo} hora={linha?.prazo_hora} />
      </fieldset>

      <fieldset className="flex flex-col gap-3 rounded-xl border border-emerald-100 bg-emerald-50/40 p-3">
        <legend className="px-1 text-sm font-semibold text-emerald-800">Volta no mesmo ônibus (cidade → Italva)</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="tem_volta" defaultChecked={linha ? !!volta : true} className="mt-0.5 size-4 accent-emerald-600" />
          <span>
            Esta linha tem volta
            <span className="block text-xs text-slate-500">
              Sem volta, o ônibus volta vazio. Desmarcar numa linha que já tem volta apaga a volta e as reservas dela.
            </span>
          </span>
        </label>
        <div className="grid grid-cols-3 gap-3">
          <Campo rotulo="Saída">
            <Entrada name="volta_hora_saida" type="time" defaultValue={hhmm(volta?.hora_saida)} />
          </Campo>
          <Campo rotulo="Duração (min)">
            <Entrada name="volta_duracao_min" type="number" min={1} defaultValue={volta?.duracao_min ?? 75} />
          </Campo>
          <Campo rotulo="Km">
            <Entrada name="volta_km_estimado" inputMode="decimal" defaultValue={volta?.km_estimado ?? ""} />
          </Campo>
        </div>
        <CamposPrazo prefixo="volta_" tipo={volta?.prazo_tipo} hora={volta?.prazo_hora ?? "15:00"} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="volta_bloqueia_ao_lotar" defaultChecked={volta?.bloqueia_ao_lotar} className="size-4 accent-emerald-600" />
          Bloquear reservas da volta ao lotar
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="pode_adiantar" defaultChecked={linha?.pode_adiantar} className="size-4 accent-emerald-600" />
          Pode adiantar a volta das 22:00 para 20:30 (Itaperuna)
        </label>
      </fieldset>

      <Dias marcados={linha?.dias_semana} />
      <Campo rotulo="Km do retorno vazio (só linha sem volta)">
        <Entrada name="km_retorno_vazio" inputMode="decimal" defaultValue={linha?.km_retorno_vazio || ""} placeholder="0" />
      </Campo>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="ativa" defaultChecked={linha?.ativa ?? true} className="size-4 accent-azul-600" />
        Linha ativa
      </label>
      <BotaoEnviar>{linha ? "Salvar linha" : "Cadastrar linha"}</BotaoEnviar>
    </Formulario>
  );
}

function FormularioAvulso({ atual }: { atual?: ViagemModelo }) {
  return (
    <Formulario key={atual?.id ?? "novo"} acao={salvarViagemModelo} limpar={!atual}>
      {atual && <input type="hidden" name="id" value={atual.id} />}
      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo="Cidade">
          <Selecao name="cidade" defaultValue={atual?.cidade ?? "itaperuna"}>
            <option value="campos">{CIDADES.campos}</option>
            <option value="itaperuna">{CIDADES.itaperuna}</option>
          </Selecao>
        </Campo>
        <Campo rotulo="Tipo">
          <Selecao name="sentido" defaultValue={atual?.sentido ?? "volta"}>
            <option value="volta">{SENTIDOS.volta}</option>
            <option value="deslocamento_vazio">{SENTIDOS.deslocamento_vazio}</option>
          </Selecao>
        </Campo>
      </div>
      <Campo rotulo="Nome">
        <Entrada name="nome" defaultValue={atual?.nome} required placeholder="Ex.: VOLTA 20:30" />
      </Campo>
      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo="Saída">
          <Entrada name="hora_saida" type="time" defaultValue={hhmm(atual?.hora_saida)} required />
        </Campo>
        <Campo rotulo="Duração (min)">
          <Entrada name="duracao_min" type="number" min={1} defaultValue={atual?.duracao_min ?? 75} required />
        </Campo>
      </div>
      <CamposPrazo prefixo="" tipo={atual?.prazo_tipo} hora={atual?.prazo_hora} />
      <p className="-mt-2 text-xs text-slate-500">O prazo é ignorado em viagens condicionais e deslocamentos vazios.</p>
      <Dias marcados={atual?.dias_semana} />
      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo="Km da viagem">
          <Entrada name="km_estimado" inputMode="decimal" defaultValue={atual?.km_estimado ?? ""} />
        </Campo>
        <Campo rotulo="Km do retorno vazio">
          <Entrada name="km_retorno_vazio" inputMode="decimal" defaultValue={atual?.km_retorno_vazio || ""} placeholder="0" />
        </Campo>
      </div>
      <div className="flex flex-col gap-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="condicional" defaultChecked={atual?.condicional} className="size-4 accent-azul-600" />
          Condicional (só acontece se o motorista liberar)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="bloqueia_ao_lotar" defaultChecked={atual?.bloqueia_ao_lotar} className="size-4 accent-azul-600" />
          Bloquear reservas ao lotar
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="ativa" defaultChecked={atual?.ativa ?? true} className="size-4 accent-azul-600" />
          Ativo
        </label>
      </div>
      <BotaoEnviar>{atual ? "Salvar" : "Cadastrar"}</BotaoEnviar>
    </Formulario>
  );
}
