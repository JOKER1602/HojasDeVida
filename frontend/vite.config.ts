import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // Mismo origen para la cookie de sesión: /api se reenvía al backend
    proxy: { "/api": "http://localhost:3000" },
  },
});
