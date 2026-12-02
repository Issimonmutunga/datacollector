import { defineConfig } from "vite";

// Served from https://<user>.github.io/datacollector/
export default defineConfig({
  base: process.env.SITE_BASE ?? "/datacollector/",
  build: { outDir: "dist", target: "es2022" },
});
