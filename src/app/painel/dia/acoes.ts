"use server";

import { revalidatePath } from "next/cache";
import { sessaoComPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { campo, campoObrigatorio, ErroValidacao, executar, type Estado } from "@/lib/acoes";
import { hojeSP } from "@/lib/tempo";

const atualizar = () => revalidatePath("/painel/dia", "layout");

/** Cria as viagens de hoje até a data escolhida no painel (no mínimo 7 dias, no máximo 60). */
export async function gerarViagens(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const ate = campo(fd, "ate");
    const hoje = hojeSP();
    const dias = ate && /^\d{4}-\d{2}-\d{2}$/.test(ate) ? Math.round((Date.parse(ate) - Date.parse(hoje)) / 86_400_000) : 0;
    if (dias > 60) throw new ErroValidacao("Dá para criar viagens com até 60 dias de antecedência.");
    const supabase = await criarClienteServidor();
    const { data, error } = await supabase.rpc("gerar_viagens_dia", { p_dias: Math.max(7, dias) });
    if (error) throw error;
    atualizar();
    return { ok: data ? `${data} viagem(ns) criada(s).` : "As viagens até esta data já estavam criadas." };
  });
}

type Cliente = Awaited<ReturnType<typeof criarClienteServidor>>;

/**
 * Coloca um ônibus (e motorista) numa viagem do dia. O primeiro é o "escolhido";
 * os seguintes são extras. Se o prazo já fechou e era o primeiro, distribui os
 * alunos nele e avisa "Seu ônibus".
 */
async function colocarOnibus(supabase: Cliente, viagem: string, onibus: string, motorista: string | null): Promise<"escolhido" | "alocado" | "extra"> {
  const { count } = await supabase.from("viagem_dia_onibus").select("id", { count: "exact", head: true }).eq("viagem_dia_id", viagem);
  const { error } = await supabase.from("viagem_dia_onibus").insert({ viagem_dia_id: viagem, onibus_id: onibus, motorista_id: motorista, extra: (count ?? 0) > 0 });
  if (error) {
    if (error.code === "23505") throw new ErroValidacao("Este ônibus já está nesta viagem.");
    throw error;
  }
  if (count) return "extra";
  const { data: v } = await supabase.from("viagens_dia").select("status").eq("id", viagem).single();
  if (v?.status === "prazo_fechado") {
    const { error: e2 } = await supabase.rpc("alocar_viagem", { p_viagem: viagem });
    if (e2) throw e2;
    return "alocado";
  }
  return "escolhido";
}

const TEXTO = {
  escolhido: "Ônibus escolhido. Quando o prazo fechar, os alunos são colocados nele.",
  alocado: "Ônibus escolhido. Os alunos foram colocados nele e avisados.",
  extra: "Ônibus extra adicionado. Use “Realocar alunos” para distribuir de novo.",
};

export async function adicionarOnibusDia(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const viagem = campoObrigatorio(fd, "viagem_dia_id", "Viagem");
    const onibus = campoObrigatorio(fd, "onibus_id", "Ônibus");
    const motorista = campo(fd, "motorista_id");
    const r = await colocarOnibus(supabase, viagem, onibus, motorista);
    let ok = TEXTO[r];

    // Ida e volta casadas: o mesmo ônibus e motorista também na viagem par (ex.: ida 16:30 e volta 22:00).
    const par = campo(fd, "par_viagem_id");
    if (par && par !== viagem) {
      const { data: p } = await supabase.from("viagens_dia").select("nome, saida_em").eq("id", par).single();
      const nomePar = p ? `${p.nome} (${new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(new Date(p.saida_em))})` : "viagem par";
      try {
        await colocarOnibus(supabase, par, onibus, motorista);
        ok += ` Também colocado em ${nomePar}.`;
      } catch (e) {
        const msg = e instanceof ErroValidacao ? e.message : ((e as { message?: string }).message ?? "erro");
        ok += ` Em ${nomePar} não deu: ${msg}`;
      }
    }
    atualizar();
    return { ok };
  });
}

export async function trocarMotoristaDia(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { error } = await supabase
      .from("viagem_dia_onibus")
      .update({ motorista_id: campo(fd, "motorista_id") })
      .eq("id", campoObrigatorio(fd, "id", "id"));
    if (error) throw error;
    atualizar();
    return { ok: "Motorista atualizado." };
  });
}

export async function removerOnibusDia(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { error } = await supabase.from("viagem_dia_onibus").delete().eq("id", campoObrigatorio(fd, "id", "id"));
    if (error) throw error;
    atualizar();
    return { ok: "Ônibus removido da viagem." };
  });
}

export async function realocar(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { data, error } = await supabase.rpc("alocar_viagem", { p_viagem: campoObrigatorio(fd, "id", "id") });
    if (error) throw error;
    atualizar();
    return { ok: `${data ?? 0} aluno(s) distribuído(s) entre os ônibus.` };
  });
}

export async function reaplicarEscala(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { error } = await supabase.rpc("reaplicar_escala", { p_viagem: campoObrigatorio(fd, "id", "id") });
    if (error) throw error;
    atualizar();
    return { ok: "Escala modelo reaplicada nesta viagem." };
  });
}

export async function cancelarViagem(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { data, error } = await supabase.rpc("cancelar_viagem", {
      p_viagem: campoObrigatorio(fd, "id", "id"),
      p_motivo: campoObrigatorio(fd, "motivo", "Motivo"),
    });
    if (error) throw error;
    atualizar();
    return { ok: `Viagem cancelada. ${data ?? 0} aluno(s) avisado(s).` };
  });
}

/** Viagem com ocorrência (RN16): anula faltas e "não retornou" e avisa os alunos. */
export async function marcarOcorrencia(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { data, error } = await supabase.rpc("marcar_ocorrencia", {
      p_viagem: campoObrigatorio(fd, "id", "id"),
      p_descricao: campoObrigatorio(fd, "descricao", "Descrição"),
    });
    if (error) throw error;
    atualizar();
    return { ok: `Ocorrência registrada. Faltas anuladas e ${data ?? 0} aluno(s) avisado(s).` };
  });
}

/** Move todos os alunos de um ponto de embarque para outro ônibus da mesma viagem. */
export async function moverPonto(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const ponto = campo(fd, "ponto_id");
    const { data, error } = await supabase.rpc("mover_ponto", {
      p_viagem: campoObrigatorio(fd, "viagem_id", "Viagem"),
      p_ponto: ponto === "sem" ? null : ponto,
      p_destino: campoObrigatorio(fd, "destino", "Ônibus"),
    });
    if (error) throw error;
    atualizar();
    return { ok: `${data ?? 0} aluno(s) movido(s).` };
  });
}

export async function moverReserva(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { error } = await supabase.rpc("mover_reserva", {
      p_reserva: campoObrigatorio(fd, "reserva_id", "Reserva"),
      p_destino: campoObrigatorio(fd, "destino", "Ônibus"),
    });
    if (error) throw error;
    atualizar();
    return { ok: "Aluno movido." };
  });
}

/** Traz para esta viagem os alunos de outras do mesmo horário (poucos alunos em cada uma). */
export async function juntarViagens(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const destino = campoObrigatorio(fd, "id", "Viagem");
    const origens = fd.getAll("origens").map(String).filter(Boolean);
    if (origens.length === 0) throw new ErroValidacao("Marque as viagens que vão junto.");
    const supabase = await criarClienteServidor();
    const { data, error } = await supabase.rpc("juntar_viagens", { p_destino: destino, p_origens: origens });
    if (error) throw error;
    atualizar();
    return { ok: `Viagens unidas: ${data ?? 0} aluno(s) trazido(s) e avisado(s).` };
  });
}
