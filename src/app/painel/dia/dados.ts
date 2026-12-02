import "server-only";
import { criarClienteServidor } from "@/lib/supabase/server";
import type { Cidade, Sentido } from "@/lib/rotulos";
import type { StatusViagem } from "@/lib/viagens";

export type OnibusDoDia = {
  id: string;
  onibus_id: string;
  prefixo: string;
  /** Placa do veículo: é o que aparece na logística. */
  placa: string;
  capacidade: number;
  situacao: string;
  motorista_id: string | null;
  motorista_nome: string | null;
  extra: boolean;
  /** Ônibus compartilhado com outras linhas do mesmo horário. */
  compartilhado: boolean;
  /** Alunos das outras linhas que dividem este ônibus compartilhado. */
  outrasLinhas: number;
  alocados: number;
  embarcados: number;
  iniciada_em: string | null;
  encerrada_em: string | null;
  /** Troca feita pelo motorista no app (ônibus com defeito etc.). */
  troca: { placa_antes: string; motivo: string | null; em: string | null } | null;
};

export type ViagemDoDia = {
  id: string;
  viagem_modelo_id: string;
  /** Permissão para adiantar rota (volta 20:30) dada a esta linha neste dia. */
  adiantar_2030: boolean;
  /** Ida de uma linha: a volta do mesmo dia que o mesmo ônibus faz. */
  voltaDaLinha: { id: string; saida_em: string; nome: string } | null;
  /** Linha marcada como "pode adiantar a volta para 20:30". */
  podeAdiantar: boolean;
  /** Volta: linhas cujo ônibus faz esta volta. */
  linhas: string[];
  nome: string;
  cidade: Cidade;
  sentido: Sentido;
  saida_em: string;
  prazo_em: string | null;
  abertura_em: string | null;
  status: StatusViagem;
  ocorrencia_descricao: string | null;
  alocada_em: string | null;
  onibus: OnibusDoDia[];
  reservas: number;
  capacidade: number;
  semPonto: number;
  semOnibus: number;
  embarcados: number;
  faltas: number;
  naoRetornou: number;
  alertas: { tipo: "erro" | "alerta"; texto: string }[];
};

type LinhaOnibus = {
  id: string;
  viagem_dia_id: string;
  onibus_id: string;
  motorista_id: string | null;
  extra: boolean;
  compartilhado: boolean;
  iniciada_em: string | null;
  encerrada_em: string | null;
  onibus: { prefixo: string; placa: string; capacidade: number; situacao: string } | null;
  onibus_trocado_de?: string | null;
  troca_motivo?: string | null;
  trocado_em?: string | null;
  motorista: { usuario: { nome: string } | null } | null;
};

/** Viagens de uma data com escala, contagem de reservas e alertas do painel. */
export async function carregarDia(data: string): Promise<ViagemDoDia[]> {
  const supabase = await criarClienteServidor();
  const COLUNAS_VIAGEM = "id, viagem_modelo_id, nome, cidade, sentido, saida_em, prazo_em, abertura_em, status, ocorrencia_descricao, alocada_em";
  const comLinha = await supabase.from("viagens_dia").select(`${COLUNAS_VIAGEM}, adiantar_2030`).eq("data", data).order("saida_em");
  // Banco ainda sem as linhas: busca sem a coluna nova.
  const viagens = comLinha.error
    ? (await supabase.from("viagens_dia").select(COLUNAS_VIAGEM).eq("data", data).order("saida_em")).data?.map((v) => ({ ...v, adiantar_2030: false }))
    : comLinha.data;
  const ids = (viagens ?? []).map((v) => v.id);
  if (ids.length === 0) return [];
  const modelosR = await supabase.from("viagens_modelo").select("id, nome, volta_modelo_id, pode_adiantar");
  const modelos = (modelosR.data ?? []) as { id: string; nome: string; volta_modelo_id: string | null; pode_adiantar: boolean }[];
  const modeloPorId = new Map(modelos.map((m) => [m.id, m]));

  const COLUNAS_ONIBUS = "id, viagem_dia_id, onibus_id, motorista_id, extra, iniciada_em, encerrada_em, onibus(prefixo, placa, capacidade, situacao), motorista:motoristas(usuario:usuarios(nome))";
  const [escalaR, { data: reservas }, { data: freq }] = await Promise.all([
    supabase.from("viagem_dia_onibus").select(`${COLUNAS_ONIBUS}, compartilhado, onibus_trocado_de, troca_motivo, trocado_em`).in("viagem_dia_id", ids),
    supabase
      .from("reservas")
      .select("viagem_dia_id, viagem_dia_onibus_id, ponto_id, embarque:embarques(id)")
      .in("viagem_dia_id", ids)
      .eq("status", "ativa"),
    supabase.from("frequencia").select("viagem_dia_id, resultado").in("viagem_dia_id", ids),
  ]);
  const embarcou = (r: { embarque: unknown }) => (Array.isArray(r.embarque) ? r.embarque.length > 0 : !!r.embarque);
  const frequencia = freq ?? [];

  // Banco ainda sem a coluna "compartilhado": busca sem ela (nenhum ônibus compartilhado).
  const escala = escalaR.error
    ? (await supabase.from("viagem_dia_onibus").select(COLUNAS_ONIBUS).in("viagem_dia_id", ids)).data?.map((l) => ({ ...l, compartilhado: false }))
    : escalaR.data;
  const linhas = (escala ?? []) as unknown as LinhaOnibus[];
  // Placas dos ônibus trocados pelo motorista (para mostrar "antes: …").
  const trocados = [...new Set(linhas.map((l) => l.onibus_trocado_de).filter((x): x is string => !!x))];
  const placaAntes = new Map(
    trocados.length
      ? ((await supabase.from("onibus").select("id, prefixo, placa").in("id", trocados)).data ?? []).map((o) => [o.id, o.placa ?? o.prefixo])
      : [],
  );
  const res = reservas ?? [];
  const viagemPorId = new Map((viagens ?? []).map((v) => [v.id, v]));
  // Trechos de outras linhas que dividem o mesmo ônibus compartilhado (mesma cidade e sentido, até 30 min).
  const companheiros = (l: LinhaOnibus) => {
    const a = viagemPorId.get(l.viagem_dia_id);
    if (!l.compartilhado || !a) return [];
    return linhas.filter((m) => {
      const b = viagemPorId.get(m.viagem_dia_id);
      return (
        m.id !== l.id && m.compartilhado && m.onibus_id === l.onibus_id && !!b && b.id !== a.id && b.status !== "cancelada" &&
        b.cidade === a.cidade && b.sentido === a.sentido &&
        Math.abs(new Date(b.saida_em).getTime() - new Date(a.saida_em).getTime()) <= 30 * 60_000
      );
    });
  };

  return (viagens ?? []).map((v) => {
    const daViagem = res.filter((r) => r.viagem_dia_id === v.id);
    const modelo = modeloPorId.get(v.viagem_modelo_id);
    const volta = modelo?.volta_modelo_id ? (viagens ?? []).find((w) => w.viagem_modelo_id === modelo.volta_modelo_id) : undefined;
    const linhasDaVolta = modelos.filter((m) => m.volta_modelo_id === v.viagem_modelo_id).map((m) => m.nome);
    const onibus: OnibusDoDia[] = linhas
      .filter((l) => l.viagem_dia_id === v.id)
      .map((l) => ({
        id: l.id,
        onibus_id: l.onibus_id,
        prefixo: l.onibus?.prefixo ?? "?",
        placa: l.onibus?.placa ?? l.onibus?.prefixo ?? "?",
        capacidade: l.onibus?.capacidade ?? 0,
        situacao: l.onibus?.situacao ?? "ativo",
        motorista_id: l.motorista_id,
        motorista_nome: l.motorista?.usuario?.nome ?? null,
        extra: l.extra,
        compartilhado: l.compartilhado,
        outrasLinhas: companheiros(l).reduce((n, m) => n + res.filter((x) => x.viagem_dia_onibus_id === m.id).length, 0),
        alocados: daViagem.filter((r) => r.viagem_dia_onibus_id === l.id).length,
        embarcados: daViagem.filter((r) => r.viagem_dia_onibus_id === l.id && embarcou(r)).length,
        iniciada_em: l.iniciada_em,
        encerrada_em: l.encerrada_em,
        troca: l.onibus_trocado_de
          ? { placa_antes: placaAntes.get(l.onibus_trocado_de) ?? "?", motivo: l.troca_motivo ?? null, em: l.trocado_em ?? null }
          : null,
      }))
      .sort((a, b) => a.prefixo.localeCompare(b.prefixo, "pt-BR", { numeric: true }));

    // No ônibus compartilhado, os lugares desta linha descontam os alunos das outras linhas.
    const capacidade = onibus.reduce((s, o) => s + Math.max(0, o.capacidade - o.outrasLinhas), 0);
    const semPonto = daViagem.filter((r) => !r.ponto_id).length;
    const semOnibus = daViagem.filter((r) => !r.viagem_dia_onibus_id).length;
    const ativa = v.status !== "cancelada";
    const alertas: ViagemDoDia["alertas"] = [];
    if (ativa) {
      // O ônibus é escolhido conforme chegam as reservas: sem reserva, viagem sem ônibus não é problema.
      if (onibus.length === 0 && daViagem.length > 0) {
        alertas.push({ tipo: "erro", texto: `${daViagem.length} aluno(s) reservado(s) e nenhum ônibus escolhido.` });
      }
      if (daViagem.length > capacidade && onibus.length > 0) {
        alertas.push({ tipo: "erro", texto: `Excesso: ${daViagem.length - capacidade} aluno(s) além da capacidade.` });
      }
      for (const o of onibus) {
        if (o.compartilhado && o.alocados + o.outrasLinhas > o.capacidade) {
          alertas.push({ tipo: "erro", texto: `Ônibus ${o.placa} compartilhado: ${o.alocados + o.outrasLinhas} alunos nas linhas para ${o.capacidade} lugares.` });
        }
        if (!o.motorista_id) alertas.push({ tipo: "alerta", texto: `Ônibus ${o.placa} sem motorista.` });
        if (o.situacao === "manutencao") alertas.push({ tipo: "erro", texto: `Ônibus ${o.placa} está em manutenção.` });
      }
      if (semPonto > 0) alertas.push({ tipo: "alerta", texto: `${semPonto} aluno(s) sem ponto de embarque.` });
      if (v.status !== "agendada" && semOnibus > 0) {
        alertas.push({ tipo: "alerta", texto: `${semOnibus} aluno(s) sem ônibus. Use “Realocar alunos”.` });
      }
    }

    return {
      ...(v as Omit<ViagemDoDia, "onibus" | "reservas" | "capacidade" | "semPonto" | "semOnibus" | "embarcados" | "faltas" | "naoRetornou" | "alertas" | "voltaDaLinha" | "podeAdiantar" | "linhas">),
      voltaDaLinha: volta ? { id: volta.id, saida_em: volta.saida_em, nome: volta.nome } : null,
      // A permissão para adiantar fica na volta das 22:00 das linhas que podem adiantar.
      podeAdiantar: v.sentido === "volta" && modelos.some((m) => m.pode_adiantar && m.volta_modelo_id === v.viagem_modelo_id),
      linhas: linhasDaVolta,
      onibus,
      reservas: daViagem.length,
      capacidade,
      semPonto,
      semOnibus,
      embarcados: daViagem.filter(embarcou).length,
      faltas: frequencia.filter((f) => f.viagem_dia_id === v.id && f.resultado === "falta").length,
      naoRetornou: frequencia.filter((f) => f.viagem_dia_id === v.id && f.resultado === "nao_retornou").length,
      alertas,
    };
  });
}
