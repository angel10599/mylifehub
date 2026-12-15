import { Bug, RotateCw, Sparkles, WifiOff, type LucideIcon } from "lucide-react";
import { Component, useEffect, useState, type ReactNode } from "react";
import { getState } from "../../data/store";
import { checkForUpdate, currentBuild, holdUpdateNotice, isChunkLoadError } from "../../lib/appUpdate";
import { resolveMode } from "../../theme/applyTheme";
import { RELOAD_LABEL, UPDATED_TITLE, useReloadMyLifeHub } from "../shell/UpdateNotice";
import { useConfirm, type ConfirmInput } from "./Feedback";
import { screenBackground } from "./LoadingScreen";

type Variant = "page" | "screen";

/**
 * Catches errors while showing the app, so the user gets a clear message and a way back instead of
 * a blank page.
 *
 * - "page": inside the app shell, around the current page (the sidebar keeps working).
 * - "screen": around the whole app, for anything else. Covers the screen.
 *
 * Changing `resetKey` (the address) clears the error, so moving to another page starts fresh.
 *
 * When the error is a page whose code couldn't be downloaded, it checks what happened: a newer
 * version was deployed ("MyLifeHub has been updated!"), the device is offline, or a loading problem.
 */
interface BoundaryProps {
  variant: Variant;
  resetKey: string;
  children: ReactNode;
}
interface BoundaryState {
  error: { value: unknown } | null;
  resetKey: string;
}

export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, resetKey: this.props.resetKey };

  // React itself reports the error to the console; the fallback below handles the user side.
  static getDerivedStateFromError(value: unknown): Partial<BoundaryState> {
    return { error: { value } };
  }

  // A different address clears the error before the next render (no flash of the old message).
  static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): Partial<BoundaryState> | null {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  render() {
    if (this.state.error) return <ErrorFallback error={this.state.error.value} variant={this.props.variant} />;
    return this.props.children;
  }
}

type Kind = "checking" | "update" | "offline" | "page-failed" | "crash";

const COPY: Record<Exclude<Kind, "checking">, { icon: LucideIcon; title: string; body: string; tint: string }> = {
  update: {
    icon: Sparkles,
    title: UPDATED_TITLE,
    body: "This page is part of a newer version of MyLifeHub. Reload to open it. Your saved data stays safe.",
    tint: "var(--c-primary)",
  },
  offline: {
    icon: WifiOff,
    title: "You seem to be offline",
    body: "This page couldn't be loaded. Check your internet connection, then reload MyLifeHub.",
    tint: "#c98a2b",
  },
  "page-failed": {
    icon: RotateCw,
    title: "This page couldn't be loaded",
    body: "Something interrupted loading this page. Reload MyLifeHub to try again. Your saved data is safe.",
    tint: "#c98a2b",
  },
  crash: {
    icon: Bug,
    title: "Something went wrong",
    body: "MyLifeHub ran into a problem showing this page. Your saved data is safe. Reload MyLifeHub to continue.",
    tint: "var(--c-danger-ink)",
  },
};

function ErrorFallback({ error, variant }: { error: unknown; variant: Variant }) {
  const [kind, setKind] = useState<Kind>(() => (isChunkLoadError(error) ? "checking" : "crash"));

  // Only one Reload button at a time: the floating notice waits while this message shows.
  useEffect(() => holdUpdateNotice(), []);

  useEffect(() => {
    if (kind !== "checking") return;
    let cancelled = false;
    void checkForUpdate({ force: true }).then((res) => {
      if (cancelled) return;
      const outdated = res.status === "ok" && res.version !== currentBuild();
      setKind(outdated ? "update" : res.status === "offline" || navigator.onLine === false ? "offline" : "page-failed");
    });
    return () => {
      cancelled = true;
    };
  }, [kind]);

  return variant === "page" ? <PageFallback kind={kind} error={error} /> : <ScreenFallback kind={kind} error={error} />;
}

/** Inside the app shell: the confirmation dialogs are available. */
function PageFallback({ kind, error }: { kind: Kind; error: unknown }) {
  const confirm = useConfirm();
  const { reload, saving } = useReloadMyLifeHub(confirm);
  return (
    <div className="grid min-h-[52vh] place-items-center px-4 py-10">
      <Message kind={kind} error={error} saving={saving} onReload={reload} />
    </div>
  );
}

/** Around the whole app (the app itself may be what failed): questions are asked in place. */
function ScreenFallback({ kind, error }: { kind: Kind; error: unknown }) {
  const [question, setQuestion] = useState<(ConfirmInput & { resolve: (ok: boolean) => void }) | null>(null);
  const ask = (q: ConfirmInput) => new Promise<boolean>((resolve) => setQuestion({ ...q, resolve }));
  const { reload, saving } = useReloadMyLifeHub(ask);
  const answer = (ok: boolean) => {
    question?.resolve(ok);
    setQuestion(null);
  };
  let mode: "light" | "dark" = "light";
  try {
    mode = resolveMode(getState().settings.mode);
  } catch {
    /* keep light */
  }
  return (
    <div className="fixed inset-0 z-[59] flex items-center justify-center px-6" style={{ background: screenBackground(mode) }}>
      {question ? (
        <section role="alertdialog" aria-labelledby="fallback-question" className="glass panel-pad w-full max-w-md text-center">
          <h1 id="fallback-question" className="h-card">
            {question.title}
          </h1>
          {question.body && <p className="text-soft mt-2 text-sm leading-relaxed">{question.body}</p>}
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => answer(false)} autoFocus>
              {question.cancelLabel ?? "Cancel"}
            </button>
            <button type="button" className="btn btn-danger" onClick={() => answer(true)}>
              {question.confirmLabel}
            </button>
          </div>
        </section>
      ) : (
        <Message kind={kind} error={error} saving={saving} onReload={reload} />
      )}
    </div>
  );
}

function Message({ kind, error, saving, onReload }: { kind: Kind; error: unknown; saving: boolean; onReload: () => void }) {
  if (kind === "checking") {
    return (
      <section role="status" className="glass panel-pad w-full max-w-md text-center">
        <p className="text-soft text-sm">Loading this page...</p>
      </section>
    );
  }
  const c = COPY[kind];
  const Icon = c.icon;
  const detail = kind === "crash" ? describe(error) : "";
  return (
    <section role="alert" aria-live="assertive" className="glass panel-pad w-full max-w-md text-center" data-error-kind={kind}>
      <span
        className="mx-auto mb-3 grid size-12 place-items-center rounded-full"
        style={{ background: `color-mix(in srgb, ${c.tint} 16%, transparent)`, color: c.tint }}
        aria-hidden
      >
        <Icon size={22} />
      </span>
      <h1 className="h-card">{c.title}</h1>
      <p className="text-soft mt-2 text-sm leading-relaxed">{c.body}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <button type="button" className="btn btn-primary" onClick={() => void onReload()} disabled={saving}>
          <RotateCw size={15} /> {saving ? "Saving your changes..." : RELOAD_LABEL}
        </button>
      </div>
      {detail && (
        <details className="text-soft mt-4 text-left text-xs">
          <summary className="cursor-pointer">Details</summary>
          <p className="mt-1 wrap-anywhere">{detail}</p>
        </details>
      )}
    </section>
  );
}

function describe(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`.slice(0, 300);
  return String(error).slice(0, 300);
}
