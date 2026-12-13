import { RotateCw, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  checkForUpdate,
  dismissUpdateNotice,
  reloadMyLifeHub,
  saveBeforeReload,
  startUpdateChecks,
  useUpdateState,
} from "../../lib/appUpdate";
import { hasUnsavedChanges } from "../../lib/unsavedChanges";
import { useRoomForNotice } from "./InstallApp";
import { useConfirm, type ConfirmInput } from "../ui/Feedback";

export const UPDATED_TITLE = "MyLifeHub has been updated!";
export const RELOAD_LABEL = "Reload MyLifeHub";

const UNSAVED_QUESTION: ConfirmInput = {
  title: "You have unsaved changes. Are you sure you want to discard them?",
  body: "Reloading MyLifeHub closes what you're editing, and the changes you haven't saved will be lost. Choose Keep Editing to go back and save them.",
  confirmLabel: "Discard Changes",
  cancelLabel: "Keep Editing",
  icon: TriangleAlert,
};
const NOT_SAVED_QUESTION: ConfirmInput = {
  title: "Some changes haven't been saved yet. Reload anyway?",
  body: "MyLifeHub couldn't confirm that your latest changes reached the cloud (you may be offline). If you reload now, they could be lost. Check your connection and try again, or reload anyway.",
  confirmLabel: "Reload Anyway",
  cancelLabel: "Stay Here",
  icon: TriangleAlert,
};

/**
 * Reloading safely: asks before discarding edits in an open editor, saves pending changes to the
 * cloud first, and asks again if they couldn't be saved. `ask` shows a question and resolves true
 * for the confirm button.
 */
export function useReloadMyLifeHub(ask: (q: ConfirmInput) => Promise<boolean>) {
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  const reload = async () => {
    if (running.current) return;
    running.current = true;
    let reloading = false;
    try {
      if (hasUnsavedChanges() && !(await ask(UNSAVED_QUESTION))) return;
      setSaving(true);
      const saved = await saveBeforeReload();
      if (!saved && !(await ask(NOT_SAVED_QUESTION))) return;
      reloading = true;
      reloadMyLifeHub();
    } finally {
      // While the page reloads, the button stays busy so it can't be pressed twice.
      if (!reloading) {
        setSaving(false);
        running.current = false;
      }
    }
  };
  return { reload, saving };
}

/**
 * The "MyLifeHub has been updated!" notice. Shows on every page (including sign-in) when a newer
 * version has been deployed; reloads only when the user presses the button.
 */
export function UpdateNotice() {
  const { showNotice } = useUpdateState();
  const confirm = useConfirm();
  const { reload, saving } = useReloadMyLifeHub(confirm);
  const { pathname } = useLocation();
  const [box, setBox] = useState<HTMLElement | null>(null);
  // The page keeps room for the notice while it shows, so it never covers content or buttons.
  useRoomForNotice(showNotice ? box : null);

  useEffect(() => startUpdateChecks(), []);
  // Moving around the app is a good moment to look (at most every 30 s).
  useEffect(() => {
    void checkForUpdate();
  }, [pathname]);

  if (!showNotice) return null;
  return (
    // Just below dialogs (z 60/61), so their questions (e.g. unsaved changes) appear on top.
    <div
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[59] flex justify-center px-4 max-md:top-[calc(env(safe-area-inset-top)+0.75rem)] max-md:bottom-auto"
      role="status"
      aria-live="polite"
    >
      <section
        ref={setBox}
        className="glass-strong pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-[var(--r-md)] p-4 shadow-lg"
        // Solid like the app's popovers, so whatever is underneath never shows through the text.
        style={{ background: "color-mix(in srgb, var(--c-glass) 94%, var(--c-bg2))" }}
        aria-labelledby="update-notice-title"
      >
        <span
          className="grid size-9 flex-none place-items-center rounded-full"
          style={{ background: "color-mix(in srgb, var(--c-primary) 18%, transparent)", color: "var(--c-primary)" }}
          aria-hidden
        >
          <Sparkles size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="update-notice-title" className="text-sm leading-snug font-semibold">
            {UPDATED_TITLE}
          </h2>
          <p className="text-soft mt-0.5 text-small leading-snug">A new version is ready. Reload to start using it. Your saved data stays safe.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void reload()} disabled={saving}>
              <RotateCw size={14} /> {saving ? "Saving your changes..." : RELOAD_LABEL}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={dismissUpdateNotice} disabled={saving}>
              Later
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
