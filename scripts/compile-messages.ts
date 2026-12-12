import { compile } from "@inlang/paraglide-js";

// Compiles messages/en.json into src/paraglide/ so `tsc -b` sees the generated
// declarations on a clean checkout. Vite and Vitest recompile through the
// Paraglide plugin on startup; the output directory is not tracked.
await compile({
  project: "./project.inlang",
  outdir: "./src/paraglide",
  strategy: ["localStorage", "baseLocale"],
  emitTsDeclarations: true,
  outputStructure: "locale-modules",
});
