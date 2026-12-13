import { KeyRound, Loader2, LogOut, ShieldAlert, Trash, TriangleAlert, UserX } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { formatAuthError, useAuth } from "../../auth/AuthContext";
import { useConfirmedLogout } from "../../auth/useConfirmedLogout";
import { AccountDeletionError, reauthMethodsFor, type DeletionStep, type ReauthMethod } from "../../data/accountDeletion";
import { useAppState } from "../../data/store";
import { resolveMode } from "../../theme/applyTheme";
import { useConfirm } from "../ui/Feedback";
import { screenBackground } from "../ui/LoadingScreen";
import { Modal } from "../ui/Overlay";

/** The server only starts a deletion within 5 minutes of re-authenticating; ask again a bit before. */
const REAUTH_FRESH_MS = 4 * 60 * 1000;
const CONFIRM_WORD = "DELETE";

/** Everything a deletion removes, as the user knows it. */
function DeletedDataList({ email }: { email?: string | null }) {
  return (
    <ul className="text-soft grid list-disc gap-1 pl-5 text-sm leading-relaxed">
      <li>Your sign-in account{email ? <> (<b className="text-[var(--c-text)]">{email}</b>)</> : null}. You won't be able to sign in with it again.</li>
      <li>Your profile, onboarding answers, settings, custom themes and Home layout.</li>
      <li>All tasks (including completed ones), events and reminders, with their alarms and notifications.</li>
      <li>Savings goals and their history, bills and payments, expenses and monthly budgets.</li>
      <li>Your wishlist, goals and milestones, notes, journal entries and quick captures.</li>
      <li>Every image you uploaded, and this device's saved copy of your data.</li>
    </ul>
  );
}

/** Settings → General: the Danger zone with "Delete account". */
export function DangerZone() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  return (
    <section
      aria-labelledby="danger-zone-title"
      className="glass panel-pad border border-[color-mix(in_srgb,var(--c-danger)_40%,transparent)]"
    >
      <h2 id="danger-zone-title" className="h-section flex items-center gap-2 text-danger-ink">
        <ShieldAlert size={18} aria-hidden /> Danger zone
      </h2>
      <p className="text-soft mt-1 mb-4 text-sm leading-relaxed">
        Permanently delete your MyLifeHub account and everything in it. This can't be undone, and nothing can be recovered
        afterwards. Other people's accounts aren't affected.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-md)] border border-[var(--line)] px-4 py-3">
        <div className="min-w-0">
          <p className="font-medium">Delete account</p>
          <p className="text-soft text-xs">
            Want a copy first? <Link className="underline" to="/settings?section=data">Download a backup</Link> before you delete.
          </p>
        </div>
        <button type="button" className="btn btn-danger btn-sm" onClick={() => setOpen(true)}>
          <UserX size={14} /> Delete account
        </button>
      </div>
      <DeleteAccountDialog open={open} onClose={() => setOpen(false)} />
    </section>
  );
}

type Step = "warn" | "verify" | "confirm" | "deleting";

const PROGRESS: Record<DeletionStep, string> = {
  starting: "Starting…",
  "deleting-data": "Deleting your data…",
  verifying: "Checking that everything is gone…",
  "removing-sign-in": "Removing your sign-in account…",
};

/**
 * Account deletion, step by step: what will be deleted → confirm it's you (password or Google) →
 * type DELETE → delete. With `resume` (an unfinished deletion), it goes straight to confirming it's
 * you and then finishes. The dialog can't be closed while the deletion runs, and success is shown
 * only after every step completed (the app then opens the sign-in page with a message).
 */
export function DeleteAccountDialog({ open, onClose, resume = false }: { open: boolean; onClose: () => void; resume?: boolean }) {
  const { user, reauthenticate, deleteAccount } = useAuth();
  const methods = user ? reauthMethodsFor(user) : [];
  const [step, setStep] = useState<Step>(resume ? "verify" : "warn");
  const [progress, setProgress] = useState<DeletionStep>("starting");
  const [password, setPassword] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState<ReauthMethod | null>(null);
  const reauthAt = useRef(0);
  const passwordId = useId();
  const typedId = useId();
  const errorId = useId();

  useEffect(() => {
    if (open) {
      setStep(resume ? "verify" : "warn");
      setProgress("starting");
      setPassword("");
      setTyped("");
      setError(null);
      setVerifying(null);
    }
  }, [open, resume]);

  const busy = step === "deleting" || verifying !== null;
  const close = () => {
    if (!busy) onClose();
  };

  const verify = async (method: ReauthMethod) => {
    if (busy) return;
    setError(null);
    setVerifying(method);
    try {
      await reauthenticate(method, password);
      reauthAt.current = Date.now();
      setPassword("");
      if (resume) void runDeletion(true);
      else setStep("confirm");
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setVerifying(null);
    }
  };

  const runDeletion = async (justVerified = false) => {
    if (!justVerified && (busy || typed.trim() !== CONFIRM_WORD)) return;
    if (Date.now() - reauthAt.current > REAUTH_FRESH_MS) {
      setError("For your security, please confirm it's you again.");
      setTyped("");
      setStep("verify");
      return;
    }
    setError(null);
    setStep("deleting");
    try {
      await deleteAccount(setProgress); // on success the app moves to the sign-in page
    } catch (err) {
      const message = err instanceof Error ? err.message : "Your account couldn't be deleted. Please try again.";
      setError(message);
      if (resume || (err instanceof AccountDeletionError && err.kind === "recent-login-required")) {
        setTyped("");
        setStep("verify");
      } else {
        setStep("confirm");
      }
    }
  };

  const errorBox = error && (
    <p id={errorId} role="alert" className="field-error mt-3">
      {error}
    </p>
  );

  let body: React.ReactNode;
  let footer: React.ReactNode;
  if (step === "warn") {
    body = (
      <div className="grid gap-3">
        <p className="text-sm leading-relaxed">
          This permanently deletes your MyLifeHub account. <b>It can't be undone</b>, and none of it can be recovered.
        </p>
        <p className="text-sm font-medium">What will be deleted:</p>
        <DeletedDataList email={user?.email} />
        <p className="text-soft text-xs leading-relaxed">
          Other MyLifeHub accounts aren't affected. Want to keep a copy?{" "}
          <Link className="underline" to="/settings?section=data" onClick={onClose}>
            Download a backup
          </Link>{" "}
          first.
        </p>
      </div>
    );
    footer = (
      <>
        <button type="button" className="btn btn-ghost" onClick={close} data-autofocus>
          Cancel
        </button>
        <button type="button" className="btn btn-danger" onClick={() => setStep("verify")}>
          Continue
        </button>
      </>
    );
  } else if (step === "verify") {
    body = (
      <div className="grid gap-3">
        <p className="text-sm leading-relaxed">
          {resume
            ? "Confirm it's really you to finish deleting this account."
            : "For your security, confirm it's really you before deleting this account."}
        </p>
        {methods.includes("password") && (
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void verify("password");
            }}
          >
            <label className="field-label !mb-0" htmlFor={passwordId}>
              Password for {user?.email}
            </label>
            <input
              id={passwordId}
              type="password"
              className="input"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby={error ? errorId : undefined}
              disabled={busy}
              data-autofocus
            />
          </form>
        )}
        {methods.includes("google") && (
          <button type="button" className="btn" disabled={busy} onClick={() => void verify("google")}>
            {verifying === "google" ? <Loader2 size={15} className="animate-spin" /> : null}
            {methods.includes("password") ? "Or confirm with Google" : "Confirm with Google"}
          </button>
        )}
        {methods.length === 0 && <p className="field-error">This account has no sign-in method that can be confirmed here.</p>}
        {errorBox}
      </div>
    );
    footer = (
      <>
        <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>
          Cancel
        </button>
        {methods.includes("password") && (
          <button type="button" className="btn btn-danger" disabled={busy || !password} onClick={() => void verify("password")}>
            {verifying === "password" ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />} Confirm
          </button>
        )}
      </>
    );
  } else {
    const deleting = step === "deleting";
    body = (
      <div className="grid gap-3">
        {resume ? (
          <p className="text-sm leading-relaxed">Finishing the deletion of your account.</p>
        ) : (
          <>
            <p className="text-sm leading-relaxed">
              Are you sure you want to permanently delete your account? Everything listed before is deleted right away.
            </p>
            <label className="field-label !mb-0" htmlFor={typedId}>
              Type <b>{CONFIRM_WORD}</b> to confirm
            </label>
            <input
              id={typedId}
              className="input"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void runDeletion();
              }}
              disabled={deleting}
              aria-describedby={error ? errorId : undefined}
              data-autofocus
            />
          </>
        )}
        {deleting && (
          <p role="status" className="text-soft flex items-center gap-2 text-sm">
            <Loader2 size={15} className="animate-spin" /> {PROGRESS[progress]} Please keep this page open.
          </p>
        )}
        {errorBox}
      </div>
    );
    footer = (
      <>
        <button type="button" className="btn btn-ghost" onClick={close} disabled={deleting}>
          Cancel
        </button>
        <button type="button" className="btn btn-danger" disabled={deleting || resume || typed.trim() !== CONFIRM_WORD} onClick={() => void runDeletion()}>
          {deleting ? <Loader2 size={15} className="animate-spin" /> : <Trash size={15} />} {deleting ? "Deleting…" : "Delete Account"}
        </button>
      </>
    );
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={step === "warn" ? "Delete your account?" : step === "verify" ? "Confirm it's you" : resume ? "Finishing account deletion" : "Delete your account permanently"}
      icon={TriangleAlert}
      accent="var(--c-danger)"
      role="alertdialog"
      footer={footer}
    >
      {body}
    </Modal>
  );
}

/**
 * Shown instead of the app when the account's deletion started but didn't finish: the account is
 * locked, so the only ways forward are finishing the deletion or logging out.
 */
export function AccountDeletionPendingScreen() {
  const { deletionError } = useAuth();
  const confirmedLogout = useConfirmedLogout();
  const confirm = useConfirm();
  const mode = resolveMode(useAppState().settings.mode);
  const [open, setOpen] = useState(false);

  const finish = async () => {
    const ok = await confirm({
      title: "Are you sure you want to permanently delete your account?",
      body: "Everything that's left of this account is deleted, then its sign-in. This can't be undone.",
      confirmLabel: "Delete Account",
      icon: UserX,
    });
    if (ok) setOpen(true);
  };

  return (
    // Shown instead of the app; just below dialogs (z 60/61) so its questions appear on top.
    <div className="fixed inset-0 z-[59] flex items-center justify-center px-6" style={{ background: screenBackground(mode) }}>
      <section role="alert" aria-live="assertive" className="glass panel-pad w-full max-w-md text-center">
        <span
          className="mx-auto mb-3 grid size-12 place-items-center rounded-full"
          style={{ background: "color-mix(in srgb, var(--c-danger) 12%, transparent)", color: "var(--c-danger-ink)" }}
          aria-hidden
        >
          <UserX size={22} />
        </span>
        <h1 className="h-card">Finish deleting your account</h1>
        <p className="text-soft mt-2 text-sm leading-relaxed">
          You started deleting this account, but it didn't finish. It's locked: nothing can be added or changed. Finish
          deleting to remove everything that's left, or log out.
        </p>
        {deletionError && <p className="field-error mt-3">{deletionError}</p>}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" className="btn btn-danger" onClick={() => void finish()}>
            <Trash size={15} /> Finish Deleting
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void confirmedLogout()} data-autofocus>
            <LogOut size={15} /> Log out
          </button>
        </div>
      </section>
      <DeleteAccountDialog open={open} onClose={() => setOpen(false)} resume />
    </div>
  );
}
