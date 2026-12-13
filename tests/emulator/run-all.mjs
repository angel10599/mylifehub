// Runs every emulator suite in one emulator session (npm run test:emulator), resetting the
// emulators between suites so their test accounts don't collide. Exits non-zero if any fails.
import { spawnSync } from "node:child_process";
import { assertEmulatorOnly, resetEmulators, waitForEmulators } from "../support/emulator.mjs";
import { PROJECT_DIR } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();

const suites = [
  ["Rules: security and ownership", "tests/emulator/rules-security.mjs"],
  ["Rules: new fields, both reminder shapes, real load and sync", "tests/emulator/rules-fields.mjs"],
  ["Account sessions and isolation", "tests/emulator/session.mjs"],
  ["Data safety: edits kept when the app closes, recovery without overwriting other devices", "tests/emulator/data-safety.mjs"],
  ["Live updates between browsers: both directions, nothing overwritten, doubled or leaked", "tests/emulator/live-sync.mjs"],
  ["Refused changes: never block the others, named, kept, saved once fixed; what logging out reports", "tests/emulator/sync-refusals.mjs"],
  ["Rules smoke test", "tests/firestore-rules-smoke.mjs"],
  ["Storage quota (5 MiB, actual image bytes): rules & bypass prevention", "tests/storage-quota-emulator.mjs"],
  ["Storage quota SDK transactions & concurrency", "tests/emulator/storage-quota-sdk.mjs"],
  ["Storage lifecycle: replace, delete, Clear All, import/export, offline, orphans, reconcile", "tests/emulator/storage-lifecycle.mjs"],
  ["Account deletion (Spark plan): rules, lock, interruption and resume, cleanup", "tests/emulator/account-deletion.mjs"],
];
const results = [];
for (const [name, file] of suites) {
  console.log(`\n========== ${name} (${file})`);
  await resetEmulators();
  const r = spawnSync(process.execPath, [file], { cwd: PROJECT_DIR, stdio: "inherit", env: process.env, timeout: 15 * 60_000 });
  results.push([name, r.status === 0 ? "PASS" : r.error ? `FAIL (${r.error.code ?? r.error.message})` : `FAIL (exit ${r.status})`]);
}
console.log("\n========== Emulator suites");
for (const [name, status] of results) console.log(`${status.padEnd(16)} ${name}`);
process.exit(results.every(([, s]) => s === "PASS") ? 0 : 1);
