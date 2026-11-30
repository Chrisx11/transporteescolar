"use server";

import { revalidatePath } from "next/cache";
import { sessaoComPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { campo, campoObrigatorio, ErroValidacao, executar, type Estado } from "@/lib/acoes";

function numeroOuNulo(v: string | null, rotulo: string) {
  if (v === null) return null;
  const n = Number(v.replace(",", "."));
  if (!Number.isFinite(n)) throw new ErroValidacao(`${rotulo} inválida.`);
  return n;
}

export async function salvarPonto(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const id = campo(fd, "id");
    const dados = {
      nome: campoObrigatorio(fd, "nome", "Nome"),
      cidade: campoObrigatorio(fd, "cidade", "Ida ou volta"),
      linha: campoObrigatorio(fd, "linha", "Linha (Campos ou Itaperuna)"),
      endereco: campo(fd, "endereco"),
      lat: numeroOuNulo(campo(fd, "lat"), "Latitude"),
      lng: numeroOuNulo(campo(fd, "lng"), "Longitude"),
      ordem: Number(campo(fd, "ordem") ?? 0),
      ordem_desembarque: campo(fd, "ordem_desembarque") === null ? null : Number(campo(fd, "ordem_desembarque")),
      ativo: fd.get("ativo") === "on",
      embarque: fd.get("embarque") === "on",
      desembarque: fd.get("desembarque") === "on",
    };
    if (!dados.embarque && !dados.desembarque) throw new ErroValidacao("Marque se o ponto serve para embarque, desembarque ou os dois.");
    const { error } = id
      ? await supabase.from("pontos").update(dados).eq("id", id)
      : await supabase.from("pontos").insert(dados);
    if (error) throw error;
    revalidatePath("/painel/pontos");
    return { ok: id ? "Ponto atualizado." : "Ponto cadastrado." };
  });
}

export async function excluirPonto(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { error } = await supabase.from("pontos").delete().eq("id", campoObrigatorio(fd, "id", "id"));
    if (error) throw error;
    revalidatePath("/painel/pontos");
  });
}
