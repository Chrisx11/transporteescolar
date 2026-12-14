"use server";

import { revalidatePath } from "next/cache";
import { sessaoComPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { mensagemErro } from "@/lib/acoes";

const TIPOS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const MAX_MB = 8;

/** Prepara o envio do comprovante direto ao bucket privado "documentos", na pasta do aluno. */
export async function iniciarEnvioRenovacao(tipo: string, tamanho: number): Promise<{ ok: true; path: string; token: string } | { ok: false; erro: string }> {
  try {
    const sessao = await sessaoComPerfil("aluno");
    const ext = TIPOS[tipo];
    if (!ext) return { ok: false, erro: "O comprovante precisa ser foto (JPG, PNG) ou PDF." };
    if (tamanho > MAX_MB * 1024 * 1024) return { ok: false, erro: `O comprovante pode ter até ${MAX_MB} MB.` };
    const path = `${sessao.id}/renovacao-${Date.now()}.${ext}`;
    const { data, error } = await criarClienteAdmin().storage.from("documentos").createSignedUploadUrl(path);
    if (error || !data) return { ok: false, erro: "Não foi possível preparar o envio. Tente de novo." };
    return { ok: true, path, token: data.token };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}

export async function enviarRenovacao(comprovante: string, observacao: string): Promise<{ ok: true } | { ok: false; erro: string }> {
  try {
    const sessao = await sessaoComPerfil("aluno");
    const supabase = await criarClienteServidor();
    const { error } = await supabase.rpc("enviar_renovacao", { p_comprovante: comprovante, p_observacao: observacao });
    if (error) {
      // O arquivo fica órfão se o pedido não foi aceito. Só apaga o que é deste aluno e não está em uso num pedido.
      if (comprovante.startsWith(`${sessao.id}/renovacao-`) && !comprovante.includes("..")) {
        const admin = criarClienteAdmin();
        const [{ data: pedido }, { data: cadastro }] = await Promise.all([
          admin.from("renovacoes_matricula").select("id").eq("comprovante_path", comprovante).limit(1),
          admin.from("alunos").select("usuario_id").eq("comprovante_path", comprovante).limit(1),
        ]);
        if (pedido?.length === 0 && cadastro?.length === 0) await admin.storage.from("documentos").remove([comprovante]);
      }
      return { ok: false, erro: mensagemErro(error) };
    }
    revalidatePath("/app", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: (e as Error).message };
  }
}
