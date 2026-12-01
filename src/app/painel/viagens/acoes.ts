"use server";

import { revalidatePath } from "next/cache";
import { sessaoComPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { campo, campoObrigatorio, ErroValidacao, executar, type Estado } from "@/lib/acoes";

export async function salvarViagemModelo(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const id = campo(fd, "id");
    const sentido = campoObrigatorio(fd, "sentido", "Sentido");
    const condicional = fd.get("condicional") === "on";
    const semPrazo = sentido === "deslocamento_vazio" || condicional;
    const dias = fd.getAll("dias_semana").map(Number).filter((d) => d >= 1 && d <= 7);
    if (dias.length === 0) throw new ErroValidacao("Marque pelo menos um dia da semana.");

    const km = campo(fd, "km_estimado");
    const kmVazio = campo(fd, "km_retorno_vazio");
    const dados = {
      cidade: campoObrigatorio(fd, "cidade", "Cidade"),
      nome: campoObrigatorio(fd, "nome", "Nome"),
      sentido,
      hora_saida: campoObrigatorio(fd, "hora_saida", "Horário de saída"),
      duracao_min: Number(campoObrigatorio(fd, "duracao_min", "Duração")),
      prazo_tipo: semPrazo ? null : campoObrigatorio(fd, "prazo_tipo", "Tipo de prazo"),
      prazo_hora: semPrazo ? null : campoObrigatorio(fd, "prazo_hora", "Hora do prazo"),
      dias_semana: dias,
      condicional,
      bloqueia_ao_lotar: sentido === "volta" && fd.get("bloqueia_ao_lotar") === "on",
      km_estimado: km === null ? null : Number(km.replace(",", ".")),
      km_retorno_vazio: kmVazio === null ? 0 : Number(kmVazio.replace(",", ".")),
      ativa: fd.get("ativa") === "on",
      // Linha: a ida guarda a volta que o mesmo ônibus faz (vazio = volta vazio).
      volta_modelo_id: sentido === "ida" ? campo(fd, "volta_modelo_id") : null,
      pode_adiantar: sentido === "ida" && fd.get("pode_adiantar") === "on",
    };
    if (dados.prazo_tipo === "mesmo_dia" && dados.prazo_hora && dados.prazo_hora >= dados.hora_saida) {
      throw new ErroValidacao("O prazo do mesmo dia precisa ser antes do horário de saída.");
    }

    const supabase = await criarClienteServidor();
    const { error } = id
      ? await supabase.from("viagens_modelo").update(dados).eq("id", id)
      : await supabase.from("viagens_modelo").insert(dados);
    if (error) throw error;
    revalidatePath("/painel/viagens");
    return {
      ok: id
        ? "Salvo, também nas viagens de hoje e dos próximos dias que ainda não aconteceram."
        : sentido === "ida"
          ? "Linha cadastrada. As viagens de hoje e dos próximos dias já foram criadas."
          : "Horário cadastrado. As viagens de hoje e dos próximos dias já foram criadas.",
    };
  });
}

type Cliente = Awaited<ReturnType<typeof criarClienteServidor>>;

/**
 * Fase de testes: exclui tudo o que veio do modelo — viagens do dia, reservas
 * (ativas ou não), embarques e frequência. Devolve quantas reservas ativas havia.
 */
async function apagarModelo(supabase: Cliente, id: string): Promise<number> {
  const { data: geradas, error: e1 } = await supabase.from("viagens_dia").select("id").eq("viagem_modelo_id", id);
    if (e1) throw e1;
    const ids = (geradas ?? []).map((v) => v.id);
    let ativas = 0;
    if (ids.length > 0) {
      const { count, error: e2 } = await supabase
        .from("reservas")
        .select("id", { count: "exact", head: true })
        .in("viagem_dia_id", ids)
        .eq("status", "ativa");
      if (e2) throw e2;
      ativas = count ?? 0;
      const { error: e3 } = await supabase.from("viagens_dia").delete().in("id", ids);
      if (e3) throw e3;
    }

    const { error } = await supabase.from("viagens_modelo").delete().eq("id", id);
    if (error) throw error;
    return ativas;
}

export async function excluirViagemModelo(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const id = campoObrigatorio(fd, "id", "id");
    // Linha: apaga também a volta dela.
    const { data: m } = await supabase.from("viagens_modelo").select("volta_modelo_id").eq("id", id).maybeSingle();
    let ativas = await apagarModelo(supabase, id);
    if (m?.volta_modelo_id) ativas += await apagarModelo(supabase, m.volta_modelo_id);
    revalidatePath("/painel/viagens");
    revalidatePath("/painel/dia");
    revalidatePath("/app");
    return { ok: ativas ? `Excluída, junto com ${ativas} reserva(s) ativa(s).` : "Excluída." };
  });
}

const numero = (v: string | null) => (v === null ? null : Number(v.replace(",", ".")));

/**
 * Linha = a ida e, se tiver, a volta do mesmo ônibus, salvas juntas. A volta leva o
 * nome da linha. Desmarcar "tem volta" apaga a volta (e as reservas nela).
 */
export async function salvarLinha(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const id = campo(fd, "id");
    const cidade = campoObrigatorio(fd, "cidade", "Cidade");
    const nome = campoObrigatorio(fd, "nome", "Nome da linha");
    const dias = fd.getAll("dias_semana").map(Number).filter((d) => d >= 1 && d <= 7);
    if (dias.length === 0) throw new ErroValidacao("Marque pelo menos um dia da semana.");
    const ativa = fd.get("ativa") === "on";
    const temVolta = fd.get("tem_volta") === "on";

    const trecho = (p: "" | "volta_") => {
      const hora = campoObrigatorio(fd, `${p}hora_saida`, p ? "Saída da volta" : "Saída da ida");
      const prazoTipo = campoObrigatorio(fd, `${p}prazo_tipo`, "Dia do prazo");
      const prazoHora = campoObrigatorio(fd, `${p}prazo_hora`, "Hora do prazo");
      if (prazoTipo === "mesmo_dia" && prazoHora >= hora) {
        throw new ErroValidacao(`O prazo ${p ? "da volta" : "da ida"} no mesmo dia precisa ser antes da saída.`);
      }
      return {
        cidade,
        nome,
        hora_saida: hora,
        duracao_min: Number(campoObrigatorio(fd, `${p}duracao_min`, "Duração")),
        prazo_tipo: prazoTipo,
        prazo_hora: prazoHora,
        dias_semana: dias,
        condicional: false,
        ativa,
      };
    };
    const ida = {
      ...trecho(""),
      sentido: "ida",
      km_estimado: numero(campo(fd, "km_estimado")),
      km_retorno_vazio: temVolta ? 0 : (numero(campo(fd, "km_retorno_vazio")) ?? 0),
      bloqueia_ao_lotar: false,
      pode_adiantar: temVolta && fd.get("pode_adiantar") === "on",
    };

    const { data: antes } = id ? await supabase.from("viagens_modelo").select("volta_modelo_id").eq("id", id).maybeSingle() : { data: null };
    let voltaId: string | null = antes?.volta_modelo_id ?? null;
    if (temVolta) {
      const volta = {
        ...trecho("volta_"),
        sentido: "volta",
        km_estimado: numero(campo(fd, "volta_km_estimado")),
        km_retorno_vazio: 0,
        bloqueia_ao_lotar: fd.get("volta_bloqueia_ao_lotar") === "on",
      };
      if (voltaId) {
        const { error } = await supabase.from("viagens_modelo").update(volta).eq("id", voltaId);
        if (error) throw error;
      } else {
        const { data: nova, error } = await supabase.from("viagens_modelo").insert(volta).select("id").single();
        if (error) throw error;
        voltaId = nova.id;
      }
    }

    const dadosIda = { ...ida, volta_modelo_id: temVolta ? voltaId : null };
    const { error } = id
      ? await supabase.from("viagens_modelo").update(dadosIda).eq("id", id)
      : await supabase.from("viagens_modelo").insert(dadosIda);
    if (error) throw error;

    let aviso = "";
    if (!temVolta && antes?.volta_modelo_id) {
      const ativas = await apagarModelo(supabase, antes.volta_modelo_id);
      aviso = ativas ? ` A volta foi apagada, com ${ativas} reserva(s).` : " A volta foi apagada.";
    }
    revalidatePath("/painel/viagens");
    revalidatePath("/painel/dia");
    revalidatePath("/app");
    return { ok: (id ? "Linha salva, também nas viagens que ainda não aconteceram." : "Linha cadastrada. As viagens dos próximos dias já foram criadas.") + aviso };
  });
}
