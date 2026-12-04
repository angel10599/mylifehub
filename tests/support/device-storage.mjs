// The emulator tests' stand-in for a browser's localStorage (tests/support/store-page.mjs) keeps each
// key in a file. On Windows, replacing a file that another process has open at that moment (the test
// reading what a device kept, antivirus, the search indexer) is refused with EPERM/EACCES/EBUSY, which
// a browser's localStorage never does. The page retries such writes and notes them in this log, so a
// write the harness couldn't make is reported as a harness problem, never mistaken for the app losing
// a change.
import { readFileSync } from "node:fs";

/** The log of retried and failed storage writes for a device folder. */
export const harnessLogFile = (deviceDir) => `${deviceDir}~harness.log`;

/** Windows' "the file is in use" refusals, worth retrying. */
export const FILE_IN_USE = new Set(["EPERM", "EACCES", "EBUSY"]);

/** What the pages of these device folders had to retry, and what they couldn't write at all. */
export function harnessStorageReport(deviceDirs) {
  const lines = deviceDirs.flatMap((dir) => {
    try {
      return readFileSync(harnessLogFile(dir), "utf8").split("\n").filter(Boolean);
    } catch {
      return [];
    }
  });
  return { retried: lines.filter((l) => l.startsWith("retried")).length, failed: lines.filter((l) => l.startsWith("FAILED")) };
}
