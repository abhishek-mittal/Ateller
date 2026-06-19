import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  plugins: [svelte()],
  server: {
    proxy: {
      "/spaces": "http://localhost:8001",
      "/assets": "http://localhost:8002",
      "/events": "http://localhost:8003",
    },
  },
});
