import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

/** Name of the <meta> tag that tells the running app which build it is. Read by src/lib/appUpdate.ts. */
export const BUILD_META_NAME = "mylifehub-build";

/** Public files kept on the device with the app code (the rest of public/icons is kept when used). */
const SHELL_PUBLIC_FILES = ["manifest.webmanifest", "icons/favicon-32.png", "icons/favicon-64.png", "icons/icon-192.png"];
const BUILD_PLACEHOLDER = /\/\*__MLH_BUILD__\*\/\s*\{[^\n]*\};/;

/**
 * Gives every production build an ID and publishes it, so an open MyLifeHub tab can tell when a newer
 * version has been deployed (see src/lib/appUpdate.ts):
 *
 * - index.html gets `<meta name="mylifehub-build" content="…">`: the build this page belongs to.
 * - /version.json holds the same ID: the build that's deployed right now.
 *
 * The ID is a hash of index.html and the names of every JavaScript and CSS file. Those names contain
 * content hashes, so the ID changes whenever any code or style changes, and stays the same when
 * identical code is built again (re-deploying the same commit doesn't announce an update).
 *
 * It also writes /sw.js, the service worker that makes MyLifeHub installable and able to open
 * offline (template: tools/service-worker.js). It carries the build ID and this build's file list,
 * so every deployment gets a new worker that keeps exactly its own files.
 */
export function appVersion(): Plugin {
  let version: string | null = null;
  let root = "";
  let publicDir = "";
  return {
    name: "mylifehub:app-version",
    apply: "build",
    configResolved(config) {
      root = config.root;
      publicDir = config.publicDir;
    },
    transformIndexHtml: {
      order: "post",
      async handler(html, ctx) {
        if (!ctx.bundle) return html;
        const files = Object.keys(ctx.bundle)
          .filter((name) => /\.(m?js|css)$/.test(name))
          .sort();
        version = await sha256Hex(`${html}\n${files.join("\n")}`);
        return [{ tag: "meta", attrs: { name: BUILD_META_NAME, content: version }, injectTo: "head" }];
      },
    },
    generateBundle: {
      // After index.html is written (that's when the ID above is computed).
      order: "post",
      handler(_options, bundle) {
        if (!version) this.error("mylifehub:app-version: index.html wasn't processed, so the build has no version ID");
        const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
        const commit = env?.VERCEL_GIT_COMMIT_SHA ? env.VERCEL_GIT_COMMIT_SHA.slice(0, 7) : null;
        this.emitFile({ type: "asset", fileName: "version.json", source: `${JSON.stringify({ version, commit })}\n` });

        const files = Object.keys(bundle).sort();
        const code = files.filter((f) => /\.(m?js|css)$/.test(f));
        const other = files.filter((f) => !/\.(m?js|css|html|json|map)$/.test(f));
        const publicFiles = publicDir && existsSync(publicDir) ? listFiles(publicDir) : [];
        const shell = ["index.html", ...code, ...SHELL_PUBLIC_FILES.filter((f) => publicFiles.includes(f))].map((f) => `/${f}`);
        const media = [...other, ...publicFiles.filter((f) => f.startsWith("icons/") && !SHELL_PUBLIC_FILES.includes(f))].map((f) => `/${f}`);
        const template = readFileSync(join(root, "tools", "service-worker.js"), "utf8");
        if (!BUILD_PLACEHOLDER.test(template)) this.error("mylifehub:app-version: tools/service-worker.js has no BUILD line to fill in");
        const source = template.replace(BUILD_PLACEHOLDER, `${JSON.stringify({ version, shell, media })};`);
        this.emitFile({ type: "asset", fileName: "sw.js", source });
      },
    },
  };
}

/** Files under `dir`, as forward-slash paths relative to it. */
function listFiles(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(dir, `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
  );
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}
