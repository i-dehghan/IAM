import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
export default defineConfig({
  envDir: "../..",
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      input: {
        console: fileURLToPath(new URL("./index.html", import.meta.url)),
        inbox: fileURLToPath(new URL("./sandbox-inbox.html", import.meta.url)),
      },
    },
  },
});
