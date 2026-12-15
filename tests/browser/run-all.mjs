// Runs the browser suites in one emulator session (npm run test:browser), resetting the
// emulators between them. Needs Google Chrome (set CHROME_PATH if it isn't in the default place),
// and Microsoft Edge for the live-updates suite (set EDGE_PATH likewise).
// Screenshots and console logs are written to tests/.output/.
import { spawnSync } from "node:child_process";
import { assertEmulatorOnly, resetEmulators, waitForEmulators } from "../support/emulator.mjs";
import { PROJECT_DIR } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();

const suites = [
  ["Browser: account flow (sign-up, onboarding, switching, refresh, errors, loading)", "tests/browser/account-flow.mjs"],
  ["Browser: tasks, wishlist purchases and budgets", "tests/browser/behaviour.mjs"],
  ["Browser: readable button text on every theme and state, Journal calendar on computer, tablet and phone", "tests/browser/appearance.mjs"],
  ["Browser: confirmation dialogs and account deletion", "tests/browser/confirmations.mjs"],
  ["Browser: several tabs stay signed in, Log out ends the session everywhere, too-long fields refused, honest sign-out message", "tests/browser/sign-in-safety.mjs"],
  ["Browser: update notice, outdated pages and error screens", "tests/browser/updates.mjs"],
  ["Browser: installable app (PWA), service worker, offline, install steps", "tests/browser/pwa.mjs"],
  ["Browser: data safety, ticks kept when the tab closes right away (offline and online)", "tests/browser/data-safety.mjs"],
  ["Browser: live updates between Chrome and Edge, both directions, offline tick kept, nothing doubled", "tests/browser/live-sync.mjs"],
  ["Browser: a new month while the app is open (31 Dec to 1 Jan), with and without a repeating budget", "tests/browser/month-change.mjs"],
  ["Browser: phone, tablet, laptop and desktop sizes, nothing off-screen, covered or zooming, forms fit", "tests/browser/responsive.mjs"],
];
const results = [];
for (const [name, file] of suites) {
  console.log(`\n========== ${name} (${file})`);
  await resetEmulators();
  const r = spawnSync(process.execPath, [file], { cwd: PROJECT_DIR, stdio: "inherit", env: process.env, timeout: 15 * 60_000 });
  results.push([name, r.status === 0 ? "PASS" : r.error ? `FAIL (${r.error.code ?? r.error.message})` : `FAIL (exit ${r.status})`]);
}
console.log("\n========== Browser suites");
for (const [name, status] of results) console.log(`${status.padEnd(16)} ${name}`);
process.exit(results.every(([, s]) => s === "PASS") ? 0 : 1);
