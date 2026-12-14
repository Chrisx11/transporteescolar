import {
  Activity,
  BarChart3,
  History,
  Bus,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  FileCheck2,
  GraduationCap,
  LayoutDashboard,
  MapPin,
  Route,
  School,
  SlidersHorizontal,
  UserCog,
  UserRoundPlus,
  UsersRound,
  UserX,
  type LucideIcon,
} from "lucide-react";
import type { Perfil } from "@/lib/rotulos";

export type ItemMenu = { href: string; rotulo: string; icone: LucideIcon };
export type GrupoMenu = { titulo: string; perfis: Perfil[]; itens: ItemMenu[] };

export const INICIO: ItemMenu = { href: "/painel", rotulo: "Início", icone: LayoutDashboard };

export const MENU: GrupoMenu[] = [
  {
    titulo: "Transportes",
    perfis: ["semtransp"],
    itens: [
      { href: "/painel/dia", rotulo: "Painel do dia", icone: Activity },
      { href: "/painel/onibus", rotulo: "Ônibus", icone: Bus },
      { href: "/painel/motoristas", rotulo: "Motoristas", icone: UserCog },
      { href: "/painel/pontos", rotulo: "Pontos", icone: MapPin },
      { href: "/painel/viagens", rotulo: "Linhas e horários", icone: Route },
      { href: "/painel/escala", rotulo: "Escala semanal", icone: CalendarRange },
      { href: "/painel/aulas-excepcionais", rotulo: "Aulas Excepcionais", icone: CalendarPlus },
      { href: "/painel/faltas", rotulo: "Faltas", icone: UserX },
      { href: "/painel/relatorios", rotulo: "Relatórios", icone: BarChart3 },
      { href: "/painel/auditoria", rotulo: "Auditoria", icone: History },
      { href: "/painel/parametros", rotulo: "Parâmetros", icone: SlidersHorizontal },
    ],
  },
  {
    titulo: "Educação",
    perfis: ["semeduc"],
    itens: [
      { href: "/painel/alunos", rotulo: "Alunos", icone: GraduationCap },
      { href: "/painel/pedidos-passe", rotulo: "Pedidos de passe", icone: UserRoundPlus },
      { href: "/painel/solicitacoes", rotulo: "Solicitações dos alunos", icone: FileCheck2 },
      { href: "/painel/faltas", rotulo: "Faltas", icone: UserX },
      { href: "/painel/relatorios", rotulo: "Relatórios", icone: BarChart3 },
      { href: "/painel/auditoria", rotulo: "Auditoria", icone: History },
      { href: "/painel/instituicoes", rotulo: "Instituições", icone: School },
      { href: "/painel/calendario", rotulo: "Feriados e recessos", icone: CalendarDays },
    ],
  },
  {
    titulo: "Administração",
    perfis: ["admin"],
    itens: [
      { href: "/painel/usuarios", rotulo: "Usuários e senhas", icone: UsersRound },
      { href: "/painel/auditoria", rotulo: "Auditoria", icone: History },
    ],
  },
];

/** Nomes dos trechos da URL usados na trilha (breadcrumb). */
const ROTULOS: Record<string, string> = {
  painel: "Início",
  dia: "Painel do dia",
  onibus: "Ônibus",
  adesivo: "Adesivo do QR",
  motoristas: "Motoristas",
  pontos: "Pontos",
  viagens: "Linhas e horários",
  escala: "Escala semanal",
  "aulas-excepcionais": "Aulas Excepcionais",
  alunos: "Alunos",
  novo: "Novo aluno",
  "pedidos-passe": "Pedidos de passe",
  instituicoes: "Instituições",
  calendario: "Feriados e recessos",
  usuarios: "Usuários e senhas",
  parametros: "Parâmetros",
  faltas: "Faltas",
  relatorios: "Relatórios",
  auditoria: "Auditoria",
  solicitacoes: "Solicitações dos alunos",
};

/** Monta a trilha a partir do caminho: /painel/alunos/<id> → Início › Alunos › Detalhes. */
export function trilha(caminho: string): { href: string; rotulo: string }[] {
  const partes = caminho.split("/").filter(Boolean);
  const ehId = (p: string) => /^[0-9a-f-]{20,}$/i.test(p);
  return partes
    .map((p, i) => ({ p, i, href: "/" + partes.slice(0, i + 1).join("/") }))
    // Um id no meio do caminho (ex.: /onibus/<id>/adesivo) não tem página própria.
    .filter(({ p, i }) => !(ehId(p) && i < partes.length - 1))
    .map(({ p, href }) => ({ href, rotulo: ROTULOS[p] ?? (ehId(p) ? "Detalhes" : p) }));
}

export const COOKIE_MENU = "menu_recolhido";
