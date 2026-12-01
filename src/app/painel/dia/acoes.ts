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
 * Distribui de novo os alunos da viagem nos ônibus dela (agrupando por ponto).
 * Com o prazo aberto ninguém é avisado; com o prazo fechado, avisa quem mudou.
 * Retorna se houve aviso.
 */
async function redistribuir(supabase: Cliente, viagem: string): Promise<"previa" | "avisados" | "nada"> {
  const { data: v } = await supabase.from("viagens_dia").select("status").eq("id", viagem).single();
  if (v?.status !== "agendada" && v?.status !== "prazo_fechado") return "nada";
  const { error } = await supabase.rpc("alocar_viagem", { p_viagem: viagem });
  if (error) throw error;
  return v.status === "agendada" ? "previa" : "avisados";
}

/** Coloca um ônibus (e motorista) numa viagem do dia e já distribui os alunos. O primeiro é o "escolhido"; os seguintes, extras. */
async function colocarOnibus(supabase: Cliente, viagem: string, onibus: string, motorista: string | null, compartilhado = false): Promise<string> {
  const { count } = await supabase.from("viagem_dia_onibus").select("id", { count: "exact", head: true }).eq("viagem_dia_id", viagem);
  const { error } = await supabase
    .from("viagem_dia_onibus")
    // "compartilhado" só vai quando marcado (funciona também antes de o banco ter a coluna).
    .insert({ viagem_dia_id: viagem, onibus_id: onibus, motorista_id: motorista, extra: (count ?? 0) > 0, ...(compartilhado ? { compartilhado: true } : {}) });
  if (error) {
    if (error.code === "23505") throw new ErroValidacao("Este ônibus já está nesta viagem.");
    throw error;
  }
  const r = await redistribuir(supabase, viagem);
  const qual = compartilhado ? "Ônibus compartilhado colocado" : count ? "Ônibus extra adicionado" : "Ônibus escolhido";
  if (r === "avisados") return `${qual}. Os alunos foram distribuídos e quem mudou de ônibus foi avisado.`;
  if (r === "previa") return `${qual}. Os alunos já foram distribuídos; o aviso “Seu ônibus” sai quando o prazo fechar.`;
  return `${qual}.`;
}

export async function adicionarOnibusDia(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const viagem = campoObrigatorio(fd, "viagem_dia_id", "Viagem");
    const onibus = campoObrigatorio(fd, "onibus_id", "Ônibus");
    const motorista = campo(fd, "motorista_id");
    let ok = await colocarOnibus(supabase, viagem, onibus, motorista, fd.get("compartilhado") === "on");

    // Linha: o banco já colocou o mesmo ônibus e motorista na volta da linha.
    const { data: vd } = await supabase.from("viagens_dia").select("data, viagem_modelo_id").eq("id", viagem).single();
    if (vd) {
      const { data: m } = await supabase.from("viagens_modelo").select("volta_modelo_id").eq("id", vd.viagem_modelo_id).maybeSingle();
      const voltaId = (m as { volta_modelo_id?: string | null } | null)?.volta_modelo_id;
      if (voltaId) {
        const { data: w } = await supabase.from("viagens_dia").select("id, saida_em").eq("viagem_modelo_id", voltaId).eq("data", vd.data).maybeSingle();
        if (w) {
          const { count } = await supabase.from("viagem_dia_onibus").select("id", { count: "exact", head: true }).eq("viagem_dia_id", w.id).eq("onibus_id", onibus);
          const hora = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(new Date(w.saida_em));
          ok += count ? ` Ele faz também a volta das ${hora}.` : ` Na volta das ${hora} ele não entrou (conflito de horário ou a volta já começou).`;
        }
      }
    }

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
    const id = campoObrigatorio(fd, "id", "id");
    const { data: x } = await supabase.from("viagem_dia_onibus").select("viagem_dia_id").eq("id", id).single();
    const { error } = await supabase.from("viagem_dia_onibus").delete().eq("id", id);
    if (error) throw error;
    // Quem estava nesse ônibus vai para os que ficaram.
    const r = x ? await redistribuir(supabase, x.viagem_dia_id) : "nada";
    atualizar();
    return { ok: r === "nada" ? "Ônibus removido da viagem." : "Ônibus removido. Os alunos foram redistribuídos nos ônibus que ficaram." };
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

/** Permissão para adiantar rota: a linha que pode adiantar a volta das 22:00 para 20:30 neste dia (uma por dia). */
export async function marcarAdiantar(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const marcar = fd.get("marcar") === "sim";
    const { error } = await supabase.rpc("definir_adiantar_2030", { p_viagem: campoObrigatorio(fd, "id", "id"), p_marcar: marcar });
    if (error) throw error;
    atualizar();
    return { ok: marcar ? "Permissão dada. O motorista da linha foi avisado." : "Permissão retirada." };
  });
}
