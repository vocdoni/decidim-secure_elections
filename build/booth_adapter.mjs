/**
 * Builds the `vocdoni` voting backend adapter for Decidim's client-side booth
 * into `public/vocdoni/booth-adapter.js`, a same-origin IIFE bundle with the
 * `@vocdoni/*` packages compiled in.
 *
 *   npm run build:booth
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import path from "node:path";
import esbuild from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The `@noble/curves` override in `package.json` must be what is installed: a bundle
// built with another version signs votes that do not verify.
const { overrides } = createRequire(import.meta.url)(path.join(root, "package.json"));
const installed = JSON.parse(await fs.readFile(path.join(root, "node_modules/@noble/curves/package.json"), "utf8"));

if (installed.version !== overrides["@noble/curves"]) {
  throw new Error(`@noble/curves is ${installed.version}, expected the pinned ${overrides["@noble/curves"]}. Run npm install.`);
}

await esbuild.build({
  entryPoints: [path.join(root, "app/packs/src/decidim/elections/vocdoni/voter/booth_adapter.js")],
  outfile: path.join(root, "public/vocdoni/booth-adapter.js"),
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: ["chrome80", "firefox78", "safari14.1", "edge88"],
  nodePaths: [path.join(root, "app/packs")],
  legalComments: "none",
  tsconfigRaw: {},
  logLevel: "warning"
});

process.stdout.write("booth adapter built into public/vocdoni/booth-adapter.js\n");
