// Runs TypeScript alarm tests using Vite's built-in SSR module loader so path resolution
// matches the application bundle without extra test-framework dependencies.
import { createServer } from "vite";

// Minimal browser globals needed by store module initialization in Node
if (typeof globalThis.localStorage === "undefined") {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => {
      mem.set(k, String(v));
    },
    removeItem: (k) => {
      mem.delete(k);
    },
    clear: () => mem.clear(),
    key: (i) => [...mem.keys()][i] ?? null,
    get length() {
      return mem.size;
    },
  };
}
if (typeof globalThis.window === "undefined") {
  globalThis.window = {
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  logLevel: "silent",
});

try {
  const mod = await server.ssrLoadModule("/tests/alarms.test.ts");
  await mod.runAllAlarmTests();
} finally {
  await server.close();
}
