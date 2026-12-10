import { defineConfig } from "vite";
import { execSync } from "node:child_process";

// Carimbo de versão: mostra em Ajustes, Sobre qual código o app está rodando.
const git = (c: string) => { try { return execSync(`git ${c}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } };
const build = `${git("rev-parse --short HEAD") || "sem git"} · ${new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`;

// Porta fixa: o Tauri espera o servidor de desenvolvimento em 1420.
// no-store: o WebView do app não guarda cópia do código de desenvolvimento.
export default defineConfig({
  clearScreen: false,
  define: { __BUILD__: JSON.stringify(build) },
  server: { port: 1420, strictPort: true, headers: { "Cache-Control": "no-store" } },
  build: { target: "es2022" },
});
