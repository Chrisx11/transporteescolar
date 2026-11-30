"use client";

import { usePathname } from "next/navigation";
import {
  BarChart3,
  BellRing,
  Bus,
  CalendarCheck2,
  ClipboardList,
  FileCheck2,
  GraduationCap,
  MapPin,
  QrCode,
  Route,
  School,
  ShieldCheck,
  UsersRound,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { Marca, cx } from "@/components/ui";

type Tema = {
  rotulo: string;
  icone: LucideIcon;
  /** Fundo do painel (computador) e do topo (celular). */
  fundo: string;
  bolha1: string;
  bolha2: string;
  destaque: string;
  chamada: [string, string];
  texto: string;
  itens: { icone: LucideIcon; titulo: string; texto: string }[];
};

const TEMAS: Record<"aluno" | "motorista" | "semeduc" | "semtransp" | "admin", Tema> = {
  aluno: {
    rotulo: "Área do aluno",
    icone: GraduationCap,
    fundo: "from-azul-600 via-azul-800 to-azul-950",
    bolha1: "bg-azul-400/40",
    bolha2: "bg-destaque-400/25",
    destaque: "text-destaque-400",
    chamada: ["Ir para a faculdade ficou", "mais simples."],
    texto: "Transporte gratuito para os universitários de Italva que estudam em Campos dos Goytacazes e Itaperuna.",
    itens: [
      { icone: CalendarCheck2, titulo: "Reserva pelo celular", texto: "Escolha a ida e a volta do dia dentro do prazo." },
      { icone: QrCode, titulo: "Embarque com QR code", texto: "Leia o código colado no ônibus e pronto." },
      { icone: BellRing, titulo: "Avisos no celular", texto: "Seu ônibus, o ônibus chegando ao ponto e qualquer mudança." },
    ],
  },
  motorista: {
    rotulo: "Área do motorista",
    icone: Bus,
    fundo: "from-amber-500 via-orange-600 to-orange-900",
    bolha1: "bg-yellow-300/40",
    bolha2: "bg-red-500/30",
    destaque: "text-yellow-200",
    chamada: ["Sua lista de embarque", "na palma da mão."],
    texto: "Veja quem vai embarcar em cada ponto, confirme presenças e encerre a viagem pelo celular.",
    itens: [
      { icone: ClipboardList, titulo: "Lista por ponto", texto: "Foto, nome e ponto de cada aluno, na ordem da rota." },
      { icone: WifiOff, titulo: "Funciona sem sinal", texto: "Presenças marcadas sem internet são enviadas depois." },
      { icone: BellRing, titulo: "Avisos da escala", texto: "Saiba quando for escalado e quando a lista fechar." },
    ],
  },
  semeduc: {
    rotulo: "Secretaria de Educação",
    icone: School,
    fundo: "from-emerald-500 via-teal-700 to-teal-950",
    bolha1: "bg-emerald-300/40",
    bolha2: "bg-cyan-400/25",
    destaque: "text-emerald-200",
    chamada: ["Alunos, documentos e", "frequência em um só lugar."],
    texto: "Pedidos de passe, rotas de cada aluno, justificativas, trocas de horário e relatórios.",
    itens: [
      { icone: UsersRound, titulo: "Pedidos de passe", texto: "Confira documentos e aprove em poucos cliques." },
      { icone: FileCheck2, titulo: "Justificativas e trocas", texto: "Analise os pedidos que os alunos enviam pelo app." },
      { icone: BarChart3, titulo: "Relatórios em Excel", texto: "Faltas, matrículas vencendo e uso do transporte." },
    ],
  },
  semtransp: {
    rotulo: "Secretaria de Transportes",
    icone: Route,
    fundo: "from-violet-500 via-purple-700 to-indigo-950",
    bolha1: "bg-fuchsia-400/35",
    bolha2: "bg-sky-400/25",
    destaque: "text-fuchsia-200",
    chamada: ["A operação do dia,", "em tempo real."],
    texto: "Frota, motoristas, pontos, escala semanal e o painel de cada viagem com reservas e embarques.",
    itens: [
      { icone: Bus, titulo: "Painel do dia", texto: "Reservas × lugares, alertas de excesso e ônibus extra." },
      { icone: MapPin, titulo: "Escala e pontos", texto: "Quem faz cada viagem e por onde o ônibus passa." },
      { icone: BarChart3, titulo: "Relatórios e km", texto: "Ocupação, previsão de lotação e km rodado." },
    ],
  },
  admin: {
    rotulo: "Administração",
    icone: ShieldCheck,
    fundo: "from-slate-600 via-slate-800 to-slate-950",
    bolha1: "bg-azul-400/30",
    bolha2: "bg-slate-300/20",
    destaque: "text-azul-200",
    chamada: ["Acessos do sistema", "sob controle."],
    texto: "Crie os logins da SEMEDUC, da SEMTRANSP e dos motoristas e acompanhe a auditoria.",
    itens: [
      { icone: UsersRound, titulo: "Usuários e senhas", texto: "Crie, bloqueie e gere senhas provisórias." },
      { icone: ShieldCheck, titulo: "Auditoria", texto: "Quem alterou o quê e quando, em todo o sistema." },
    ],
  },
};

/** Qual tema usar conforme o endereço (motorista, secretarias e admin têm o seu; o resto é do aluno). */
function temaDo(caminho: string): Tema {
  if (caminho.startsWith("/motorista") || caminho.startsWith("/instalar/motorista") || caminho.startsWith("/login/motorista")) return TEMAS.motorista;
  if (caminho.startsWith("/semeduc") || caminho.startsWith("/login/semeduc")) return TEMAS.semeduc;
  if (caminho.startsWith("/semtransp") || caminho.startsWith("/login/semtransp")) return TEMAS.semtransp;
  if (caminho.startsWith("/admin") || caminho.startsWith("/login/admin")) return TEMAS.admin;
  return TEMAS.aluno;
}

/**
 * Moldura das telas de acesso. Computador: painel colorido à esquerda e o
 * formulário à direita. Celular: topo colorido com a marca e o cartão subindo
 * por cima, como no app.
 */
export function CascaAuth({ children }: { children: React.ReactNode }) {
  const tema = temaDo(usePathname() ?? "/");
  const Icone = tema.icone;

  return (
    <div className="grid min-h-dvh bg-[#f4f6fb] lg:grid-cols-[1.05fr_1fr] lg:bg-white">
      {/* ---------- Computador: painel da esquerda ---------- */}
      <aside className={cx("relative hidden overflow-hidden bg-gradient-to-br p-12 text-white lg:flex lg:flex-col", tema.fundo)}>
        <div className="fundo-pontos absolute inset-0 opacity-70" aria-hidden />
        <div className={cx("absolute -right-28 -top-28 size-[28rem] rounded-full blur-3xl", tema.bolha1)} aria-hidden />
        <div className={cx("absolute -bottom-36 -left-20 size-[26rem] rounded-full blur-3xl", tema.bolha2)} aria-hidden />

        <div className="relative flex items-center gap-3">
          <Marca className="size-11" />
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-white/70">Prefeitura de Italva</p>
            <p className="text-lg font-bold">Transporte Universitário</p>
          </div>
        </div>

        <div className="relative my-auto max-w-lg">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-medium ring-1 ring-white/20 backdrop-blur">
            <Icone className="size-4" /> {tema.rotulo}
          </span>
          <h2 className="mt-5 text-[2.6rem] font-extrabold leading-[1.1] tracking-tight">
            {tema.chamada[0]} <span className={tema.destaque}>{tema.chamada[1]}</span>
          </h2>
          <p className="mt-4 max-w-md text-base text-white/80">{tema.texto}</p>
          <ul className="mt-10 grid gap-3">
            {tema.itens.map(({ icone: I, titulo, texto }) => (
              <li key={titulo} className="flex items-center gap-4 rounded-2xl bg-white/[0.08] p-4 ring-1 ring-white/15 backdrop-blur-md">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white/15">
                  <I className={cx("size-5", tema.destaque)} />
                </span>
                <span>
                  <span className="block font-semibold">{titulo}</span>
                  <span className="text-sm text-white/75">{texto}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-white/60">Secretaria Municipal de Educação · Secretaria Municipal de Transportes</p>
      </aside>

      {/* ---------- Formulário (celular e computador) ---------- */}
      <main className="flex min-h-dvh flex-col lg:items-center lg:justify-center lg:px-10 lg:py-12">
        {/* Celular: topo colorido */}
        <div
          className={cx(
            "relative overflow-hidden bg-gradient-to-br px-6 pb-16 pt-[max(2.25rem,calc(env(safe-area-inset-top)+1.25rem))] text-white lg:hidden",
            tema.fundo,
          )}
        >
          <div className="fundo-pontos absolute inset-0 opacity-60" aria-hidden />
          <div className={cx("absolute -right-16 -top-20 size-64 rounded-full blur-3xl", tema.bolha1)} aria-hidden />
          <div className="relative flex items-center gap-3">
            <Marca className="size-12" />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/75">Prefeitura de Italva</p>
              <p className="text-lg font-bold leading-tight">Transporte Universitário</p>
            </div>
          </div>
          <p className="relative mt-6 text-2xl font-extrabold leading-tight tracking-tight">
            {tema.chamada[0]} <span className={tema.destaque}>{tema.chamada[1]}</span>
          </p>
        </div>

        <div className="relative z-10 -mt-10 flex-1 px-4 pb-[max(2rem,env(safe-area-inset-bottom))] lg:mt-0 lg:w-full lg:max-w-md lg:flex-none lg:px-0 lg:pb-0">
          <div className="animate-surgir rounded-[1.75rem] bg-white p-6 shadow-[0_20px_50px_-20px_rgb(15_23_42/0.35)] ring-1 ring-slate-900/5 sm:p-8 lg:shadow-none lg:ring-0">
            {children}
          </div>
          <p className="mt-6 text-center text-xs text-slate-400 lg:hidden">Secretaria de Educação · Secretaria de Transportes</p>
        </div>
      </main>
    </div>
  );
}
