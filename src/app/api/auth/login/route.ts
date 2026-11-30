import { NextResponse, type NextRequest } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { criarClienteServidor } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { COOKIE_MODO_ADMIN, ehModoAdmin } from "@/lib/auth";
import { cpfAceito, limparCpf } from "@/lib/cpf";
import { AREAS_LOGIN, ehPerfil, emailInterno, inicioDoPerfil, type Perfil } from "@/lib/rotulos";

const JANELA_MIN = 15;
const MAX_FALHAS_CPF = 5;
const MAX_FALHAS_IP = 30;
const ERRO_GENERICO = "CPF ou senha incorretos.";

/**
 * Login por CPF (Administração: por e-mail): o servidor encontra o login (e-mail no Supabase Auth) ligado
 * ao CPF e autentica com a senha. A resposta de erro é sempre a mesma para não
 * revelar quais CPFs estão cadastrados.
 */
export async function POST(req: NextRequest) {
  let corpo: { cpf?: string; email?: string; senha?: string; perfil?: string; telefone4?: string; nascimento?: string };
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ erro: "Requisição inválida." }, { status: 400 });
  }
  const area = corpo.perfil && ehPerfil(corpo.perfil) ? corpo.perfil : null;
  // A Administração entra com e-mail; os outros acessos, com CPF.
  const porEmail = area === "admin";
  const emailDigitado = (corpo.email ?? "").trim().toLowerCase();
  const digitada = corpo.senha ?? "";
  if (!area || !digitada || (porEmail ? !emailDigitado.includes("@") : !cpfAceito(limparCpf(corpo.cpf ?? "")))) {
    return NextResponse.json({ erro: porEmail ? "Informe o e-mail e a senha." : "Informe um CPF válido e a senha." }, { status: 400 });
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const admin = criarClienteAdmin();
  const desde = new Date(Date.now() - JANELA_MIN * 60_000).toISOString();

  const { data: usuario } = porEmail
    ? await admin.from("usuarios").select("id, cpf, email, perfil, ativo, troca_senha_obrigatoria").eq("email", emailDigitado).eq("perfil", "admin").maybeSingle()
    : await admin.from("usuarios").select("id, cpf, email, perfil, ativo, troca_senha_obrigatoria").eq("cpf", limparCpf(corpo.cpf ?? "")).maybeSingle();
  // Chave das tentativas (bloqueio após erros): o CPF do cadastro; e-mail desconhecido usa uma chave fixa.
  const cpf = porEmail ? (usuario?.cpf ?? "00000000000") : limparCpf(corpo.cpf ?? "");
  // Primeiro acesso de aluno: a senha é o CPF; aceita digitado com pontos e traço.
  const senha = !porEmail && limparCpf(digitada) === cpf ? cpf : digitada;

  const [{ count: falhasCpf }, { count: falhasIp }] = await Promise.all([
    admin.from("tentativas_login").select("id", { count: "exact", head: true })
      .eq("cpf", cpf).eq("sucesso", false).gte("criado_em", desde),
    ip
      ? admin.from("tentativas_login").select("id", { count: "exact", head: true })
          .eq("ip", ip).eq("sucesso", false).gte("criado_em", desde)
      : Promise.resolve({ count: 0 }),
  ]);
  if ((falhasCpf ?? 0) >= MAX_FALHAS_CPF || (falhasIp ?? 0) >= MAX_FALHAS_IP) {
    return NextResponse.json(
      { erro: `Muitas tentativas. Aguarde ${JANELA_MIN} minutos e tente de novo.` },
      { status: 429 },
    );
  }

  const registrar = (sucesso: boolean) =>
    admin.from("tentativas_login").insert({ cpf, ip, sucesso });

  if (!usuario || !usuario.ativo) {
    await registrar(false);
    return NextResponse.json({ erro: porEmail ? "E-mail ou senha incorretos." : ERRO_GENERICO }, { status: 401 });
  }

  // O e-mail de login é o cadastrado ou o interno <cpf>@login.italva.invalid (decisão 16.2).
  // Só se não bater, consulta o Supabase Auth (evita uma ida ao servidor na maioria dos logins).
  const supabase = await criarClienteServidor();
  let { error } = await supabase.auth.signInWithPassword({ email: usuario.email ?? emailInterno(cpf), password: senha });
  if (error) {
    const { data: authUser } = await admin.auth.admin.getUserById(usuario.id);
    const email = authUser.user?.email;
    if (email && email !== (usuario.email ?? emailInterno(cpf))) {
      ({ error } = await supabase.auth.signInWithPassword({ email, password: senha }));
    }
  }
  if (error) {
    await registrar(false);
    return NextResponse.json({ erro: porEmail ? "E-mail ou senha incorretos." : ERRO_GENERICO }, { status: 401 });
  }
  // Primeiro acesso do aluno (senha = CPF): o CPF não é segredo, então ele confirma
  // também os 4 últimos números do telefone cadastrado (ou a data de nascimento).
  if (usuario.perfil === "aluno" && usuario.troca_senha_obrigatoria && senha === cpf) {
    const conferido = await conferirPrimeiroAcesso(admin, usuario.id, corpo.telefone4, corpo.nascimento);
    if (conferido !== "ok") {
      await supabase.auth.signOut();
      await registrar(false);
      return NextResponse.json(
        {
          primeiroAcesso: true,
          erro:
            conferido === "sem_dados"
              ? "Não há telefone nem data de nascimento no seu cadastro. Procure a Secretaria de Educação para receber uma senha."
              : corpo.telefone4 || corpo.nascimento
                ? "Os dados não conferem com o seu cadastro. Use o telefone (WhatsApp) que você informou no pedido do passe."
                : "Primeiro acesso: confirme seus dados na página Primeiro acesso.",
        },
        { status: 401 },
      );
    }
  }
  await registrar(true);

  // O Admin entra por qualquer página de login e usa aquela área (cookie modo_admin).
  const jar = await cookies();
  if (usuario.perfil === "admin") {
    if (ehModoAdmin(area)) {
      jar.set(COOKIE_MODO_ADMIN, area, { path: "/", httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
      return NextResponse.json({ destino: usuario.troca_senha_obrigatoria ? "/trocar-senha" : inicioDoPerfil(area) });
    }
    jar.delete(COOKIE_MODO_ADMIN);
  }

  // Cada página de login aceita só o próprio perfil.
  // Esta checagem vem depois da senha conferida, para não revelar a quem pertence um CPF.
  if (usuario.perfil !== area) {
    await supabase.auth.signOut();
    const certa = usuario.perfil as Perfil;
    return NextResponse.json(
      {
        erro: `Este CPF não tem acesso como ${AREAS_LOGIN[area].titulo}. Entre pela página de ${AREAS_LOGIN[certa].titulo} (endereço /${certa}).`,
      },
      { status: 403 },
    );
  }

  const destino = usuario.troca_senha_obrigatoria ? "/trocar-senha" : inicioDoPerfil(usuario.perfil as Perfil);
  return NextResponse.json({ destino });
}

/** Confere o 2º dado do primeiro acesso: 4 últimos números do telefone ou a data de nascimento. */
async function conferirPrimeiroAcesso(
  admin: ReturnType<typeof criarClienteAdmin>,
  id: string,
  telefone4?: string,
  nascimento?: string,
): Promise<"ok" | "nao_confere" | "sem_dados"> {
  const [{ data: u }, { data: a }] = await Promise.all([
    admin.from("usuarios").select("telefone").eq("id", id).maybeSingle(),
    admin.from("alunos").select("data_nascimento").eq("usuario_id", id).maybeSingle(),
  ]);
  const fone = (u?.telefone ?? "").replace(/\D/g, "");
  const nasc = a?.data_nascimento ?? null;
  if (fone.length < 4 && !nasc) return "sem_dados";
  const digitos = (telefone4 ?? "").replace(/\D/g, "");
  if (fone.length >= 4 && digitos.length === 4 && fone.endsWith(digitos)) return "ok";
  if (nasc && nascimento && nascimento === nasc) return "ok";
  return "nao_confere";
}
