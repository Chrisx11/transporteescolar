import type { Metadata } from "next";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Bus,
  ChevronRight,
  CalendarPlus,
  Clock3,
  Gauge,
  ListChecks,
  MoveRight,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Shuffle,
  Trash2,
  Users,
} from "lucide-react";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { AcaoRapida, BotaoEnviar, Formulario } from "@/components/formulario";
import { Aviso, Entrada, LinkAcao, Selecao, Selo, Titulo, Vazio, cx } from "@/components/ui";
import { CIDADES, type Cidade } from "@/lib/rotulos";
import { DIAS_SEMANA, dataBR, diaSemanaIso, hojeSP, somarDias } from "@/lib/tempo";
import { STATUS_VIAGEM, tempoRestante } from "@/lib/viagens";
import { carregarDia, type ViagemDoDia } from "./dados";
import { AlertasSemtransp } from "../alertas-semtransp";
import { TempoReal } from "./tempo-real";
import { CaixaAdiantar } from "./caixa-adiantar";
import { LinhaDialogo } from "./linha-dialogo";
import {
  adicionarOnibusDia,
  cancelarViagem,
  gerarViagens,
  marcarOcorrencia,
  reaplicarEscala,
  realocar,
  removerOnibusDia,
  trocarMotoristaDia,
} from "./acoes";

export const metadata: Metadata = { title: "Painel do dia" };

const HORA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

type Opcao = { id: string; rotulo: string };

const DIA_HORA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function Prazo({ v }: { v: ViagemDoDia }) {
  if (!v.prazo_em) return <span className="text-xs text-slate-400">sem reserva</span>;
  const prazo = new Date(v.prazo_em);
  if (v.status === "agendada" && v.abertura_em && new Date(v.abertura_em).getTime() > Date.now()) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-slate-500">
        <Clock3 className="size-3.5" /> abre {DIA_HORA.format(new Date(v.abertura_em)).replace(",", " às")}
      </span>
    );
  }
  const falta = prazo.getTime() - Date.now();
  if (v.status === "agendada" && falta > 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-azul-700">
        <Clock3 className="size-3.5" /> fecha {HORA.format(prazo)} · em {tempoRestante(falta)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-500">
      <Clock3 className="size-3.5" /> fechou {HORA.format(prazo)}
    </span>
  );
}

function BarraOcupacao({ reservas, capacidade }: { reservas: number; capacidade: number }) {
  const pct = capacidade > 0 ? Math.round((reservas / capacidade) * 100) : reservas > 0 ? 100 : 0;
  const excesso = reservas > capacidade;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between text-sm">
        <span className="font-semibold text-slate-900">
          {reservas} <span className="font-normal text-slate-500">de {capacidade} lugares</span>
        </span>
        <span className={cx("text-xs font-semibold", excesso ? "text-red-600" : pct >= 90 ? "text-amber-600" : "text-slate-500")}>
          {pct}%
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100">
        <div
          className={cx("h-full rounded-full transition-all", excesso ? "bg-red-500" : pct >= 90 ? "bg-amber-500" : "bg-azul-600")}
          style={{ width: `${Math.min(pct, 100)}%` }}
        />
      </div>
    </div>
  );
}

function CartaoViagemDia({
  v,
  onibus,
  motoristas,
  pares = [],
  compartilhaveis = [],
  liberada2030 = false,
}: {
  v: ViagemDoDia;
  /** A volta 20:30 deste dia já foi liberada (a permissão não muda mais). */
  liberada2030?: boolean;
  onibus: Opcao[];
  motoristas: Opcao[];
  /** Viagens do sentido contrário (mesma cidade e dia) para casar ida e volta. */
  pares?: ViagemDoDia[];
  /** Ônibus compartilhados por outras linhas deste horário (podem receber esta também). */
  compartilhaveis?: { onibus_id: string; placa: string; motorista_nome: string | null; ocupados: number; capacidade: number }[];
}) {
  const Icone = v.sentido === "ida" ? ArrowUpRight : v.sentido === "volta" ? ArrowDownLeft : MoveRight;
  const cor = v.sentido === "ida" ? "from-azul-500 to-azul-700" : v.sentido === "volta" ? "from-emerald-400 to-teal-600" : "from-slate-400 to-slate-600";
  const naoAbriu = v.status === "agendada" && !!v.abertura_em && new Date(v.abertura_em).getTime() > Date.now();
  const status =
    v.sentido === "deslocamento_vazio" && v.status === "agendada"
      ? { rotulo: "Agendada", cor: "cinza" as const }
      : naoAbriu
        ? { rotulo: "Ainda não abriu", cor: "cinza" as const }
        : STATUS_VIAGEM[v.status];
  const cancelada = v.status === "cancelada";
  const reservavel = v.sentido !== "deslocamento_vazio";
  const livres = onibus.filter((o) => !v.onibus.some((x) => x.onibus_id === o.id));

  const erros = v.alertas.filter((a) => a.tipo === "erro").length;
  const excesso = reservavel && v.capacidade > 0 && v.reservas > v.capacidade;

  return (
    <LinhaDialogo
      classeLinha={cx("border-b border-slate-500 last:border-b-0", cancelada && "opacity-60")}
      classeBotao={cx(COLUNAS, "cursor-pointer items-center px-4 py-3 text-sm hover:bg-slate-50")}
      titulo={
        <div className="flex items-center gap-3">
          <span className={cx("flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white", cor)}>
            <Icone className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-lg font-bold text-slate-900">
              <span className="tabular-nums">{HORA.format(new Date(v.saida_em))}</span>
              <span className="truncate">{v.nome}</span>
            </p>
            <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <Selo cor={status.cor}>{status.rotulo}</Selo>
              {reservavel && <Prazo v={v} />}
            </p>
          </div>
        </div>
      }
      linha={
        <>
        <span className="flex items-center gap-2">
          <ChevronRight className="size-4 shrink-0 text-slate-400" />
          <span className="text-base font-bold tabular-nums">{HORA.format(new Date(v.saida_em))}</span>
        </span>
        <span className="flex min-w-0 items-center gap-2">
          <span className={cx("flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white", cor)}>
            <Icone className="size-3.5" />
          </span>
          <span className="truncate font-medium text-slate-800">{v.nome}</span>
          {v.adiantar_2030 && (
            <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-800" title="Permissão para adiantar rota">
              adianta 20:30
            </span>
          )}
        </span>
        <span>
          <Selo cor={status.cor}>{status.rotulo}</Selo>
        </span>
        <span className="truncate">{reservavel ? <Prazo v={v} /> : <span className="text-xs text-slate-400">—</span>}</span>
        <span className={cx("tabular-nums", excesso ? "font-semibold text-red-600" : "text-slate-700")}>
          {reservavel ? (
            <>
              {v.reservas}
              <span className="text-slate-400">/{v.capacidade}</span>
            </>
          ) : (
            "—"
          )}
        </span>
        <span className="tabular-nums text-slate-700">
          {reservavel ? `${v.embarcados}/${v.reservas}` : "—"}
        </span>
        <span className="flex flex-wrap gap-1">
          {v.onibus.length === 0 ? (
            v.reservas > 0 ? (
              <span className="text-xs font-semibold text-red-600">escolher ônibus</span>
            ) : (
              <span className="text-xs text-slate-400">a definir</span>
            )
          ) : (
            v.onibus.map((o) => (
              <span
                key={o.id}
                className={cx("rounded px-1.5 py-0.5 text-[11px] font-bold text-white", o.compartilhado ? "bg-azul-700" : "bg-slate-900")}
                title={`${o.motorista_nome ?? "sem motorista"}${o.compartilhado ? " · compartilhado com outras linhas" : ""}${
                  o.troca ? ` · trocado pelo motorista (antes: ${o.troca.placa_antes}${o.troca.motivo ? `, ${o.troca.motivo}` : ""})` : ""
                }`}
              >
                {o.placa}
                {o.compartilhado && " ⇄"}
                {o.troca && <span className="ml-1 rounded bg-amber-400 px-1 text-[10px] text-amber-950">trocado</span>}
              </span>
            ))
          )}
        </span>
        <span className="flex min-w-0 flex-col text-xs leading-tight">
          {v.onibus.length === 0 ? (
            <span className="text-slate-400">—</span>
          ) : (
            v.onibus.map((o) =>
              o.motorista_nome ? (
                <span key={o.id} className="truncate text-slate-700" title={o.motorista_nome}>
                  {o.motorista_nome}
                </span>
              ) : (
                <span key={o.id} className="font-semibold text-amber-700">
                  sem motorista
                </span>
              ),
            )
          )}
        </span>
        <span className="text-right">
          {v.alertas.length > 0 && (
            <span
              className={cx(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold",
                erros ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800",
              )}
            >
              <AlertTriangle className="size-3" /> {v.alertas.length}
            </span>
          )}
        </span>
        </>
      }
    >
      <div className="flex flex-col gap-4 px-5 pb-5 pt-4">
        {cancelada && v.ocorrencia_descricao && <Aviso tipo="erro">Cancelada: {v.ocorrencia_descricao}</Aviso>}
        {v.status === "com_ocorrencia" && v.ocorrencia_descricao && (
          <Aviso tipo="erro">Ocorrência: {v.ocorrencia_descricao} (faltas anuladas)</Aviso>
        )}
        {reservavel && <BarraOcupacao reservas={v.reservas} capacidade={v.capacidade} />}
        {reservavel && ["em_andamento", "encerrada", "com_ocorrencia"].includes(v.status) && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Selo cor="verde">
              <ScanLine className="size-3" /> {v.embarcados} de {v.reservas} embarcados
            </Selo>
            {v.faltas > 0 && <Selo cor="vermelho">{v.faltas} falta(s)</Selo>}
            {v.naoRetornou > 0 && (
              <Link href={`/painel/dia/${v.id}`}>
                <Selo cor="amarelo">{v.naoRetornou} não retornou</Selo>
              </Link>
            )}
          </div>
        )}

        {v.alertas.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {v.alertas.map((a, i) => (
              <li
                key={i}
                className={cx(
                  "flex items-start gap-2 rounded-lg px-3 py-2 text-xs font-medium",
                  a.tipo === "erro" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800",
                )}
              >
                <AlertTriangle className="mt-px size-3.5 shrink-0" /> {a.texto}
              </li>
            ))}
          </ul>
        )}

        {v.sentido === "ida" && reservavel && (
          <p className="text-xs text-slate-500">
            {v.voltaDaLinha ? (
              <>
                Linha: o mesmo ônibus e motorista fazem também a <strong>volta das {HORA.format(new Date(v.voltaDaLinha.saida_em))}</strong>.
              </>
            ) : (
              "Linha sem volta: o ônibus volta vazio."
            )}
          </p>
        )}
        {v.linhas.length > 0 && (
          <p className="text-xs text-slate-500">
            Volta da linha <strong>{v.linhas.join(", ")}</strong>: o ônibus vem da ida dela. Aqui, só coloque ônibus a mais.
          </p>
        )}
        {v.podeAdiantar && !cancelada && (
          <CaixaAdiantar
            viagem={v.id}
            marcada={v.adiantar_2030}
            bloqueada={liberada2030 ? "A volta 20:30 deste dia já foi liberada; a permissão não muda mais." : undefined}
          />
        )}

        <ul className="flex flex-col divide-y divide-slate-100 rounded-xl border border-slate-100">
          {v.onibus.length === 0 && <li className="px-3 py-3 text-sm text-slate-400">Sem ônibus nesta viagem.</li>}
          {v.onibus.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <span className="flex h-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 px-2.5 text-xs font-black tracking-wide text-white">
                {o.placa}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-sm font-medium text-slate-800">
                  {reservavel ? (
                    <>
                      <Users className="size-3.5 text-slate-400" /> {o.alocados}/{o.capacidade}
                      {o.iniciada_em && (
                        <span className="text-xs font-normal text-slate-500">· {o.embarcados} embarcados</span>
                      )}
                    </>
                  ) : (
                    <>{o.capacidade} lugares</>
                  )}
                  {o.extra && <Selo cor="azul">extra</Selo>}
                  {o.encerrada_em ? (
                    <Selo cor="cinza">encerrado</Selo>
                  ) : o.iniciada_em ? (
                    <Selo cor="verde">em viagem</Selo>
                  ) : null}
                </p>
                {o.troca && (
                  <p className="text-xs font-medium text-amber-800">
                    Trocado pelo motorista{o.troca.em ? ` às ${HORA.format(new Date(o.troca.em))}` : ""}: antes era o {o.troca.placa_antes}
                    {o.troca.motivo ? ` (${o.troca.motivo})` : ""}
                  </p>
                )}
                {!cancelada ? (
                  <Formulario acao={trocarMotoristaDia} className="mt-1 flex-row items-center gap-1.5">
                    <input type="hidden" name="id" value={o.id} />
                    <Selecao name="motorista_id" defaultValue={o.motorista_id ?? ""} className="w-44 [&_select]:h-8 [&_select]:text-xs">
                      <option value="">sem motorista</option>
                      {motoristas.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.rotulo}
                        </option>
                      ))}
                    </Selecao>
                    <BotaoEnviar variante="fantasma" className="h-8 px-2 text-xs">
                      Salvar
                    </BotaoEnviar>
                  </Formulario>
                ) : (
                  <p className="text-xs text-slate-500">{o.motorista_nome ?? "sem motorista"}</p>
                )}
              </div>
              {!cancelada && (
                <AcaoRapida
                  acao={removerOnibusDia}
                  campos={{ id: o.id }}
                  rotulo=""
                  icone={<Trash2 />}
                  confirmar={`Tirar o ônibus ${o.placa} desta viagem? Os alunos dele ficarão sem ônibus até realocar.`}
                />
              )}
            </li>
          ))}
        </ul>

        {!cancelada && (
          <details className="group rounded-xl border border-dashed border-slate-200 open:border-solid open:bg-slate-50/60">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-semibold text-azul-700">
              <Plus className="size-3.5" /> {v.onibus.length === 0 ? "Escolher ônibus" : excesso ? "Adicionar ônibus extra (faltam lugares)" : "Adicionar ônibus extra"}
            </summary>
            <Formulario acao={adicionarOnibusDia} className="gap-2 px-3 pb-3">
              <input type="hidden" name="viagem_dia_id" value={v.id} />
              <div className="grid grid-cols-2 gap-2">
                <Selecao name="onibus_id" required defaultValue="" aria-label="Ônibus">
                  <option value="" disabled>
                    Ônibus…
                  </option>
                  {livres.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.rotulo}
                    </option>
                  ))}
                </Selecao>
                <Selecao name="motorista_id" defaultValue="" aria-label="Motorista">
                  <option value="">Motorista…</option>
                  {motoristas.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.rotulo}
                    </option>
                  ))}
                </Selecao>
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-700">
                <input type="checkbox" name="compartilhado" className="mt-0.5 size-4 accent-azul-600" />
                <span>
                  <strong>Juntar linhas neste ônibus</strong> (compartilhar com outras linhas deste horário). Só junta se os alunos couberem
                  na ida e também na volta; senão, é recusado.
                </span>
              </label>
              {compartilhaveis.length > 0 && (
                <p className="rounded-lg bg-azul-50 px-2.5 py-1.5 text-xs text-azul-900">
                  Compartilhados neste horário:{" "}
                  {compartilhaveis.map((c, i) => (
                    <span key={c.onibus_id}>
                      {i > 0 && " · "}
                      <strong>{c.placa}</strong> ({c.ocupados}/{c.capacidade}
                      {c.motorista_nome ? `, ${c.motorista_nome.split(" ")[0]}` : ""})
                    </span>
                  ))}
                  . Para colocar esta linha num deles, escolha o ônibus e marque “Compartilhar ônibus”.
                </p>
              )}
              {pares.length > 0 && !v.voltaDaLinha && v.linhas.length === 0 && (
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
                  Usar o mesmo ônibus e motorista também na {v.sentido === "ida" ? "volta" : "ida"}:
                  <Selecao name="par_viagem_id" defaultValue="" aria-label="Viagem casada">
                    <option value="">Não, só nesta viagem</option>
                    {pares.map((x) => (
                      <option key={x.id} value={x.id}>
                        {HORA.format(new Date(x.saida_em))} · {x.nome}
                        {x.onibus.length > 0 ? ` (já tem ${x.onibus.map((o) => o.placa).join(", ")})` : ""}
                      </option>
                    ))}
                  </Selecao>
                </label>
              )}
              <BotaoEnviar variante="secundario" className="h-9">
                <Plus /> {v.onibus.length === 0 ? "Escolher" : "Adicionar extra"}
              </BotaoEnviar>
            </Formulario>
          </details>
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-2 rounded-b-3xl border-t border-slate-200/70 bg-slate-50/60 px-5 py-3">
        {reservavel && (
          <LinkAcao href={`/painel/dia/${v.id}`} icone={ListChecks}>
            Ver alunos
          </LinkAcao>
        )}
        {!cancelada && reservavel && (
          <AcaoRapida
            acao={realocar}
            campos={{ id: v.id }}
            rotulo="Realocar alunos"
            variante="fantasma"
            icone={<Shuffle />}
            confirmar="Distribuir de novo os alunos entre os ônibus desta viagem?"
          />
        )}
        {v.status === "agendada" && (
          <AcaoRapida
            acao={reaplicarEscala}
            campos={{ id: v.id }}
            rotulo="Reaplicar escala"
            variante="fantasma"
            icone={<RotateCcw />}
            confirmar="Trocar os ônibus desta viagem pelos da escala modelo? Ônibus extras serão removidos."
          />
        )}
        {reservavel && !cancelada && v.status !== "com_ocorrencia" && v.status !== "agendada" && (
          <details className="ml-auto">
            <summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-amber-700 hover:bg-amber-50">
              <AlertTriangle className="size-3.5" /> Marcar ocorrência
            </summary>
            <Formulario
              acao={marcarOcorrencia}
              confirmar="Marcar esta viagem com ocorrência? As faltas serão anuladas e os alunos avisados."
              className="mt-2 gap-2"
            >
              <input type="hidden" name="id" value={v.id} />
              <Entrada name="descricao" required placeholder="O que aconteceu (ex.: pane, atraso grave)" />
              <BotaoEnviar variante="secundario" className="h-9">
                Registrar ocorrência
              </BotaoEnviar>
            </Formulario>
          </details>
        )}
        {!cancelada && v.status !== "encerrada" && v.status !== "com_ocorrencia" && (
          <details className={cx(!(reservavel && v.status !== "agendada") && "ml-auto")}>
            <summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-red-600 hover:bg-red-50">
              <Ban className="size-3.5" /> Cancelar viagem
            </summary>
            <Formulario acao={cancelarViagem} confirmar="Cancelar esta viagem? Os alunos reservados serão avisados." className="mt-2 gap-2">
              <input type="hidden" name="id" value={v.id} />
              <Entrada name="motivo" required placeholder="Motivo (ex.: pane no ônibus)" />
              <BotaoEnviar variante="perigo" className="h-9">
                Confirmar cancelamento
              </BotaoEnviar>
            </Formulario>
          </details>
        )}
      </footer>
    </LinhaDialogo>
  );
}

/** Número pequeno da barra do topo (viagens, reservas, ocupação, alertas). */
function Numero({ icone: Icone, valor, rotulo, alerta = false }: { icone: typeof Bus; valor: number | string; rotulo: string; alerta?: boolean }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 ring-1 ring-inset",
        alerta ? "bg-rose-50 text-rose-800 ring-rose-200" : "bg-white text-slate-600 ring-slate-200",
      )}
    >
      <Icone className="size-3.5 opacity-70" />
      <strong className="text-sm tabular-nums text-slate-900">{valor}</strong> {rotulo}
    </span>
  );
}

/** Colunas da tabela de viagens (cabeçalho e linhas usam a mesma grade). */
const COLUNAS = "grid grid-cols-[84px_minmax(200px,2fr)_150px_minmax(160px,1.2fr)_80px_96px_minmax(100px,0.9fr)_minmax(140px,1.2fr)_56px] items-center gap-4";

function TabelaViagens({
  viagens,
  onibus,
  motoristas,
  liberada2030 = false,
}: {
  viagens: ViagemDoDia[];
  onibus: Opcao[];
  motoristas: Opcao[];
  liberada2030?: boolean;
}) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-500 bg-white shadow-suave">
      <div className="min-w-[1240px]">
        <div className={cx(COLUNAS, "border-b border-slate-500 bg-slate-50 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500")}>
          <span className="pl-6">Saída</span>
          <span>Viagem</span>
          <span>Situação</span>
          <span>Prazo</span>
          <span>Reservas</span>
          <span>Embarcados</span>
          <span>Veículo</span>
          <span>Motorista</span>
          <span className="text-right">Alertas</span>
        </div>
        {viagens.map((v) => (
          <CartaoViagemDia
            key={v.id}
            v={v}
            onibus={onibus}
            motoristas={motoristas}
            liberada2030={liberada2030}
            compartilhaveis={[
              ...new Map(
                viagens
                  .filter(
                    (x) =>
                      x.id !== v.id &&
                      x.status !== "cancelada" &&
                      x.cidade === v.cidade &&
                      x.sentido === v.sentido &&
                      Math.abs(new Date(x.saida_em).getTime() - new Date(v.saida_em).getTime()) <= 30 * 60_000,
                  )
                  .flatMap((x) => x.onibus.filter((o) => o.compartilhado && !v.onibus.some((y) => y.onibus_id === o.onibus_id)))
                  .map((o) => [
                    o.onibus_id,
                    { onibus_id: o.onibus_id, placa: o.placa, motorista_nome: o.motorista_nome, ocupados: o.alocados + o.outrasLinhas, capacidade: o.capacidade },
                  ]),
              ).values(),
            ]}
            pares={viagens.filter(
              (x) =>
                x.cidade === v.cidade &&
                (x.sentido === "ida" || x.sentido === "volta") &&
                (v.sentido === "ida" || v.sentido === "volta") &&
                x.sentido !== v.sentido &&
                (x.status === "agendada" || x.status === "prazo_fechado") &&
                (v.sentido === "ida" ? x.saida_em > v.saida_em : x.saida_em < v.saida_em),
            )}
          />
        ))}
      </div>
    </div>
  );
}

export default async function PainelDoDia({ searchParams }: { searchParams: Promise<{ data?: string; cidade?: string }> }) {
  await exigirPerfil("semtransp");
  const hoje = hojeSP();
  const params = await searchParams;
  const pedida = params.data;
  const data = pedida && /^\d{4}-\d{2}-\d{2}$/.test(pedida) ? pedida : hoje;

  const supabase = await criarClienteServidor();
  const [viagens, { data: onibus }, { data: motoristas }, { data: lib2030 }] = await Promise.all([
    carregarDia(data),
    supabase.from("onibus").select("id, prefixo, placa, capacidade, situacao").eq("situacao", "ativo").order("placa"),
    supabase.from("motoristas").select("usuario_id, usuario:usuarios!inner(nome, ativo, perfil)").eq("usuario.perfil", "motorista"),
    // Volta 20:30 de Itaperuna liberada por um motorista (Fase 4).
    supabase
      .from("liberacoes_2030")
      .select("id, status, vagas_minimas, saida_em, onibus:onibus(prefixo), quem:usuarios(nome), reservas:reservas_2030(status)")
      .eq("data", data)
      .maybeSingle(),
  ]);
  const volta2030 = lib2030 as unknown as {
    status: "aberta" | "confirmada" | "cancelada";
    vagas_minimas: number;
    saida_em: string;
    onibus: { prefixo: string } | null;
    quem: { nome: string } | null;
    reservas: { status: string }[];
  } | null;

  const opcoesOnibus: Opcao[] = (onibus ?? []).map((o) => ({ id: o.id, rotulo: `${o.placa} (${o.capacidade} lugares)` }));
  const opcoesMotoristas: Opcao[] = ((motoristas ?? []) as unknown as { usuario_id: string; usuario: { nome: string; ativo: boolean } }[])
    .filter((m) => m.usuario.ativo)
    .map((m) => ({ id: m.usuario_id, rotulo: m.usuario.nome }))
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR"));

  // Cidade escolhida no seletor (padrão: Campos; se Campos não tiver viagem no dia, Itaperuna).
  const cidade: Cidade =
    params.cidade === "itaperuna" || params.cidade === "campos"
      ? params.cidade
      : viagens.some((v) => v.cidade === "campos") || !viagens.some((v) => v.cidade === "itaperuna")
        ? "campos"
        : "itaperuna";
  const daCidade = viagens.filter((v) => v.cidade === cidade);
  const endereco = (d: string, c: Cidade) => {
    const q = new URLSearchParams();
    if (d !== hoje) q.set("data", d);
    if (c !== "campos") q.set("cidade", c);
    const t = q.toString();
    return t ? `/painel/dia?${t}` : "/painel/dia";
  };

  const reservaveis = daCidade.filter((v) => v.sentido !== "deslocamento_vazio" && v.status !== "cancelada");
  const totalReservas = reservaveis.reduce((s, v) => s + v.reservas, 0);
  const totalCapacidade = reservaveis.reduce((s, v) => s + v.capacidade, 0);
  const totalAlertas = daCidade.reduce((s, v) => s + v.alertas.length, 0);
  const dias = [
    { rotulo: "Hoje", data: hoje },
    { rotulo: "Amanhã", data: somarDias(hoje, 1) },
    { rotulo: "Depois de amanhã", data: somarDias(hoje, 2) },
  ];
  const nomeDia = DIAS_SEMANA.find((d) => d.valor === diaSemanaIso(data))?.nome;

  return (
    <>
      <Titulo
        icone={Activity}
        descricao={`${nomeDia}, ${dataBR(data)} — reservas, escala e alertas de cada viagem.`}
        acoes={
          <>
            <TempoReal data={data} hoje={data === hoje} viagens={viagens.map((v) => v.id)} liberacao={(lib2030 as { id?: string } | null)?.id ?? null} />
            <AcaoRapida
              acao={gerarViagens}
              campos={{ ate: data }}
              rotulo={data > hoje ? `Gerar viagens até ${dataBR(data).slice(0, 5)}` : "Gerar viagens"}
              variante="secundario"
              icone={<CalendarPlus />}
            />
          </>
        }
      >
        Painel do dia
      </Titulo>

      <AlertasSemtransp compacto />

      {/* Barra única: cidade, dia e números do dia (a tabela fica logo abaixo). */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Cidade">
          {(["campos", "itaperuna"] as Cidade[]).map((c) => (
            <Link
              key={c}
              href={endereco(data, c)}
              role="tab"
              aria-selected={c === cidade}
              className={cx(
                "rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors",
                c === cidade ? "bg-azul-600 text-white shadow-sm" : "text-slate-600 hover:text-slate-900",
              )}
            >
              {CIDADES[c]}
            </Link>
          ))}
        </div>
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
          {dias.map((d) => (
            <Link
              key={d.data}
              href={endereco(d.data, cidade)}
              className={cx(
                "rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors",
                d.data === data ? "bg-white text-azul-800 shadow-sm" : "text-slate-600 hover:text-slate-900",
              )}
            >
              {d.rotulo}
            </Link>
          ))}
        </div>
        <form action="/painel/dia" className="flex items-center gap-2">
          <Entrada type="date" name="data" defaultValue={data} className="h-9 w-40" aria-label="Escolher data" />
          {cidade !== "campos" && <input type="hidden" name="cidade" value={cidade} />}
          <button className="flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-white">
            <RefreshCw className="size-3.5" /> Ver
          </button>
        </form>
        {viagens.length > 0 && (
          <div className="ml-auto flex flex-wrap items-center gap-1.5 text-xs">
            <Numero icone={Bus} valor={daCidade.length} rotulo="viagens" />
            <Numero icone={Users} valor={totalReservas} rotulo="reservas" />
            <Numero
              icone={Gauge}
              valor={totalCapacidade ? `${Math.round((totalReservas / totalCapacidade) * 100)}%` : "–"}
              rotulo={`ocupação · ${totalCapacidade} lugares`}
            />
            <Numero icone={AlertTriangle} valor={totalAlertas} rotulo="alertas" alerta={totalAlertas > 0} />
          </div>
        )}
      </div>

      {viagens.length === 0 ? (
        <div className="flex flex-col gap-3">
          <Vazio icone={Bus}>
            Nenhuma viagem para {dataBR(data)}.{" "}
            {data < hoje
              ? "Nesse dia não houve viagens criadas (feriado ou antes do sistema)."
              : "Pode ser feriado ou dia sem viagens na grade, ou as viagens desse dia ainda não foram criadas (o sistema cria sozinho 7 dias à frente)."}
          </Vazio>
          {data >= hoje && (
            <div className="flex justify-center">
              <AcaoRapida acao={gerarViagens} campos={{ ate: data }} rotulo={`Criar as viagens até ${dataBR(data)}`} variante="primario" icone={<CalendarPlus />} />
            </div>
          )}
        </div>
      ) : (
        <>
          {cidade === "itaperuna" && volta2030 && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-900 ring-1 ring-violet-200">
              <span className="font-semibold">Volta 20:30</span>
              <span>
                liberada por {volta2030.quem?.nome ?? "motorista"} · ônibus {volta2030.onibus?.prefixo} · mínimo {volta2030.vagas_minimas}
              </span>
              <span className="ml-auto font-semibold">
                {volta2030.status === "aberta"
                  ? `${volta2030.reservas.filter((r) => r.status === "aguardando").length} de ${volta2030.vagas_minimas} reservaram`
                  : volta2030.status === "confirmada"
                    ? "Confirmada (aparece na tabela)"
                    : "Cancelada: não completou o mínimo"}
              </span>
            </div>
          )}
          {cidade === "itaperuna" && !volta2030 && daCidade.some((v) => v.podeAdiantar && v.status !== "cancelada") && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-900 ring-1 ring-violet-200">
              <span
                className="font-semibold"
                title={
                  daCidade.find((v) => v.adiantar_2030)
                    ? "O motorista da linha marcada pode liberar a volta das 20:30. Marcar outra tira desta."
                    : "Nenhuma linha marcada. Marque a linha do revezamento; o motorista dela é avisado."
                }
              >
                Adiantar para 20:30:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {daCidade
                  .filter((v) => v.podeAdiantar && v.status !== "cancelada")
                  .map((v) => (
                    <CaixaAdiantar key={v.id} viagem={v.id} marcada={v.adiantar_2030} nome={v.nome} />
                  ))}
              </div>
            </div>
          )}

          {daCidade.length === 0 ? (
            <Vazio icone={Bus}>Nenhuma viagem de {CIDADES[cidade]} em {dataBR(data)}.</Vazio>
          ) : (
            <section className="mb-10">
              <TabelaViagens viagens={daCidade} onibus={opcoesOnibus} motoristas={opcoesMotoristas} liberada2030={!!volta2030} />
            </section>
          )}
        </>
      )}
    </>
  );
}
