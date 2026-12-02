import { Check, ChevronDown, X, type LucideIcon } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { cx } from "../../lib/format";

/** Keeps a component mounted while its exit animation plays. */
export function usePresence(open: boolean, ms = 200) {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!mounted) return;
    setClosing(true);
    const t = window.setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, ms);
    return () => window.clearTimeout(t);
  }, [open, ms, mounted]);
  return { mounted, closing };
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])';

let openModals = 0;

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  wide,
  icon: Icon,
  accent,
  role = "dialog",
  describedBy,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  icon?: LucideIcon;
  accent?: string;
  /** "alertdialog" for questions that need an answer (confirmations). */
  role?: "dialog" | "alertdialog";
  /** Id of the element that explains the dialog (read out with the title). */
  describedBy?: string;
}) {
  const { mounted, closing } = usePresence(open, 210);
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const lastFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    lastFocus.current = document.activeElement as HTMLElement;
    openModals++;
    document.body.style.overflow = "hidden";
    const t = window.setTimeout(() => {
      const el = ref.current?.querySelector<HTMLElement>("[data-autofocus]") ?? ref.current?.querySelector<HTMLElement>("input,textarea") ?? ref.current;
      el?.focus({ preventScroll: true });
    }, 40);
    return () => {
      window.clearTimeout(t);
      openModals--;
      if (openModals <= 0) document.body.style.overflow = "";
      lastFocus.current?.focus?.({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        // Only the top-most modal reacts
        const all = document.querySelectorAll(".modal");
        if (all[all.length - 1] === ref.current) {
          e.stopPropagation();
          onClose();
        }
      }
      if (e.key === "Tab" && ref.current) {
        const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;
  return createPortal(
    <>
      <div className={cx("scrim", closing && "closing")} onClick={onClose} />
      <div
        ref={ref}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={cx("modal glass-strong", wide && "wide", closing && "closing")}
      >
        <div className="flex items-start gap-3 px-5 pt-5 pb-3 sm:px-6">
          {Icon && (
            <span className="grid size-10 flex-none place-items-center rounded-[var(--r-sm)]" style={{ background: `color-mix(in srgb, ${accent ?? "var(--c-primary)"} 20%, transparent)`, color: `color-mix(in srgb, ${accent ?? "var(--c-primary)"} 60%, var(--c-text))` }}>
              <Icon size={19} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="h-section">
              {title}
            </h2>
            {description && <p className="text-soft mt-0.5 text-sm">{description}</p>}
          </div>
          <button className="btn btn-ghost btn-icon btn-sm -mr-1" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--line)] px-5 py-4 sm:px-6">{footer}</div>}
      </div>
    </>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Popover                                                             */
/* ------------------------------------------------------------------ */

type Align = "start" | "end";

function usePosition(
  anchor: RefObject<HTMLElement | null>,
  open: boolean,
  align: Align,
  width?: number | "anchor",
  minWidth = 0,
) {
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width?: number; origin: string; maxH: number }>({ left: 0, top: 0, origin: "top left", maxH: 400 });
  const update = useCallback(() => {
    const el = anchor.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const baseW = width === "anchor" ? r.width : width ?? 240;
    const w = Math.min(vw - 16, Math.max(baseW, minWidth));
    let left = align === "end" ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, vw - w - 8));
    const below = vh - r.bottom;
    const above = r.top;
    const flip = below < 260 && above > below;
    setPos({
      left,
      width: w,
      top: flip ? undefined : r.bottom + 6,
      bottom: flip ? vh - r.top + 6 : undefined,
      origin: `${flip ? "bottom" : "top"} ${align === "end" ? "right" : "left"}`,
      maxH: Math.max(160, (flip ? above : below) - 20),
    });
  }, [anchor, align, width, minWidth]);
  useLayoutEffect(() => {
    if (!open) return;
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, update]);
  return pos;
}

export function Popover({
  anchor,
  open,
  onClose,
  children,
  align = "start",
  width,
  minWidth = 0,
  className,
  label,
}: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: Align;
  width?: number | "anchor";
  minWidth?: number;
  className?: string;
  label?: string;
}) {
  const { mounted, closing } = usePresence(open, 140);
  const ref = useRef<HTMLDivElement>(null);
  const pos = usePosition(anchor, open, align, width, minWidth);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        anchor.current?.focus();
      }
    };
    // Capture phase so an open popover handles Escape before a surrounding modal does
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose, anchor]);

  if (!mounted) return null;
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      className={cx("popover glass-strong", closing && "closing", className)}
      style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxH, ["--origin" as string]: pos.origin }}
    >
      {children}
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Menu                                                                */
/* ------------------------------------------------------------------ */

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  danger?: boolean;
  hidden?: boolean;
}

export function Menu({
  items,
  trigger,
  align = "end",
  label = "More actions",
}: {
  items: MenuItem[];
  trigger: (p: { ref: RefObject<HTMLButtonElement | null>; onClick: () => void; "aria-expanded": boolean; "aria-haspopup": "menu"; "aria-label": string }) => ReactNode;
  align?: Align;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLButtonElement>(null);
  const visible = items.filter((i) => !i.hidden);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setActive(0);
      window.setTimeout(() => listRef.current?.focus(), 20);
    }
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (a + 1) % visible.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (a - 1 + visible.length) % visible.length);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      visible[active]?.onSelect();
      setOpen(false);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <>
      {trigger({ ref, onClick: () => setOpen((o) => !o), "aria-expanded": open, "aria-haspopup": "menu", "aria-label": label })}
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} align={align} width={210} label={label}>
        <div ref={listRef} role="menu" tabIndex={-1} onKeyDown={onKey} className="p-1.5 outline-none">
          {visible.map((it, i) => (
            <button
              key={it.label}
              role="menuitem"
              data-active={i === active}
              onMouseEnter={() => setActive(i)}
              className={cx("menu-item", it.danger && "danger")}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                it.onSelect();
              }}
            >
              {it.icon && <it.icon size={16} className="flex-none opacity-75" />}
              {it.label}
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Select (custom listbox)                                             */
/* ------------------------------------------------------------------ */

export interface Option<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  color?: string;
  hint?: string;
  count?: number;
  disabled?: boolean;
}

/**
 * The one dropdown used across MyLifeHub. Wording, sizing and layout rules live in
 * src/data/options.ts. Default size matches form inputs; `compact` is the toolbar and
 * filter size. `icon` marks the trigger (e.g. SORT_ICON) when the chosen option has none.
 */
export function Select<T extends string>({
  value,
  onChange,
  options,
  id,
  className,
  placeholder = "Choose…",
  ariaLabel,
  compact,
  icon: LeadIcon,
  disabled,
}: {
  value: T | undefined;
  onChange: (v: T) => void;
  options: Option<T>[];
  id?: string;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  compact?: boolean;
  icon?: LucideIcon;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const current = options.find((o) => o.value === value);

  /** Next enabled option from `from` in direction `dir`, or `from` when there is none. */
  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) if (!options[i].disabled) return i;
    return from;
  };

  useEffect(() => {
    if (open) {
      const sel = options.findIndex((o) => o.value === value);
      setActive(sel >= 0 ? sel : Math.max(0, options.findIndex((o) => !o.disabled)));
      window.setTimeout(() => listRef.current?.focus(), 20);
    }
  }, [open, options, value]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const choose = (v: T) => {
    onChange(v);
    setOpen(false);
    ref.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => step(a, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => step(a, -1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive((a) => (step(-1, 1) >= 0 ? step(-1, 1) : a));
    } else if (e.key === "End") {
      e.preventDefault();
      setActive((a) => (step(options.length, -1) < options.length ? step(options.length, -1) : a));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (options[active] && !options[active].disabled) choose(options[active].value);
    } else if (e.key === "Tab") {
      setOpen(false);
    } else if (e.key.length === 1) {
      const i = options.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (i >= 0) setActive(i);
    }
  };

  const shown = current?.label ?? placeholder;

  return (
    <>
      <button
        ref={ref}
        id={id}
        type="button"
        disabled={disabled}
        className={cx("input select-trigger", compact && "select-compact", className)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel ? `${ariaLabel}: ${shown}` : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {current?.color && <span className="dot" style={{ ["--tag" as string]: current.color }} />}
        {current?.icon ? <current.icon size={16} className="flex-none opacity-70" /> : LeadIcon && <LeadIcon size={16} className="flex-none opacity-70" />}
        <span className={cx("flex-1 truncate", !current && "text-soft")} title={shown}>
          {shown}
        </span>
        {current?.count !== undefined && <span className="num text-soft text-xs font-medium">{current.count}</span>}
        <ChevronDown size={16} className={cx("flex-none opacity-60 transition-transform duration-300", open && "rotate-180")} />
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width="anchor" minWidth={236}>
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-activedescendant={`${listId}-${active}`}
          onKeyDown={onKey}
          className="max-h-[inherit] overflow-y-auto p-1.5 outline-none"
          style={{ maxHeight: 300, scrollbarWidth: "thin" }}
        >
          {options.map((o, i) => (
            <div
              key={o.value}
              id={`${listId}-${i}`}
              data-index={i}
              role="option"
              aria-selected={o.value === value}
              aria-disabled={o.disabled || undefined}
              data-active={i === active}
              className={cx("menu-item", !o.disabled && "cursor-pointer")}
              onMouseEnter={() => !o.disabled && setActive(i)}
              onClick={() => !o.disabled && choose(o.value)}
            >
              {o.color && <span className="dot" style={{ ["--tag" as string]: o.color }} />}
              {o.icon && <o.icon size={16} className="flex-none opacity-75" />}
              <span className="min-w-0 flex-1 leading-snug">
                {o.label}
                {o.hint && <span className="text-soft block text-xs font-normal">{o.hint}</span>}
              </span>
              {o.count !== undefined && <span className="num text-soft flex-none text-xs font-medium">{o.count}</span>}
              <span className="grid w-[15px] flex-none place-items-center" aria-hidden={o.value !== value}>
                {o.value === value && <Check size={15} className="text-primary" />}
              </span>
            </div>
          ))}
        </div>
      </Popover>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Drawer: a side panel (bottom sheet on phones) for tools you use     */
/* without leaving the page you're on.                                 */
/* ------------------------------------------------------------------ */

export function Drawer({
  open,
  onClose,
  title,
  description,
  icon: Icon,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { mounted, closing } = usePresence(open, 240);
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const last = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    const t = window.setTimeout(() => (ref.current?.querySelector<HTMLElement>("[data-autofocus], textarea, input") ?? ref.current)?.focus({ preventScroll: true }), 60);
    const onKey = (e: KeyboardEvent) => {
      // A form opened from inside the drawer handles Escape first
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector(".modal")) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      if (!document.querySelector(".modal")) document.body.style.overflow = "";
      last?.focus?.({ preventScroll: true });
    };
  }, [open, onClose]);

  if (!mounted) return null;
  return createPortal(
    <>
      <div className={cx("scrim !z-[55]", closing && "closing")} onClick={onClose} />
      <aside ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className={cx("drawer glass-strong", closing && "closing")}>
        <div className="flex items-start gap-3 px-5 pt-5 pb-3">
          {Icon && (
            <span className="grid size-10 flex-none place-items-center rounded-[var(--r-sm)] bg-[var(--tint)] text-primary">
              <Icon size={19} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="h-section">
              {title}
            </h2>
            {description && <p className="text-soft mt-0.5 text-sm">{description}</p>}
          </div>
          <button className="btn btn-ghost btn-icon btn-sm -mr-1" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
        {footer && <div className="flex items-center gap-2 border-t border-[var(--line)] px-5 py-3">{footer}</div>}
      </aside>
    </>,
    document.body,
  );
}
