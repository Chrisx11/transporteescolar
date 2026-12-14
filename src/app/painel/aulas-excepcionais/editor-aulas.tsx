"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CalendarCheck2, CalendarPlus, ChevronLeft, ChevronRight, Loader2, Pencil, Trash2, X } from "lucide-react";
import { AcaoRapida } from "@/components/formulario";
import { Botao, Campo, Cartao, Entrada, Selo, Tabela, Vazio, cx } from "@/components/ui";
import { dataBR, diaSemanaIso, somarDias } from "@/lib/tempo";
import { liberarAulas, retirarAula } from "./acoes";

export type Liberacao = { data: string; motivo: string; viagens: string[]; para_todos: boolean };
export type ViagemOpcao = { id: string; cidade: "campos" | "itaperuna"; nome: string; sentido: "ida" | "volta"; hora_saida: string };

const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const CIDADES = [
  { chave: "campos", nome: "Campos" },
  { chave: "itaperuna", nome: "Itaperuna" },
] as const;
const SENTIDOS = [
  { chave: "ida", nome: "Idas" },
  { chave: "volta", nome: "Voltas" },
] as const;

/** Semanas do mês que têm sábado ou domingo: [sábado, domingo seguinte] (null = outro mês). */
function finsDeSemana(ano: number, mes: number): (string | null)[][] {
  const prefixo = `${ano}-${String(mes + 1).padStart(2, "0")}-`;
  const total = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const linhas: (string | null)[][] = [];
  for (let d = 1; d <= total; d++) {
    const data = prefixo + String(d).padStart(2, "0");
    const dia = diaSemanaIso(data);
    if (dia === 6) {
      const domingo = somarDias(data, 1);
      linhas.push([data, domingo.startsWith(prefixo) ? domingo : null]);
    } else if (dia === 7 && d === 1) linhas.push([null, data]);
  }
  return linhas;
}

export function EditorAulas({
  ano,
  anoAtual,
  hoje,
  liberacoes,
  viagens,
  feriados,
  reservas,
}: {
  ano: number;
  anoAtual: number;
  hoje: string;
  liberacoes: Liberacao[];
  viagens: ViagemOpcao[];
  feriados: Record<string, string>;
  reservas: Record<string, number>;
}) {
  const [dias, setDias] = useState<string[]>([]);
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [motivo, setMotivo] = useState("");
  const [todos, setTodos] = useState(false);
  const [estado, despachar, salvando] = useActionState(liberarAulas, null);

  useEffect(() => {
    if (estado?.erro) toast.error(estado.erro);
    else if (estado?.ok) {
      toast.success(estado.ok);
      limpar();
    }
  }, [estado]);

  const liberado = new Map(liberacoes.map((l) => [l.data, l]));
  const bloqueado = (d: string) => d < hoje || !!feriados[d];

  function limpar() {
    setDias([]);
    setMarcadas([]);
    setMotivo("");
    setTodos(false);
  }
  /** Primeiro dia escolhido já liberado: traz o que foi marcado nele, para alterar. */
  function carregar(l: Liberacao) {
    setMarcadas(l.viagens.filter((id) => viagens.some((v) => v.id === id)));
    setMotivo(l.motivo);
    setTodos(l.para_todos);
  }
  function alternar(d: string) {
    if (dias.includes(d)) return setDias(dias.filter((x) => x !== d));
    const l = liberado.get(d);
    if (!dias.length && l) carregar(l);
    setDias([...dias, d].sort());
  }
  function alternarColuna(datas: string[]) {
    const livres = datas.filter((d) => !bloqueado(d));
    if (!livres.length) return;
    const tudo = livres.every((d) => dias.includes(d));
    setDias(tudo ? dias.filter((d) => !livres.includes(d)) : [...new Set([...dias, ...livres])].sort());
  }
  function alternarViagens(ids: string[]) {
    const tudo = ids.every((id) => marcadas.includes(id));
    setMarcadas(tudo ? marcadas.filter((id) => !ids.includes(id)) : [...new Set([...marcadas, ...ids])]);
  }

  const substitui = dias.filter((d) => liberado.has(d));
  const semVolta = CIDADES.filter(({ chave }) => {
    const m = viagens.filter((v) => v.cidade === chave && marcadas.includes(v.id));
    return m.some((v) => v.sentido === "ida") && !m.some((v) => v.sentido === "volta");
  });
  const nomeViagem = (id: string) => viagens.find((v) => v.id === id);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_400px]">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-xl bg-white p-1 ring-1 ring-slate-200">
              <SetaAno ano={ano - 1} ativa={ano > anoAtual - 1} icone={<ChevronLeft className="size-5" />} rotulo="Ano anterior" />
              <span className="px-3 text-lg font-bold text-slate-900">{ano}</span>
              <SetaAno ano={ano + 1} ativa={ano < anoAtual + 1} icone={<ChevronRight className="size-5" />} rotulo="Próximo ano" />
            </div>
            <div className="flex flex-wrap gap-4 text-xs text-slate-600">
              <Legenda cor="bg-emerald-100 ring-emerald-300" texto="Liberado" />
              <Legenda cor="bg-azul-600 ring-azul-600" texto="Escolhido agora" />
              <Legenda cor="bg-red-50 ring-red-200" texto="Feriado ou recesso" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-4">
            {MESES.map((nome, mes) => {
              const linhas = finsDeSemana(ano, mes);
              return (
                <div key={nome} className="rounded-2xl border border-slate-200/80 bg-white p-3 shadow-suave">
                  <p className="mb-2 font-semibold text-slate-900">{nome}</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {["Sáb", "Dom"].map((rotulo, i) => (
                      <button
                        key={rotulo}
                        type="button"
                        title={`Marcar ou desmarcar todos (${rotulo}) de ${nome}`}
                        onClick={() => alternarColuna(linhas.map((l) => l[i]).filter((d): d is string => !!d))}
                        className="rounded-lg py-0.5 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-azul-700"
                      >
                        {rotulo}
                      </button>
                    ))}
                    {linhas.flat().map((d, i) => {
                      if (!d) return <span key={i} />;
                      const escolhido = dias.includes(d);
                      const l = liberado.get(d);
                      return (
                        <button
                          key={d}
                          type="button"
                          disabled={bloqueado(d)}
                          aria-pressed={escolhido}
                          aria-label={`${dataBR(d)}${l ? `, liberado: ${l.motivo}` : ""}`}
                          title={feriados[d] ?? l?.motivo}
                          onClick={() => alternar(d)}
                          className={cx(
                            "h-9 rounded-lg text-sm font-semibold ring-1 ring-inset transition-colors",
                            escolhido
                              ? "bg-azul-600 text-white ring-azul-600"
                              : l
                                ? cx("bg-emerald-100 text-emerald-900 ring-emerald-300", !bloqueado(d) && "hover:bg-emerald-200")
                                : feriados[d]
                                  ? "bg-red-50 text-red-400 ring-red-200"
                                  : bloqueado(d)
                                    ? "text-slate-300 ring-slate-100"
                                    : "bg-white text-slate-700 ring-slate-200 hover:bg-azul-50",
                          )}
                        >
                          {d.slice(8)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="xl:sticky xl:top-20">
          <Cartao titulo="Liberar dias">
            <form action={despachar} className="flex flex-col gap-4">
              {dias.length === 0 ? (
                <p className="rounded-xl bg-slate-50 px-3 py-3 text-sm text-slate-600">
                  Toque nos dias do calendário. Dá para escolher vários de uma vez; tocar em <strong>Sáb</strong> ou <strong>Dom</strong> marca o mês inteiro.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {dias.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => alternar(d)}
                      aria-label={`Tirar ${dataBR(d)}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-azul-50 px-2 py-1 text-xs font-semibold text-azul-800 hover:bg-azul-100"
                    >
                      {diaSemanaIso(d) === 6 ? "Sáb" : "Dom"} {dataBR(d).slice(0, 5)} <X className="size-3" />
                      <input type="hidden" name="datas" value={d} />
                    </button>
                  ))}
                </div>
              )}

              <Campo rotulo="Motivo">
                <Entrada name="motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: sábado letivo, ENEM" maxLength={80} required />
              </Campo>

              {CIDADES.map(({ chave, nome }) => {
                const daCidade = viagens.filter((v) => v.cidade === chave);
                if (!daCidade.length) return null;
                const ids = daCidade.map((v) => v.id);
                return (
                  <fieldset key={chave} className="rounded-xl border border-slate-200 p-3">
                    <legend className="px-1 text-sm font-semibold text-slate-900">{nome}</legend>
                    <button type="button" onClick={() => alternarViagens(ids)} className="mb-2 text-xs font-semibold text-azul-700 hover:underline">
                      {ids.every((id) => marcadas.includes(id)) ? "Desmarcar todas" : "Marcar todas"}
                    </button>
                    {SENTIDOS.map((s) => {
                      const lista = daCidade.filter((v) => v.sentido === s.chave);
                      if (!lista.length) return null;
                      return (
                        <div key={s.chave} className="mb-2 last:mb-0">
                          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">{s.nome}</p>
                          {lista.map((v) => (
                            <label key={v.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-1 py-1 text-sm text-slate-700 hover:bg-slate-50">
                              <input
                                type="checkbox"
                                name="viagens"
                                value={v.id}
                                checked={marcadas.includes(v.id)}
                                onChange={() => alternarViagens([v.id])}
                                className="size-4 accent-azul-600"
                              />
                              <span className="w-11 shrink-0 font-semibold tabular-nums">{v.hora_saida.slice(0, 5)}</span>
                              <span className="min-w-0 truncate">{v.nome}</span>
                            </label>
                          ))}
                        </div>
                      );
                    })}
                  </fieldset>
                );
              })}

              <fieldset className="flex flex-col gap-1.5">
                <legend className="mb-1.5 text-sm font-medium text-slate-700">Quem pode reservar?</legend>
                {[
                  { valor: false, titulo: "Só quem já usa essas viagens", texto: "Alunos com a rota liberada no cadastro." },
                  { valor: true, titulo: "Todos os alunos da cidade", texto: "Ex.: aluno da noite com aula no sábado de manhã." },
                ].map((o) => (
                  <label
                    key={o.titulo}
                    className={cx("flex cursor-pointer gap-2.5 rounded-xl px-3 py-2 ring-1 ring-inset", todos === o.valor ? "bg-azul-50 ring-azul-300" : "ring-slate-200 hover:bg-slate-50")}
                  >
                    <input
                      type="radio"
                      name="para_todos"
                      value={o.valor ? "sim" : "nao"}
                      checked={todos === o.valor}
                      onChange={() => setTodos(o.valor)}
                      className="mt-0.5 size-4 accent-azul-600"
                    />
                    <span>
                      <span className="block text-sm font-medium text-slate-900">{o.titulo}</span>
                      <span className="block text-xs text-slate-500">{o.texto}</span>
                    </span>
                  </label>
                ))}
              </fieldset>

              {semVolta.length > 0 && (
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Você marcou ida para {semVolta.map((c) => c.nome).join(" e ")}, mas nenhuma volta.
                </p>
              )}
              {substitui.length > 0 && (
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {substitui.map((d) => dataBR(d).slice(0, 5)).join(", ")} já {substitui.length > 1 ? "estão liberados" : "está liberado"}: o que estiver marcado aqui substitui. Reservas de
                  viagens desmarcadas são canceladas e o aluno é avisado.
                </p>
              )}

              <div className="flex gap-2">
                <Botao type="submit" disabled={salvando || !dias.length || !marcadas.length} className="flex-1">
                  {salvando ? <Loader2 className="animate-spin" /> : <CalendarPlus />}
                  {dias.length > 1 ? `Liberar ${dias.length} dias` : substitui.length ? "Salvar alteração" : "Liberar dia"}
                </Botao>
                {(dias.length > 0 || marcadas.length > 0) && (
                  <Botao type="button" variante="secundario" onClick={limpar}>
                    Limpar
                  </Botao>
                )}
              </div>
            </form>
          </Cartao>
        </div>
      </div>

      <div>
        <h2 className="mb-3 text-lg font-bold text-slate-900">Dias liberados em {ano}</h2>
        {liberacoes.length === 0 ? (
          <Vazio icone={CalendarCheck2}>Nenhum sábado ou domingo liberado em {ano}.</Vazio>
        ) : (
          <Tabela>
            <thead>
              <tr>
                <th>Dia</th>
                <th>Motivo</th>
                <th>Viagens</th>
                <th>Quem reserva</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {liberacoes.map((l) => {
                const n = reservas[l.data] ?? 0;
                return (
                  <tr key={l.data} className={cx(l.data < hoje && "opacity-60")}>
                    <td className="whitespace-nowrap font-medium">
                      {diaSemanaIso(l.data) === 6 ? "Sábado" : "Domingo"}, {dataBR(l.data)}
                      {n > 0 && <span className="block text-xs font-normal text-slate-500">{n} reserva(s)</span>}
                    </td>
                    <td>{l.motivo}</td>
                    <td className="text-xs text-slate-600">
                      {l.viagens
                        .map(nomeViagem)
                        .filter((v): v is ViagemOpcao => !!v)
                        .sort((a, b) => a.cidade.localeCompare(b.cidade) || a.hora_saida.localeCompare(b.hora_saida))
                        .map((v) => (
                          <span key={v.id} className="block">
                            {v.cidade === "campos" ? "Campos" : "Itaperuna"} · {v.sentido === "ida" ? "Ida" : "Volta"} {v.hora_saida.slice(0, 5)} · {v.nome}
                          </span>
                        ))}
                    </td>
                    <td>
                      <Selo cor={l.para_todos ? "azul" : "cinza"}>{l.para_todos ? "Todos da cidade" : "Quem já usa"}</Selo>
                    </td>
                    <td>
                      {l.data >= hoje && (
                        <div className="flex justify-end gap-1.5">
                          <Botao
                            type="button"
                            variante="secundario"
                            className="h-8 rounded-lg px-2.5 text-xs [&_svg]:size-3.5"
                            onClick={() => {
                              carregar(l);
                              setDias([l.data]);
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                          >
                            <Pencil /> Alterar
                          </Botao>
                          <AcaoRapida
                            acao={retirarAula}
                            campos={{ data: l.data }}
                            rotulo="Retirar"
                            icone={<Trash2 />}
                            confirmar={`Retirar o transporte de ${dataBR(l.data)}?${n ? ` As ${n} reserva(s) desse dia serão canceladas e os alunos avisados.` : ""}`}
                          />
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Tabela>
        )}
      </div>
    </div>
  );
}

function SetaAno({ ano, ativa, icone, rotulo }: { ano: number; ativa: boolean; icone: React.ReactNode; rotulo: string }) {
  const classe = "flex size-9 items-center justify-center rounded-lg";
  if (!ativa) return <span className={cx(classe, "text-slate-300")}>{icone}</span>;
  return (
    <Link href={`/painel/aulas-excepcionais?ano=${ano}`} aria-label={rotulo} className={cx(classe, "text-slate-600 hover:bg-slate-100")}>
      {icone}
    </Link>
  );
}

function Legenda({ cor, texto }: { cor: string; texto: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cx("size-3.5 rounded ring-1 ring-inset", cor)} /> {texto}
    </span>
  );
}
