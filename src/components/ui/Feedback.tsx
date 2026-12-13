import { CircleCheck, CircleExclamationPoint, Info, Sparkles, Trash, X, type LucideIcon } from "lucide-react";
import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx, uid } from "../../lib/format";
import { Modal } from "./Overlay";

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

type Tone = "success" | "info" | "error" | "celebrate";
interface ToastInput {
  title: string;
  body?: string;
  tone?: Tone;
  action?: { label: string; onClick: () => void };
  duration?: number;
}
interface ToastItem extends ToastInput {
  id: string;
  closing?: boolean;
}

const ToastCtx = createContext<(t: ToastInput) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

const TONE_ICON = { success: CircleCheck, info: Info, error: CircleExclamationPoint, celebrate: Sparkles };
const TONE_COLOR = { success: "var(--c-success)", info: "var(--c-primary)", error: "var(--c-danger)", celebrate: "var(--c-secondary)" };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, number>());

  const dismiss = useCallback((id: string) => {
    setItems((xs) => xs.map((x) => (x.id === id ? { ...x, closing: true } : x)));
    window.setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 240);
    const t = timers.current.get(id);
    if (t) window.clearTimeout(t);
    timers.current.delete(id);
  }, []);

  const push = useCallback(
    (t: ToastInput) => {
      const id = uid("toast_");
      setItems((xs) => [...xs.slice(-3), { ...t, id }]);
      timers.current.set(id, window.setTimeout(() => dismiss(id), t.duration ?? (t.action ? 6000 : 3800)));
    },
    [dismiss],
  );

  return (
    <ToastCtx.Provider value={push}>
      {children}
      {createPortal(
        <div className="toast-region pointer-events-none fixed right-4 bottom-4 z-[90] flex flex-col items-end gap-2 max-md:right-1/2 max-md:bottom-[calc(88px+env(safe-area-inset-bottom))] max-md:translate-x-1/2 max-md:items-center" aria-live="polite" role="status">
          {items.map((t) => {
            const Icon = TONE_ICON[t.tone ?? "success"];
            return (
              <div key={t.id} className={cx("toast glass-strong", t.closing && "closing")}>
                <span className="grid size-8 flex-none place-items-center rounded-[var(--r-xs)]" style={{ background: `color-mix(in srgb, ${TONE_COLOR[t.tone ?? "success"]} 20%, transparent)`, color: TONE_COLOR[t.tone ?? "success"] }}>
                  <Icon size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug font-semibold">{t.title}</p>
                  {t.body && <p className="text-soft text-small leading-snug">{t.body}</p>}
                </div>
                {t.action && (
                  <button
                    className="btn btn-tint btn-sm"
                    onClick={() => {
                      t.action!.onClick();
                      dismiss(t.id);
                    }}
                  >
                    {t.action.label}
                  </button>
                )}
                <button className="btn btn-ghost btn-icon btn-sm" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
                  <X size={15} />
                </button>
              </div>
            );
          })}
        </div>,
        document.body,
      )}
    </ToastCtx.Provider>
  );
}

/* ------------------------------------------------------------------ */
/* Confirm dialog                                                      */
/* ------------------------------------------------------------------ */

/**
 * One confirmation dialog for the whole app. Ask before anything significant (deleting, resetting,
 * replacing data, logging out, discarding edits); never for navigation or viewing.
 *
 *   if (await confirm({ title: "Are you sure you want to delete this task?", body: "…",
 *                       confirmLabel: "Delete Task" })) remove("tasks", id);
 *
 * - Resolves true only when the user presses the confirm button; Cancel, Escape, the close button
 *   and the backdrop all resolve false, so the action never runs.
 * - Cancel is focused first (the safe default). Destructive actions ("danger", the default) get
 *   the warning colours; others ("default") a normal primary button.
 * - Each question resolves exactly once: repeated clicks are ignored, and a new question asked
 *   while one is open counts as a cancel of the earlier one.
 */
export interface ConfirmInput {
  /** The question, e.g. "Are you sure you want to delete this task?" */
  title: string;
  /** What will happen (and what won't), in plain words. */
  body?: ReactNode;
  /** The specific action, e.g. "Delete Task" or "Log Out". */
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
  /** Icon next to the title (a bin for deletions by default). */
  icon?: LucideIcon;
}
type PendingConfirm = ConfirmInput & { resolve: (v: boolean) => void };

const ConfirmCtx = createContext<(c: ConfirmInput) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<PendingConfirm | null>(null);
  const [open, setOpen] = useState(false);
  /** The question still waiting for an answer (null once answered). */
  const pending = useRef<PendingConfirm | null>(null);
  const bodyId = useId();

  const confirm = useCallback(
    (c: ConfirmInput) =>
      new Promise<boolean>((resolve) => {
        pending.current?.resolve(false);
        const next: PendingConfirm = { ...c, resolve };
        pending.current = next;
        setReq(next);
        setOpen(true);
      }),
    [],
  );

  const finish = (v: boolean) => {
    const current = pending.current;
    if (!current) return; // already answered (double click, or clicked while closing)
    pending.current = null;
    setOpen(false);
    current.resolve(v);
  };

  const danger = (req?.tone ?? "danger") === "danger";
  const Icon = req?.icon ?? (danger ? Trash : Info);
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Modal
        open={open}
        onClose={() => finish(false)}
        title={req?.title ?? ""}
        icon={Icon}
        accent={danger ? "var(--c-danger)" : undefined}
        role="alertdialog"
        describedBy={req?.body ? bodyId : undefined}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => finish(false)} disabled={!open} data-autofocus>
              {req?.cancelLabel ?? "Cancel"}
            </button>
            <button type="button" className={cx("btn", danger ? "btn-danger" : "btn-primary")} onClick={() => finish(true)} disabled={!open}>
              {req?.confirmLabel ?? "Confirm"}
            </button>
          </>
        }
      >
        {req?.body && (
          <div id={bodyId} className="text-soft measure">
            {typeof req.body === "string" ? <p>{req.body}</p> : req.body}
          </div>
        )}
      </Modal>
    </ConfirmCtx.Provider>
  );
}
