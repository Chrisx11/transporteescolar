"use server";

import { revalidatePath } from "next/cache";
import { sessaoComPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { mensagemErro } from "@/lib/acoes";

/** O motorista da linha com a permissão libera a volta 20:30 de Itaperuna. Ônibus e mínimo vêm do banco. */
export async function liberarVolta2030(): Promise<{ ok: true } | { ok: false; erro: string }> {
  try {
    await sessaoComPerfil("motorista");
    const supabase = await criarClienteServidor();
    const { error } = await supabase.rpc("liberar_volta_2030");
    if (error) return { ok: false, erro: mensagemErro(error) };
    revalidatePath("/app/motorista");
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}
