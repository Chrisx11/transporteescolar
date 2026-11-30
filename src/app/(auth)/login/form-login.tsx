"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ArrowRight, ChevronRight, Download, Eye, EyeOff, FilePlus2, IdCard, KeyRound, Loader2, LockKeyhole, Mail, RefreshCcw } from "lucide-react";
import { Aviso, Entrada, cx } from "@/components/ui";
import { VISUAL_PERFIL } from "@/components/perfis-visual";
import { mascaraCpf } from "@/lib/mascaras";
import { AREAS_LOGIN, type Perfil } from "@/lib/rotulos";

export function FormLogin({ area }: { area: Perfil }) {
  const busca = useSearchParams();
  const pedido = busca.get("voltar");
  const voltar = pedido?.startsWith("/") && !pedido.startsWith("//") ? pedido : undefined;
  // A Administração entra com e-mail; os outros acessos, com CPF.
  const porEmail = area === "admin";
  const [cpf, setCpf] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [verSenha, setVerSenha] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [primeiroAcesso, setPrimeiroAcesso] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const router = useRouter();
  const info = AREAS_LOGIN[area];
  const { icone: Icone, gradiente } = VISUAL_PERFIL[area];

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      const r = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(porEmail ? { email, senha, perfil: area } : { cpf, senha, perfil: area }),
      });
      const corpo = await r.json();
      if (!r.ok) {
        setErro(corpo.erro ?? "Não foi possível entrar.");
        setPrimeiroAcesso(!!corpo.primeiroAcesso);
        setEnviando(false);
        return;
      }
      const destino = corpo.destino === "/trocar-senha" || !voltar ? corpo.destino : voltar;
      // Navega sem recarregar o site inteiro (os arquivos já baixados são reaproveitados).
      router.replace(destino);
      router.refresh();
    } catch {
      setErro("Sem conexão. Verifique a internet e tente de novo.");
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={entrar} className="flex flex-col gap-5">
      {voltar?.startsWith("/embarque/") && (
        <Aviso tipo="ok">
          Entre para confirmar o embarque. Se você já instalou o app no celular, é mais rápido abrir o app e tocar em “Ler QR code do ônibus”.
        </Aviso>
      )}
      {busca.get("erro") === "link" && <Aviso>O link expirou ou já foi usado. Peça um novo.</Aviso>}
      {busca.get("senha") === "redefinida" && <Aviso tipo="ok">Senha alterada. Entre com a nova senha.</Aviso>}
      <div>
        <span className={cx("inline-flex items-center gap-2 rounded-full bg-gradient-to-r py-1 pl-1 pr-3 text-xs font-semibold text-white shadow-sm", gradiente)}>
          <span className="flex size-6 items-center justify-center rounded-full bg-white/20">
            <Icone className="size-3.5" />
          </span>
          {info.titulo}
        </span>
        <h1 className="mt-4 text-[1.75rem] font-extrabold leading-tight tracking-tight text-slate-900">Acesse sua conta</h1>
        <p className="mt-1 text-sm text-slate-500">{info.descricao}.</p>
      </div>

      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-slate-700">{porEmail ? "E-mail" : "CPF"}</span>
        <div className="group relative">
          {porEmail ? (
            <Mail className="pointer-events-none absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-slate-400 group-focus-within:text-azul-600" />
          ) : (
            <IdCard className="pointer-events-none absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-slate-400 group-focus-within:text-azul-600" />
          )}
          {porEmail ? (
            <Entrada
              type="email"
              inputMode="email"
              autoComplete="username"
              placeholder="seu@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-[3.25rem] rounded-2xl bg-slate-50/80 pl-11 text-base focus:bg-white"
              required
            />
          ) : (
            <Entrada
              inputMode="numeric"
              autoComplete="username"
              placeholder="000.000.000-00"
              value={cpf}
              onChange={(e) => setCpf(mascaraCpf(e.target.value))}
              className="h-[3.25rem] rounded-2xl bg-slate-50/80 pl-11 text-base tracking-wide focus:bg-white"
              required
            />
          )}
        </div>
      </label>

      <label className="flex flex-col gap-1.5 text-sm">
        <span className="flex items-center justify-between">
          <span className="font-medium text-slate-700">Senha</span>
          <Link href="/esqueci-senha" className="text-xs font-semibold text-azul-700 hover:underline">
            Esqueci a senha
          </Link>
        </span>
        <div className="group relative">
          <LockKeyhole className="pointer-events-none absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-slate-400 group-focus-within:text-azul-600" />
          <Entrada
            type={verSenha ? "text" : "password"}
            autoComplete="current-password"
            placeholder="Sua senha"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className="h-[3.25rem] rounded-2xl bg-slate-50/80 px-11 text-base focus:bg-white"
            required
          />
          <button
            type="button"
            onClick={() => setVerSenha((v) => !v)}
            className="absolute right-2.5 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label={verSenha ? "Esconder senha" : "Mostrar senha"}
          >
            {verSenha ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
          </button>
        </div>
      </label>

      {erro && (
        <Aviso tipo="erro">
          {erro}{" "}
          {primeiroAcesso && (
            <Link href="/primeiro-acesso" className="font-semibold underline">
              Ir para o Primeiro acesso
            </Link>
          )}
        </Aviso>
      )}

      <button
        type="submit"
        disabled={enviando}
        className={cx(
          "group flex h-[3.25rem] items-center justify-center gap-2 rounded-2xl bg-gradient-to-r text-base font-semibold text-white shadow-lg shadow-slate-900/15 transition hover:brightness-110 active:scale-[0.99] disabled:opacity-70",
          gradiente,
        )}
      >
        {enviando ? (
          <>
            <Loader2 className="size-5 animate-spin" /> Entrando…
          </>
        ) : (
          <>
            Entrar <ArrowRight className="size-5 transition-transform group-hover:translate-x-0.5" />
          </>
        )}
      </button>

      {(area === "aluno" || area === "motorista") && (
        <Link
          href={area === "motorista" ? "/instalar/motorista" : "/instalar"}
          className="flex items-center gap-3 rounded-2xl border border-slate-200 p-2.5 pr-3 transition hover:border-slate-300 hover:bg-slate-50"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/icones/${area}-192.png?v=2`} alt="" className="size-10 rounded-[22%]" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-slate-900">Baixar o app no celular</span>
            <span className="block text-xs text-slate-500">Abre direto da tela inicial, com avisos.</span>
          </span>
          <Download className="size-4 text-slate-400" />
        </Link>
      )}

      {area === "aluno" && (
        <div className="flex flex-col gap-2 border-t border-slate-100 pt-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Ainda não entrou no sistema?</p>
          {[
            { href: "/primeiro-acesso", icone: KeyRound, titulo: "Primeiro acesso", texto: "Pedido aprovado e ainda não entrou" },
            { href: "/continuar", icone: RefreshCcw, titulo: "Continuar cadastro", texto: "Fez a inscrição no formulário antigo" },
            { href: "/cadastro", icone: FilePlus2, titulo: "Faça seu cadastro", texto: "Nunca se inscreveu no transporte" },
          ].map(({ href, icone: I, titulo, texto }) => (
            <Link key={href} href={href} className="group flex items-center gap-3 rounded-2xl px-2 py-2 transition hover:bg-slate-50">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-azul-50 text-azul-600 group-hover:bg-azul-100">
                <I className="size-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-slate-900">{titulo}</span>
                <span className="block text-xs text-slate-500">{texto}</span>
              </span>
              <ChevronRight className="size-4 text-slate-300 transition-transform group-hover:translate-x-0.5" />
            </Link>
          ))}
        </div>
      )}
    </form>
  );
}
