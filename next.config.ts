import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Página carregada antes do clique (mouse sobre o link do menu) vale só 30 s,
  // para não mostrar dados velhos (o padrão do Next é 5 min).
  experimental: { staleTimes: { static: 30 } },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
