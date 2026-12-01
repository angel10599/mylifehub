import assert from "node:assert/strict";
import { createServer } from "vite";

// Browser globals for SSR + live client mount clock test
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

const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  logLevel: "silent",
});

try {
  const mod = await server.ssrLoadModule("/tests/greeting-stickers.test.ts");
  await mod.runGreetingStickerTests();

  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { MemoryRouter } = await import("react-router-dom");
  const { Greeting } = await server.ssrLoadModule("/src/pages/Dashboard.tsx");

  // Simulate mock clock advancing across 5:59 PM -> 6:00 PM and 5:59 AM -> 6:00 AM
  let mockNow = new Date(2026, 11, 1, 17, 59, 45, 0); // 5:59:45 PM
  const renderNow = () =>
    renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(Greeting, { getNow: () => mockNow })),
    );

  const at559pm = renderNow();
  assert.match(at559pm, /data-sticker="sun"/);
  assert.match(at559pm, /mylifehub_sun/);
  assert.match(at559pm, /home-sky-cloud-1/);
  assert.match(at559pm, /home-sky-cloud-2/);
  assert.match(at559pm, /mylifehub_cloud/);

  mockNow = new Date(2026, 11, 1, 18, 0, 0, 50); // 6:00:00 PM
  const at600pm = renderNow();
  assert.match(at600pm, /data-sticker="moon"/);
  assert.match(at600pm, /mylifehub_moon/);
  assert.match(at600pm, /home-sky-cloud-1/);
  assert.match(at600pm, /home-sky-cloud-2/);
  assert.match(at600pm, /mylifehub_cloud/);

  mockNow = new Date(2026, 11, 2, 5, 59, 50, 0); // 5:59:50 AM
  const at559am = renderNow();
  assert.match(at559am, /data-sticker="moon"/);
  assert.match(at559am, /home-sky-cloud-1/);
  assert.match(at559am, /mylifehub_cloud/);

  mockNow = new Date(2026, 11, 2, 6, 0, 0, 50); // 6:00:00 AM
  const at600am = renderNow();
  assert.match(at600am, /data-sticker="sun"/);
  assert.match(at600am, /mylifehub_sun/);
  assert.match(at600am, /home-sky-cloud-1/);
  assert.match(at600am, /home-sky-cloud-2/);
  assert.match(at600am, /mylifehub_cloud/);

  console.log("PASS: 5. Controllable clock transitions 5:59 PM (Sun) <-> 6:00 PM (Moon) <-> 6:00 AM (Sun) with Clouds always visible");
} finally {
  await server.close();
}
