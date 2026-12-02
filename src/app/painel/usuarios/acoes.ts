"use server";

import { revalidatePath } from "next/cache";
import { sessaoComPerfil } from "@/lib/auth";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { criarClienteServidor } from "@/lib/supabase/server";
import { campo, campoObrigatorio, ErroValidacao, executar, type Estado } from "@/lib/acoes";
import { atualizarUsuario, criarUsuario, definirAtivo, redefinirSenhaProvisoria } from "@/lib/usuarios";
import type { Perfil } from "@/lib/rotulos";

/** O Admin cria o login da equipe das secretarias e dos motoristas (alunos: SEMEDUC e Pedidos de passe). */
const PERFIS_EQUIPE: Perfil[] = ["semeduc", "semtransp", "motorista", "admin"];

export async function salvarUsuarioEquipe(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("admin");
    const id = campo(fd, "id");
    const contato = {
      nome: campoObrigatorio(fd, "nome", "Nome"),
      email: campo(fd, "email"),
      telefone: campo(fd, "telefone"),
    };
    if (id) {
      await atualizarUsuario(id, contato);
      revalidatePath("/painel/usuarios");
      return { ok: "Usuário atualizado." };
    }
    const perfil = campoObrigatorio(fd, "perfil", "Perfil") as Perfil;
    if (!PERFIS_EQUIPE.includes(perfil)) throw new ErroValidacao("Perfil inválido.");
    const novo = await criarUsuario({ ...contato, cpf: campoObrigatorio(fd, "cpf", "CPF"), perfil });
    if (perfil === "motorista") {
      // Ficha do motorista (a SEMTRANSP completa telefone e CNH depois).
      const { error } = await (await criarClienteServidor()).from("motoristas").insert({ usuario_id: novo.id });
      if (error) {
        await criarClienteAdmin().auth.admin.deleteUser(novo.id);
        throw error;
      }
    }
    revalidatePath("/painel/usuarios");
    return { ok: `Usuário criado. Senha provisória: ${novo.senha} — anote e entregue à pessoa (ela troca no primeiro acesso).` };
  });
}

export async function novaSenhaEquipe(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    await sessaoComPerfil("admin");
    const senha = await redefinirSenhaProvisoria(campoObrigatorio(fd, "id", "id"));
    return { ok: `Nova senha provisória: ${senha}` };
  });
}

export async function alternarEquipe(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    const sessao = await sessaoComPerfil("admin");
    const id = campoObrigatorio(fd, "id", "id");
    if (id === sessao.id) throw new ErroValidacao("Você não pode bloquear o próprio acesso.");
    await definirAtivo(id, fd.get("ativo") === "true");
    revalidatePath("/painel/usuarios");
  });
}

/**
 * Exclui o cadastro (login e ficha). O que a pessoa fez fica no histórico sem o nome
 * dela (ex.: viagens que o motorista fez ficam "sem motorista"). Para afastar alguém
 * que já trabalhou, prefira Bloquear.
 */
export async function excluirUsuarioEquipe(_: Estado, fd: FormData): Promise<Estado> {
  return executar(async () => {
    const sessao = await sessaoComPerfil("admin");
    const id = campoObrigatorio(fd, "id", "id");
    if (id === sessao.id) throw new ErroValidacao("Você não pode excluir o próprio cadastro.");
    const supabase = await criarClienteServidor();
    const { data: u } = await supabase.from("usuarios").select("nome, perfil").eq("id", id).maybeSingle();
    if (!u || !PERFIS_EQUIPE.includes(u.perfil as Perfil)) throw new ErroValidacao("Cadastro não encontrado.");
    if (u.perfil === "admin") {
      const { count } = await supabase.from("usuarios").select("id", { count: "exact", head: true }).eq("perfil", "admin").eq("ativo", true);
      if ((count ?? 0) <= 1) throw new ErroValidacao("Não dá para excluir o único administrador.");
    }
    const { error } = await criarClienteAdmin().auth.admin.deleteUser(id);
    if (error) throw error;
    revalidatePath("/painel/usuarios");
    return { ok: `Cadastro de ${u.nome} excluído.` };
  });
}
