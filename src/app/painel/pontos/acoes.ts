"use server";

import { revalidatePath } from "next/cache";
import { sessaoComPerfil } from "@/lib/auth";
import { criarClienteServidor } from "@/lib/supabase/server";
import { campo, campoObrigatorio, ErroValidacao, executar, type Estado } from "@/lib/acoes";

const atualizar = () => revalidatePath("/painel/pontos");

function numeroOuNulo(v: string | null, rotulo: string) {
  if (v === null) return null;
  const n = Number(v.replace(",", "."));
  if (!Number.isFinite(n)) throw new ErroValidacao(`${rotulo} inválida.`);
  return n;
}

/** Cadastro geral do ponto: nome, cidade e endereço. Em quais viagens ele entra é escolhido em "Pontos de cada viagem". */
export async function salvarPonto(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const id = campo(fd, "id");
    const cidade = campoObrigatorio(fd, "cidade", "Cidade");
    if (!["italva", "campos", "itaperuna"].includes(cidade)) throw new ErroValidacao("Escolha a cidade do ponto.");
    const dados = {
      nome: campoObrigatorio(fd, "nome", "Nome"),
      cidade,
      endereco: campo(fd, "endereco"),
      lat: numeroOuNulo(campo(fd, "lat"), "Latitude"),
      lng: numeroOuNulo(campo(fd, "lng"), "Longitude"),
      ativo: fd.get("ativo") === "on",
    };
    if (id) {
      // Mudou de cidade: sai das viagens em que já estava (lá ele não serve mais).
      const { data: antes } = await supabase.from("pontos").select("cidade").eq("id", id).single();
      const { error } = await supabase.from("pontos").update({ ...dados, ...(antes && antes.cidade !== cidade ? { linha: null } : {}) }).eq("id", id);
      if (error) throw error;
      if (antes && antes.cidade !== cidade) await supabase.from("viagem_pontos").delete().eq("ponto_id", id);
    } else {
      const { error } = await supabase.from("pontos").insert(dados);
      if (error) throw error;
    }
    atualizar();
    return { ok: id ? "Ponto atualizado." : "Ponto cadastrado. Agora coloque-o nas viagens em “Pontos de cada viagem”." };
  });
}

export async function excluirPonto(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { error } = await supabase.from("pontos").delete().eq("id", campoObrigatorio(fd, "id", "id"));
    if (error) throw error;
    atualizar();
  });
}

type Tipo = "embarque" | "desembarque";
const tipoDe = (fd: FormData): Tipo => {
  const t = campoObrigatorio(fd, "tipo", "Tipo");
  if (t !== "embarque" && t !== "desembarque") throw new ErroValidacao("Tipo inválido.");
  return t;
};

/** Cidade onde fica o ponto de embarque/desembarque da viagem (ida: embarca em Italva; volta: embarca na cidade). */
function cidadeDoTipo(modelo: { cidade: string; sentido: string }, tipo: Tipo) {
  return (modelo.sentido === "ida") === (tipo === "embarque") ? "italva" : modelo.cidade;
}

/** Coloca um ou vários pontos no fim da lista de embarque ou desembarque da viagem. */
export async function adicionarPontoViagem(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const modelo = campoObrigatorio(fd, "viagem_modelo_id", "Viagem");
    const tipo = tipoDe(fd);
    const pontos = fd.getAll("ponto_id").map(String).filter(Boolean);
    if (pontos.length === 0) throw new ErroValidacao("Escolha o ponto.");

    const { data: vm } = await supabase.from("viagens_modelo").select("cidade, sentido").eq("id", modelo).single();
    if (!vm) throw new ErroValidacao("Viagem não encontrada.");
    const cidade = cidadeDoTipo(vm, tipo);
    const { data: validos } = await supabase.from("pontos").select("id").in("id", pontos).eq("cidade", cidade);
    if ((validos ?? []).length !== pontos.length) throw new ErroValidacao("Esse ponto não fica na cidade certa para esta viagem.");

    const { data: ult } = await supabase
      .from("viagem_pontos")
      .select("ordem")
      .eq("viagem_modelo_id", modelo)
      .eq("tipo", tipo)
      .order("ordem", { ascending: false })
      .limit(1)
      .maybeSingle();
    const base = ult?.ordem ?? 0;
    const { error } = await supabase
      .from("viagem_pontos")
      .insert(pontos.map((p, i) => ({ viagem_modelo_id: modelo, ponto_id: p, tipo, ordem: base + i + 1 })));
    if (error) {
      if (error.code === "23505") throw new ErroValidacao("Esse ponto já está na lista.");
      throw error;
    }
    atualizar();
    return { ok: pontos.length > 1 ? `${pontos.length} pontos adicionados.` : "Ponto adicionado." };
  });
}

/** Sobe ou desce um ponto na lista da viagem (troca de lugar com o vizinho). */
export async function moverPontoViagem(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const id = campoObrigatorio(fd, "id", "id");
    const subir = campo(fd, "direcao") === "subir";
    const { data: atual } = await supabase.from("viagem_pontos").select("id, viagem_modelo_id, tipo").eq("id", id).single();
    if (!atual) throw new ErroValidacao("Ponto não encontrado nesta viagem.");
    const { data: lista } = await supabase
      .from("viagem_pontos")
      .select("id, ordem")
      .eq("viagem_modelo_id", atual.viagem_modelo_id)
      .eq("tipo", atual.tipo)
      .order("ordem")
      .order("id");
    const ordem = (lista ?? []).map((x) => x.id);
    const i = ordem.indexOf(id);
    const j = subir ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= ordem.length) return { ok: "Salvo com sucesso." };
    [ordem[i], ordem[j]] = [ordem[j], ordem[i]];
    await renumerar(supabase, ordem, lista ?? []);
    atualizar();
    return { ok: "Salvo com sucesso." };
  });
}

/** Grava a ordem 1, 2, 3… só onde mudou. */
async function renumerar(supabase: Awaited<ReturnType<typeof criarClienteServidor>>, ids: string[], antes: { id: string; ordem: number }[]) {
  const ordemAntes = new Map(antes.map((x) => [x.id, x.ordem]));
  for (const [k, id] of ids.entries()) {
    if (ordemAntes.get(id) === k + 1) continue;
    const { error } = await supabase.from("viagem_pontos").update({ ordem: k + 1 }).eq("id", id);
    if (error) throw error;
  }
}

export async function removerPontoViagem(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const { error } = await supabase.from("viagem_pontos").delete().eq("id", campoObrigatorio(fd, "id", "id"));
    if (error) throw error;
    atualizar();
    return { ok: "Ponto tirado desta viagem." };
  });
}

/** Copia os pontos (embarque e desembarque, com a ordem) de outra viagem da mesma cidade e sentido, substituindo os atuais. */
export async function copiarPontosViagem(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("semtransp");
    const supabase = await criarClienteServidor();
    const destino = campoObrigatorio(fd, "viagem_modelo_id", "Viagem");
    const origem = campoObrigatorio(fd, "origem_id", "Viagem de onde copiar");
    if (origem === destino) throw new ErroValidacao("Escolha outra viagem.");
    const { data: vms } = await supabase.from("viagens_modelo").select("id, cidade, sentido").in("id", [origem, destino]);
    const a = vms?.find((x) => x.id === origem);
    const b = vms?.find((x) => x.id === destino);
    if (!a || !b || a.cidade !== b.cidade || a.sentido !== b.sentido) throw new ErroValidacao("Só dá para copiar de uma viagem da mesma cidade e do mesmo sentido.");
    const { data: deOrigem } = await supabase.from("viagem_pontos").select("ponto_id, tipo, ordem").eq("viagem_modelo_id", origem);
    if (!deOrigem?.length) throw new ErroValidacao("A viagem escolhida ainda não tem pontos.");
    const { error: e1 } = await supabase.from("viagem_pontos").delete().eq("viagem_modelo_id", destino);
    if (e1) throw e1;
    const { error: e2 } = await supabase.from("viagem_pontos").insert(deOrigem.map((x) => ({ ...x, viagem_modelo_id: destino })));
    if (e2) throw e2;
    atualizar();
    return { ok: `${deOrigem.length} ponto(s) copiado(s).` };
  });
}
