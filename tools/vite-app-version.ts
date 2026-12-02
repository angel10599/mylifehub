import type { Plugin } from "vite";

/** Name of the <meta> tag that tells the running app which build it is. Read by src/lib/appUpdate.ts. */
export const BUILD_META_NAME = "mylifehub-build";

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
 */
export function appVersion(): Plugin {
  let version: string | null = null;
  return {
    name: "mylifehub:app-version",
    apply: "build",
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
      handler() {
        if (!version) this.error("mylifehub:app-version: index.html wasn't processed, so the build has no version ID");
        const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
        const commit = env?.VERCEL_GIT_COMMIT_SHA ? env.VERCEL_GIT_COMMIT_SHA.slice(0, 7) : null;
        this.emitFile({ type: "asset", fileName: "version.json", source: `${JSON.stringify({ version, commit })}\n` });
      },
    },
  };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}
