/**
 * Places that hold edits the user hasn't saved yet (an open editor, the theme editor) register a
 * check here while they're open, so app-wide actions such as "Reload MyLifeHub" can ask before
 * throwing those edits away.
 */
const checks = new Set<() => boolean>();

/** Registers a check; returns the function that removes it (use it as an effect's cleanup). */
export function registerUnsavedChanges(hasUnsaved: () => boolean): () => void {
  checks.add(hasUnsaved);
  return () => {
    checks.delete(hasUnsaved);
  };
}

/** Whether anything open right now has unsaved edits. */
export function hasUnsavedChanges(): boolean {
  for (const check of checks) {
    try {
      if (check()) return true;
    } catch {
      /* a broken check never blocks the question */
    }
  }
  return false;
}
