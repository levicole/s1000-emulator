import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/* dist/ stays the deployable surface: index.html plus a hashed bundle.
   CLAUDE.md, test/, and wrangler.jsonc are outside the root Vite copies,
   so they cannot leak into the published directory. */
export default defineConfig({
  plugins: [react()],
  server: { port: 8787 },
  build: { outDir: "dist", emptyOutDir: true },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.mjs"],
    /* stretcher.test.mjs is deliberately excluded: it is the dependency-free
       DSP suite that runs under plain node (`npm run test:dsp`) and calls
       process.exit, which would tear down the vitest worker. */
    include: ["test/store.test.mjs", "test/app.test.jsx"],
  },
});
