// Builds the app for a browser test, connected to the Firebase emulators:
//   node tests/support/build-for-tests.mjs <output folder>
// The project's .env (real Firebase keys) is never read: Vite gets an empty env folder, and the
// app's Firebase set-up (src/lib/firebase) is swapped for one that talks to the local emulators.
// Run as a separate process, so the memory the build uses is given back before the test starts.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const outDir = process.argv[2];
if (!outDir) throw new Error("usage: node tests/support/build-for-tests.mjs <output folder>");
const PROJECT = fileURLToPath(new URL("../..", import.meta.url));
const ENV_DIR = join(PROJECT, "tests", ".output", "vite-env");
mkdirSync(ENV_DIR, { recursive: true });

const EMU_MODULE = `
import { getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from "firebase/auth";
import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from "firebase/firestore";
const app = getApps().length ? getApps()[0] : initializeApp({ apiKey: "demo-key", authDomain: "demo-mylifehub.firebaseapp.com", projectId: "demo-mylifehub", appId: "1:1:web:1" });
const auth = getAuth(app);
connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }), ignoreUndefinedProperties: true });
connectFirestoreEmulator(db, "127.0.0.1", 8085);
const googleProvider = new GoogleAuthProvider();
export const missingFirebaseEnvKeys = [];
export const isFirebaseConfigured = true;
export { app, auth, db, googleProvider };
`;
const emuPlugin = {
  name: "emulator-firebase",
  enforce: "pre",
  resolveId(source, importer) {
    if (importer && /[\\/]src[\\/]/.test(importer) && /(^|\/)lib\/firebase$/.test(source)) return "\0emu-firebase.js";
  },
  load(id) {
    if (id === "\0emu-firebase.js") return EMU_MODULE;
  },
};

const vite = await import(pathToFileURL(join(PROJECT, "node_modules/vite/dist/node/index.js")).href);
await vite.build({
  configFile: join(PROJECT, "vite.config.ts"),
  root: PROJECT,
  envDir: ENV_DIR,
  logLevel: "error",
  plugins: [emuPlugin],
  build: { outDir, emptyOutDir: true },
});
console.log(`built for the emulators: ${outDir}`);
