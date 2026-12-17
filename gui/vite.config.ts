import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  publicDir: "ui",
  plugins: [react(), tailwind()],
  server: {
    strictPort: true,
    port: 5173,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
