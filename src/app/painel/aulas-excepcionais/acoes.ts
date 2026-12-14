"use server";

import { revalidatePath } from "next/cache";
import { sessaoComPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { campoObrigatorio, ErroValidacao, executar, type Estado } from "@/lib/acoes";

const atualizar = () => {
  revalidatePath("/painel/aulas-excepcionais");
  revalidatePath("/painel/dia", "layout");
};

/** Libera sábados e domingos para as viagens escolhidas (data já liberada: substitui). */
export async function liberarAulas(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const datas = fd.getAll("datas").map(String).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    const viagens = fd.getAll("viagens").map(String);
    if (!datas.length) throw new ErroValidacao("Escolha no calendário pelo menos um sábado ou domingo.");
    if (!viagens.length) throw new ErroValidacao("Marque pelo menos uma viagem.");
    const supabase = await criarClienteServidor();
    const { data, error } = await supabase.rpc("liberar_aulas_excepcionais", {
      p_datas: datas,
      p_motivo: campoObrigatorio(fd, "motivo", "Motivo"),
      p_viagens: viagens,
      p_para_todos: fd.get("para_todos") === "sim",
    });
    if (error) throw error;
    atualizar();
    return { ok: data === 1 ? "Dia liberado." : `${data} dias liberados.` };
  });
}

export async function retirarAula(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { error } = await supabase.rpc("retirar_aula_excepcional", { p_data: campoObrigatorio(fd, "data", "Data") });
    if (error) throw error;
    atualizar();
    return { ok: "Liberação retirada." };
  });
}
