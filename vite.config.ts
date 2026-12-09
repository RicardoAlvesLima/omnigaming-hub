import { defineConfig } from "vite";

// Porta fixa: o Tauri espera o servidor de desenvolvimento em 1420.
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "es2022" },
});
