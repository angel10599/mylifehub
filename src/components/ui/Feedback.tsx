import { CircleCheck, CircleExclamationPoint, Info, Sparkles, Trash, X } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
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
const TONE_COLOR = { success: "#5fbf94", info: "var(--c-primary)", error: "#e5687e", celebrate: "var(--c-secondary)" };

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
        <div className="pointer-events-none fixed right-4 bottom-4 z-[90] flex flex-col items-end gap-2 max-md:right-1/2 max-md:bottom-[calc(88px+env(safe-area-inset-bottom))] max-md:translate-x-1/2 max-md:items-center" aria-live="polite" role="status">
          {items.map((t) => {
            const Icon = TONE_ICON[t.tone ?? "success"];
            return (
              <div key={t.id} className={cx("toast glass-strong", t.closing && "closing")}>
                <span className="grid size-8 flex-none place-items-center rounded-[var(--r-xs)]" style={{ background: `color-mix(in srgb, ${TONE_COLOR[t.tone ?? "success"]} 20%, transparent)`, color: TONE_COLOR[t.tone ?? "success"] }}>
                  <Icon size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug font-semibold">{t.title}</p>
                  {t.body && <p className="text-soft text-[0.8rem] leading-snug">{t.body}</p>}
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

interface ConfirmInput {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
}
const ConfirmCtx = createContext<(c: ConfirmInput) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<(ConfirmInput & { resolve: (v: boolean) => void }) | null>(null);
  const [open, setOpen] = useState(false);

  const confirm = useCallback(
    (c: ConfirmInput) =>
      new Promise<boolean>((resolve) => {
        setReq({ ...c, resolve });
        setOpen(true);
      }),
    [],
  );

  const finish = (v: boolean) => {
    req?.resolve(v);
    setOpen(false);
  };

  const danger = (req?.tone ?? "danger") === "danger";
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Modal
        open={open}
        onClose={() => finish(false)}
        title={req?.title ?? ""}
        icon={danger ? Trash : Info}
        accent={danger ? "#f08a8a" : undefined}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => finish(false)}>
              {req?.cancelLabel ?? "Keep it"}
            </button>
            <button className={cx("btn", danger ? "btn-danger" : "btn-primary")} onClick={() => finish(true)} data-autofocus>
              {req?.confirmLabel ?? "Delete"}
            </button>
          </>
        }
      >
        {req?.body && <p className="text-soft measure">{req.body}</p>}
      </Modal>
    </ConfirmCtx.Provider>
  );
}
