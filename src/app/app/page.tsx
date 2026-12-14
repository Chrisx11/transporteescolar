import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarCheck, CalendarClock, CalendarX2, ChevronRight, Repeat2 } from "lucide-react";
import { exigirPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { Aviso, Vazio, cx } from "@/components/ui";
import { DIAS_SEMANA, dataBR, diaSemanaIso, hojeSP, somarDias } from "@/lib/tempo";
import type { MinhaViagem, PontoOpcao, PontosPorViagem } from "@/lib/viagens";
import { CartaoViagem } from "./cartao-viagem";
import { SecaoVoltas } from "./secao-voltas";
import { ConviteInstalar } from "@/components/menu-app";
import { CartaoNotificacoes, JanelaNotificacoes } from "@/components/notificacoes";
import { Volta2030Aluno, type MinhaVolta2030 } from "./volta-2030-aluno";

/**
 * Tela inicial do aluno: viagens de Hoje (e de Amanhã, quando a reserva já
 * abriu). Mostra só o que está na grade (RN01), com prazo e botão de reserva.
 */
export default async function HojeAluno({ searchParams }: { searchParams: Promise<{ dia?: string }> }) {
  const sessao = await exigirPerfil("aluno", "motorista");
  if (sessao.perfil === "motorista") redirect("/app/motorista");

  const supabase = await criarClienteServidor();
  const hoje = hojeSP();
  const amanha = somarDias(hoje, 1);

  const [{ data: aluno }, { data: deHoje }, { data: deAmanha }, { data: volta2030 }, { data: trocaVolta }, { data: renovacao }, { data: antecedencia }] = await Promise.all([
    supabase.from("alunos").select("situacao, matricula_validade").eq("usuario_id", sessao.id).maybeSingle(),
    supabase.rpc("minhas_viagens", { p_data: hoje }),
    supabase.rpc("minhas_viagens", { p_data: amanha }),
    supabase.rpc("minha_volta_2030"),
    // Volta reservada que ainda dá para trocar por uma mais tarde (depois do prazo, com vaga).
    supabase.rpc("voltas_para_troca"),
    supabase.from("renovacoes_matricula").select("id").eq("aluno_id", sessao.id).eq("status", "pendente").limit(1),
    supabase.from("parametros").select("valor").eq("chave", "renovacao_antecedencia_dias").maybeSingle(),
  ]);

  // Dias em que o aluno não tem transporte: a viagem nem aparece (RN01).
  const doAluno = (l: MinhaViagem[] | null) => (l ?? []).filter((v) => v.motivo !== "fora_dos_dias");
  const listaAmanha = doAluno(deAmanha as MinhaViagem[] | null);
  // A aba "Amanhã" aparece quando alguma viagem de amanhã já abriu (ou já tem reserva).
  const amanhaAberto = listaAmanha.some((v) => v.reserva_id || (v.motivo !== "ainda_nao_abriu" && v.motivo !== "nao_gerada"));
  const aba = (await searchParams).dia === "amanha" && amanhaAberto ? "amanha" : "hoje";
  const data = aba === "hoje" ? hoje : amanha;
  const listaBruta = aba === "hoje" ? doAluno(deHoje as MinhaViagem[] | null) : listaAmanha;
  // Pontos de embarque e desembarque de cada viagem do dia (escolhidos pela SEMTRANSP, na ordem da rota).
  const idsViagens = listaBruta.map((v) => v.viagem_dia_id).filter((x): x is string => !!x);
  const { data: pts } = idsViagens.length ? await supabase.rpc("pontos_das_viagens", { p_viagens: idsViagens }) : { data: [] };
  const pontosBrutos: PontosPorViagem = {};
  for (const p of (pts ?? []) as { viagem_dia_id: string; tipo: "embarque" | "desembarque"; ponto_id: string; nome: string; cidade: PontoOpcao["cidade"]; ordem: number }[]) {
    (pontosBrutos[p.viagem_dia_id] ??= { embarque: [], desembarque: [] })[p.tipo].push({ id: p.ponto_id, nome: p.nome, cidade: p.cidade, ordem: p.ordem });
  }
  const { lista, pontos } = agruparVoltas(listaBruta, pontosBrutos);
  const validade = aluno?.situacao === "ativo" ? (aluno.matricula_validade as string | null) : null;
  const vencida = !!validade && validade < hoje;
  // Perto de vencer (ou vencida): leva à tela de enviar o comprovante novo.
  const renovar = !!validade && validade <= somarDias(hoje, Number(antecedencia?.valor) || 30);
  const renovacaoEnviada = !!renovacao?.length;

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl bg-white p-2 shadow-elevada">
        <div className="grid grid-cols-2 gap-1">
          {[
            { chave: "hoje", rotulo: "Hoje", data: hoje, href: "/app", ativo: true },
            { chave: "amanha", rotulo: "Amanhã", data: amanha, href: "/app?dia=amanha", ativo: amanhaAberto },
          ].map((t) =>
            t.ativo ? (
              <Link
                key={t.chave}
                href={t.href}
                className={cx(
                  "flex flex-col items-center rounded-xl py-2 transition-colors",
                  aba === t.chave ? "bg-azul-600 text-white shadow-md shadow-azul-600/30" : "text-slate-600 hover:bg-slate-50",
                )}
              >
                <span className="text-sm font-semibold">{t.rotulo}</span>
                <span className={cx("text-xs", aba === t.chave ? "text-azul-100" : "text-slate-400")}>
                  {DIAS_SEMANA.find((d) => d.valor === diaSemanaIso(t.data))?.curto}, {dataBR(t.data).slice(0, 5)}
                </span>
              </Link>
            ) : (
              <span key={t.chave} className="flex flex-col items-center rounded-xl py-2 text-slate-300" title="A reserva de amanhã ainda não abriu">
                <span className="text-sm font-semibold">{t.rotulo}</span>
                <span className="text-xs">ainda não abriu</span>
              </span>
            ),
          )}
        </div>
      </div>

      <JanelaNotificacoes app="aluno" />
      <CartaoNotificacoes app="aluno" />
      <ConviteInstalar app="aluno" />

      {aluno?.situacao === "pendente" && <Aviso tipo="alerta">Seu cadastro está em análise pela Secretaria de Educação.</Aviso>}
      {aluno?.situacao === "inativo" && <Aviso tipo="erro">Seu cadastro está inativo. Procure a Secretaria de Educação.</Aviso>}
      {renovar && (
        <Link
          href="/app/renovar-matricula"
          className={cx(
            "flex items-center gap-3 rounded-2xl p-4 ring-1 transition-colors",
            vencida ? "bg-red-50 text-red-950 ring-red-200 hover:bg-red-100" : "bg-amber-50 text-amber-950 ring-amber-200 hover:bg-amber-100",
          )}
        >
          <span className={cx("flex size-10 shrink-0 items-center justify-center rounded-xl text-white", vencida ? "bg-red-600" : "bg-amber-500")}>
            <CalendarClock className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">
              Sua matrícula {vencida ? "venceu" : "vence"} em {dataBR(validade)}
            </span>
            <span className="block text-xs opacity-80">
              {renovacaoEnviada
                ? "Comprovante enviado. A Secretaria de Educação está analisando."
                : vencida
                  ? "Envie o comprovante novo para voltar a reservar."
                  : "Envie o comprovante novo para não ficar sem reservar."}
            </span>
          </span>
          <ChevronRight className="size-5 shrink-0 opacity-60" />
        </Link>
      )}

      {aba === "hoje" && volta2030 && <Volta2030Aluno v={volta2030 as MinhaVolta2030} />}
      {aba === "hoje" && ((trocaVolta ?? []) as { vagas: number; ate: string }[]).some((o) => o.vagas > 0) && (
        <Link
          href="/app/trocar-volta"
          className="flex items-center gap-3 rounded-2xl bg-emerald-50 p-4 text-emerald-950 ring-1 ring-emerald-200 transition-colors hover:bg-emerald-100"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
            <Repeat2 className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Vai ficar até mais tarde?</span>
            <span className="block text-xs text-emerald-800">
              Troque a sua volta por uma mais tarde, com vaga, até as{" "}
              {HORA.format(new Date(((trocaVolta ?? []) as { ate: string }[])[0].ate))}.
            </span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-emerald-600" />
        </Link>
      )}


      {lista.length === 0 ? (
        <Vazio icone={CalendarCheck}>
          Você não tem viagens na sua grade para {aba === "hoje" ? "hoje" : "amanhã"}.
        </Vazio>
      ) : lista.every((v) => v.motivo === "sem_operacao") ? (
        <Vazio icone={CalendarX2}>Não há transporte em {dataBR(data)} (feriado ou recesso).</Vazio>
      ) : (
        <ListaDoDia lista={lista} data={data} pontos={pontos} />
      )}
    </div>
  );
}

const HORA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

/**
 * Cada linha tem a sua volta, mas para o aluno as voltas do mesmo horário e
 * cidade são uma escolha só ("VOLTA 22:00"): os pontos de todas aparecem juntos
 * e o ponto escolhido decide a linha (reservar_no_horario). O id do grupo é
 * "h:" + os ids das viagens do dia.
 */
function agruparVoltas(lista: MinhaViagem[], pontos: PontosPorViagem): { lista: MinhaViagem[]; pontos: PontosPorViagem } {
  const grupos = new Map<string, MinhaViagem[]>();
  for (const v of lista) {
    if (v.sentido !== "volta" || !v.viagem_dia_id) continue;
    const k = `${v.cidade}|${new Date(v.saida_em).getTime()}`;
    grupos.set(k, [...(grupos.get(k) ?? []), v]);
  }
  const saida: MinhaViagem[] = [];
  const novosPontos: PontosPorViagem = { ...pontos };
  const vistos = new Set<string>();
  for (const v of lista) {
    if (v.sentido !== "volta" || !v.viagem_dia_id) {
      saida.push(v);
      continue;
    }
    const k = `${v.cidade}|${new Date(v.saida_em).getTime()}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    const grupo = grupos.get(k)!;
    const base = grupo.find((x) => x.reserva_id) ?? grupo.find((x) => !x.motivo) ?? grupo[0];
    const id = grupo.length > 1 ? `h:${grupo.map((x) => x.viagem_dia_id).join(",")}` : base.viagem_dia_id!;
    if (grupo.length > 1) {
      const juntar = (tipo: "embarque" | "desembarque") =>
        [...new Map(grupo.flatMap((x) => pontos[x.viagem_dia_id!]?.[tipo] ?? []).map((p) => [p.id, p])).values()].sort((a, b) =>
          a.nome.localeCompare(b.nome, "pt-BR"),
        );
      novosPontos[id] = { embarque: juntar("embarque"), desembarque: juntar("desembarque") };
    }
    saida.push({ ...base, viagem_dia_id: id, nome: `VOLTA ${HORA.format(new Date(base.saida_em))}` });
  }
  return { lista: saida, pontos: novosPontos };
}

/**
 * Primeiro as idas; ao reservar uma ida, o aluno já escolhe a volta.
 * Some o que não dá mais: viagem com prazo encerrado (sem reserva), outra ida
 * quando já há ida reservada (idem volta), volta antes da ida e ida depois da volta.
 * As voltas não reservadas ficam recolhidas.
 */
function ListaDoDia({ lista, data, pontos }: { lista: MinhaViagem[]; data: string; pontos: PontosPorViagem }) {
  const chave = (v: MinhaViagem) => `${data}-${v.viagem_dia_id ?? v.cidade + v.nome}`;
  const hora = (v: MinhaViagem) => new Date(v.saida_em).getTime();
  const idaReservada = lista.find((v) => v.sentido === "ida" && v.reserva_id);
  const voltaReservada = lista.find((v) => v.sentido === "volta" && v.reserva_id);

  const aparece = (v: MinhaViagem) => {
    if (v.reserva_id) return true;
    if (v.motivo === "prazo_encerrado") return false;
    if (v.sentido === "ida") return !idaReservada && (!voltaReservada || hora(v) < hora(voltaReservada));
    return !voltaReservada && (!idaReservada || hora(v) > hora(idaReservada));
  };
  const visiveis = lista.filter(aparece);
  const idas = visiveis.filter((v) => v.sentido === "ida");
  const voltasReservadas = visiveis.filter((v) => v.sentido === "volta" && v.reserva_id);
  const outrasVoltas = visiveis.filter((v) => v.sentido === "volta" && !v.reserva_id);
  // Voltas que ainda dá para reservar (oferecidas junto com a ida).
  const voltasAbertas = outrasVoltas.filter((v) => !v.motivo && v.viagem_dia_id);
  const idaDisponivel = idas.some((v) => !v.motivo && !v.reserva_id);
  const abrirVoltas = (!!idaReservada && !voltaReservada) || (!idaReservada && !idaDisponivel) || idas.length === 0;

  if (visiveis.length === 0)
    return <Vazio icone={CalendarX2}>O prazo de reserva das viagens deste dia já encerrou.</Vazio>;

  return (
    <>
      {idas.map((v) => (
        <CartaoViagem key={chave(v)} v={v} pontos={pontos} voltas={voltasAbertas.filter((x) => x.cidade === v.cidade && hora(x) > hora(v))} />
      ))}
      {voltasReservadas.map((v) => (
        <CartaoViagem key={chave(v)} v={v} pontos={pontos} />
      ))}
      {outrasVoltas.length > 0 && (
        <SecaoVoltas abertaInicial={abrirVoltas} titulo={idaReservada && !voltaReservada ? "Escolha sua volta" : "Volta"}>
          {outrasVoltas.map((v) => (
            <CartaoViagem key={chave(v)} v={v} pontos={pontos} />
          ))}
        </SecaoVoltas>
      )}
    </>
  );
}
