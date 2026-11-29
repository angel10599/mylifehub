import type { LucideIcon } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { cx } from "../../lib/format";

export interface TabDef<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  count?: number;
}

/**
 * Keeps the selected page tab in the URL (?tab=…) so tabs can be linked to,
 * survive a reload, and work with the back button.
 */
export function useTabParam<T extends string>(tabs: readonly T[], fallback: T, key = "tab"): [T, (v: T) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get(key) as T | null;
  const value = raw && tabs.includes(raw) ? raw : fallback;
  const set = useCallback(
    (v: T) =>
      setParams(
        () => {
          // Switching tabs starts clean: drop item-specific params like ?focus= or ?date=
          const n = new URLSearchParams();
          n.set(key, v);
          return n;
        },
        { replace: false },
      ),
    [setParams, key],
  );
  return [value, set];
}

/** Page-level tabs: larger than in-panel segmented controls, with icons and counts. */
export function PageTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
  equalGrid,
}: {
  tabs: TabDef<T>[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
  equalGrid?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (el) setInd({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, [value, tabs.length, equalGrid]);

  // Keep the active tab in view when the bar scrolls on small screens
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [value]);

  const onKey = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.value === value);
    let n = -1;
    if (e.key === "ArrowRight") n = (i + 1) % tabs.length;
    if (e.key === "ArrowLeft") n = (i - 1 + tabs.length) % tabs.length;
    if (e.key === "Home") n = 0;
    if (e.key === "End") n = tabs.length - 1;
    if (n >= 0) {
      e.preventDefault();
      onChange(tabs[n].value);
      window.setTimeout(() => ref.current?.querySelector<HTMLElement>(`#tab-${tabs[n].value}`)?.focus(), 0);
    }
  };

  return (
    <div
      ref={ref}
      role="tablist"
      aria-label={label}
      className={cx("ptabs", equalGrid && "ptabs-equal", className)}
      style={equalGrid ? ({ ["--ptabs-cols" as string]: tabs.length } as CSSProperties) : undefined}
      onKeyDown={onKey}
    >
      {ind && <span className="ptabs-ind" style={{ left: ind.left, width: ind.width }} aria-hidden />}
      {tabs.map((t) => {
        const on = t.value === value;
        return (
          <button
            key={t.value}
            id={`tab-${t.value}`}
            role="tab"
            type="button"
            aria-selected={on}
            aria-controls="tabpanel"
            tabIndex={on ? 0 : -1}
            className="ptab"
            onClick={() => onChange(t.value)}
          >
            {t.icon && <t.icon size={17} strokeWidth={1.9} />}
            <span>{t.label}</span>
            {t.count !== undefined && t.count > 0 && <span className="ptab-count num">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The content area for the selected tab; re-keys so each switch animates in. */
export function TabPanel({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div key={id} id="tabpanel" role="tabpanel" aria-labelledby={`tab-${id}`} className="swap-enter" tabIndex={-1}>
      {children}
    </div>
  );
}
