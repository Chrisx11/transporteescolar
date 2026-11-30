// Gera os ícones PNG dos dois apps (e do site) a partir de desenhos SVG.
//  - Aluno: fundo azul, ônibus branco com chapéu de formatura amarelo.
//  - Motorista: fundo laranja, volante branco.
//  - Site (favicon e páginas gerais): fundo azul, ônibus branco.
// Uso: node scripts/gerar-icones.mjs   (usa o sharp, que já vem com o Next)
import { mkdirSync } from "node:fs";
import sharp from "sharp";

const TEMAS = {
  aluno: { de: "#3b6cf6", ate: "#1e2f8a", escuro: "#1e2f8a" },
  site: { de: "#3b6cf6", ate: "#1e2f8a", escuro: "#1e2f8a" },
  motorista: { de: "#fbbf24", ate: "#ea580c", escuro: "#9a3412" },
};

const onibus = (escuro) => `
  <rect x="124" y="208" width="18" height="44" rx="9" fill="#fff"/>
  <rect x="370" y="208" width="18" height="44" rx="9" fill="#fff"/>
  <rect x="146" y="170" width="220" height="214" rx="42" fill="#fff"/>
  <rect x="172" y="198" width="168" height="94" rx="18" fill="${escuro}"/>
  <circle cx="192" cy="340" r="15" fill="${escuro}"/>
  <circle cx="320" cy="340" r="15" fill="${escuro}"/>
  <rect x="230" y="332" width="52" height="16" rx="8" fill="${escuro}"/>
  <rect x="168" y="372" width="42" height="40" rx="12" fill="#fff"/>
  <rect x="302" y="372" width="42" height="40" rx="12" fill="#fff"/>`;

const chapeu = `
  <g transform="rotate(-8 256 128)">
    <polygon points="256,84 356,126 256,168 156,126" fill="#fbbf24" stroke="#141d54" stroke-width="7" stroke-linejoin="round"/>
    <path d="M206 146 v26 q50 26 100 0 v-26" fill="#f59e0b" stroke="#141d54" stroke-width="7" stroke-linejoin="round"/>
    <path d="M338 133 v44" stroke="#141d54" stroke-width="7" stroke-linecap="round"/>
    <circle cx="338" cy="184" r="10" fill="#fbbf24" stroke="#141d54" stroke-width="6"/>
  </g>`;

const volante = `
  <circle cx="256" cy="256" r="140" fill="none" stroke="#fff" stroke-width="42"/>
  <circle cx="256" cy="262" r="50" fill="#fff"/>
  <path d="M132 272 L214 262 M380 272 L298 262 M256 310 L256 392" stroke="#fff" stroke-width="38" stroke-linecap="round"/>
  <circle cx="256" cy="262" r="18" fill="#9a3412"/>`;

function svg(qual, { margem, cantos }) {
  const t = TEMAS[qual];
  const s = 1 - 2 * margem;
  const desenho = qual === "motorista" ? volante : qual === "aluno" ? onibus(t.escuro) + chapeu : onibus(t.escuro);
  // O desenho ocupa ~ y 84..412; recentraliza verticalmente.
  const ajusteY = qual === "motorista" ? 0 : -6;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${t.de}"/><stop offset="1" stop-color="${t.ate}"/>
    </linearGradient>
    <radialGradient id="brilho" cx="0.25" cy="0.15" r="0.8">
      <stop offset="0" stop-color="#fff" stop-opacity="0.22"/><stop offset="0.6" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="${cantos ? 112 : 0}" fill="url(#g)"/>
  <rect width="512" height="512" rx="${cantos ? 112 : 0}" fill="url(#brilho)"/>
  <g transform="translate(${256 - 256 * s} ${256 - 256 * s + ajusteY * s}) scale(${s})">${desenho}</g>
</svg>`;
}

async function gravar(qual, nome, tamanho, opcoes) {
  await sharp(Buffer.from(svg(qual, opcoes))).resize(tamanho, tamanho).png().toFile(`public/icones/${nome}`);
}

mkdirSync("public/icones", { recursive: true });
for (const qual of ["aluno", "motorista"]) {
  await gravar(qual, `${qual}-192.png`, 192, { margem: 0.0, cantos: true });
  await gravar(qual, `${qual}-512.png`, 512, { margem: 0.0, cantos: true });
  // iPhone arredonda sozinho: fundo cheio, sem cantos.
  await gravar(qual, `${qual}-180.png`, 180, { margem: 0.04, cantos: false });
  // Android recorta o ícone "maskable" em círculo/gota: desenho menor, fundo cheio.
  await gravar(qual, `${qual}-maskable-512.png`, 512, { margem: 0.14, cantos: false });
}
await gravar("site", "icone-192.png", 192, { margem: 0.0, cantos: true });
await gravar("site", "icone-512.png", 512, { margem: 0.0, cantos: true });
await gravar("site", "icone-180.png", 180, { margem: 0.04, cantos: false });
await gravar("site", "icone-maskable-512.png", 512, { margem: 0.14, cantos: false });
console.log("Ícones gerados em public/icones/");
