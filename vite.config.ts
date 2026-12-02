import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { appVersion } from "./tools/vite-app-version";

export default defineConfig({
  plugins: [react(), tailwindcss(), appVersion()],
  server: { port: 5180 },
});
