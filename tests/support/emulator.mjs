// Safety and reliability helpers for tests that use the Firebase emulators.
//
// Safety: every emulator test calls assertEmulatorOnly() first. It stops the test unless the
// Firestore and Auth emulators are set (by `firebase emulators:exec`) to a local address and the
// project is a "demo-" project, which Firebase never connects to real services. The test clients
// also use the demo project id and connect*Emulator(), so they can't reach mylifehub-f8075.
//
// Reliability: right after the emulators start, the first Firestore connection sometimes stalls
// ("client is offline"). waitForEmulators() and warmUp() wait and retry until it's ready.

/** The only project the tests use. "demo-" projects can't reach production. */
export const TEST_PROJECT_ID = "demo-mylifehub";
export const FIRESTORE_PORT = 8085;
export const AUTH_PORT = 9099;

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/;

export function assertEmulatorOnly() {
  const firestore = process.env.FIRESTORE_EMULATOR_HOST;
  const auth = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const project = process.env.GCLOUD_PROJECT ?? "";
  const problems = [];
  if (!firestore || !LOCAL_HOST.test(firestore)) problems.push(`FIRESTORE_EMULATOR_HOST is "${firestore ?? ""}", not a local emulator`);
  if (!auth || !LOCAL_HOST.test(auth)) problems.push(`FIREBASE_AUTH_EMULATOR_HOST is "${auth ?? ""}", not a local emulator`);
  if (project !== TEST_PROJECT_ID) problems.push(`project is "${project}", expected ${TEST_PROJECT_ID}`);
  if (problems.length) {
    console.error("Refusing to run: these tests only run against the local Firebase emulators.\n - " + problems.join("\n - "));
    console.error(`Run them with the npm scripts (npm run test:emulator / test:browser).`);
    process.exit(2);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Waits until the Firestore and Auth emulators answer HTTP requests. */
export async function waitForEmulators(timeoutMs = 60_000) {
  const urls = [`http://${process.env.FIRESTORE_EMULATOR_HOST}/`, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/`];
  const t0 = Date.now();
  for (const url of urls) {
    for (;;) {
      try {
        await fetch(url);
        break;
      } catch {
        if (Date.now() - t0 > timeoutMs) throw new Error(`Emulator at ${url} did not start within ${timeoutMs / 1000}s`);
        await sleep(500);
      }
    }
  }
}

/**
 * Retries a harmless read until this Firestore client is really connected. A denied read counts
 * as connected; only "unavailable" (the start-up stall) is retried.
 */
export async function warmUp(db, timeoutMs = 90_000) {
  const { doc, getDoc } = await import("firebase/firestore");
  const t0 = Date.now();
  for (let attempt = 1; ; attempt++) {
    try {
      await getDoc(doc(db, "emulator-warmup", "ping"));
      return;
    } catch (err) {
      if (err?.code === "permission-denied") return;
      if (err?.code !== "unavailable" || Date.now() - t0 > timeoutMs) throw err;
      await sleep(Math.min(5000, 500 * attempt));
    }
  }
}

/** Deletes all emulator accounts and documents of the test project, so suites don't collide. */
export async function resetEmulators() {
  const fs = process.env.FIRESTORE_EMULATOR_HOST;
  const auth = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  await fetch(`http://${fs}/emulator/v1/projects/${TEST_PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`http://${auth}/emulator/v1/projects/${TEST_PROJECT_ID}/accounts`, { method: "DELETE" });
}
