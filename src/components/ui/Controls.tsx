import { Plus, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx, currencySymbol } from "../../lib/format";

export function Field({
  label,
  hint,
  error,
  children,
  className,
  htmlFor,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <div className={className}>
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? <p className="field-error">{error}</p> : hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );
}

/** Segmented control with a sliding thumb and optional leading quick action inside the same bar. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  leadingAction,
  className,
  ariaLabel,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; title?: string }[];
  leadingAction?: { label: ReactNode; title?: string; onClick: () => void };
  className?: string;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (el) setThumb({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, [value, options.length, Boolean(leadingAction)]);
  return (
    <div ref={ref} className={cx("seg", className)} role="group" aria-label={ariaLabel}>
      {thumb && <span className="seg-thumb" style={{ left: thumb.left, width: thumb.width }} />}
      {leadingAction && (
        <>
          <button type="button" title={leadingAction.title} onClick={leadingAction.onClick}>
            {leadingAction.label}
          </button>
          <span className="my-1.5 w-px flex-none bg-[var(--line)]" aria-hidden />
        </>
      )}
      {options.map((o) => (
        <button key={o.value} type="button" title={o.title} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const BURST_COLORS = ["var(--c-primary)", "var(--c-secondary)", "#f5c76b", "#7fcfb0", "var(--c-glow)", "#9fb8f2"];

/** A checkbox that draws its check and releases a tiny burst when ticked. */
export function Checkbox({
  checked,
  onChange,
  label,
  color,
  size = 24,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  color?: string;
  size?: number;
}) {
  const [popping, setPopping] = useState(false);
  useEffect(() => {
    if (!popping) return;
    const t = window.setTimeout(() => setPopping(false), 650);
    return () => window.clearTimeout(t);
  }, [popping]);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      className={cx("check", popping && "popping")}
      style={{ width: size, height: size, ...(color ? { ["--tag" as string]: color } : {}) }}
      onClick={(e) => {
        e.stopPropagation();
        if (!checked) setPopping(true);
        onChange();
      }}
    >
      <svg viewBox="0 0 24 24">
        <path d="M5 12.5l4.2 4.2L19 7" />
      </svg>
      <span className="burst" aria-hidden>
        {BURST_COLORS.map((c, i) => (
          <i key={i} style={{ ["--a" as string]: `${i * 60}deg`, ["--c" as string]: c }} />
        ))}
      </span>
    </button>
  );
}

export function Switch({ checked, onChange, label, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; id?: string }) {
  return <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} />;
}

export function SwitchRow({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <label htmlFor={id} className="cursor-pointer">
        <span className="block text-[0.92rem] font-medium">{label}</span>
        {hint && <span className="text-soft block text-[0.8rem]">{hint}</span>}
      </label>
      <Switch id={id} checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export function Range({
  value,
  onChange,
  min,
  max,
  step = 1,
  label,
  format,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  label: string;
  format?: (v: number) => string;
}) {
  const id = useId();
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-sm">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        <span className="text-soft tabular-nums">{format ? format(value) : value}</span>
      </div>
      <input
        id={id}
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ ["--fill" as string]: `${fill}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

/** Money input that keeps a raw string while typing, so "12." isn't swallowed. */
export function MoneyInput({
  value,
  onChange,
  id,
  invalid,
  placeholder = "0",
  allowNegative,
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  invalid?: boolean;
  placeholder?: string;
  allowNegative?: boolean;
}) {
  return (
    <div className="relative">
      <span className="text-soft pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm">{currencySymbol()}</span>
      <input
        id={id}
        className="input num !pl-8 text-[1.02rem]"
        inputMode="decimal"
        value={value}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        onChange={(e) => {
          const v = e.target.value.replace(/[^\d.\-]/g, "");
          const ok = allowNegative ? /^-?\d*\.?\d{0,2}$/ : /^\d*\.?\d{0,2}$/;
          if (v === "" || ok.test(v)) onChange(v);
        }}
      />
    </div>
  );
}

export function parseMoney(v: string): number | null {
  if (v.trim() === "" || v === "-" || v === ".") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export function TagInput({ value, onChange, id }: { value: string[]; onChange: (v: string[]) => void; id?: string }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const t = draft.trim().toLowerCase().replace(/^#/, "");
    if (t && !value.includes(t)) onChange([...value, t]);
    setDraft("");
  };
  return (
    <div className="input flex flex-wrap items-center gap-1.5 !py-1.5">
      {value.map((t) => (
        <span key={t} className="tag">
          #{t}
          <button type="button" aria-label={`Remove tag ${t}`} onClick={() => onChange(value.filter((x) => x !== t))} className="opacity-60 hover:opacity-100">
            <X size={12} />
          </button>
        </span>
      ))}
      <input
        id={id}
        className="min-w-[90px] flex-1 bg-transparent py-1 outline-none"
        placeholder={value.length ? "Add tag" : "Type a tag and press Enter"}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add();
          } else if (e.key === "Backspace" && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={add}
      />
    </div>
  );
}

const OFFSET_CHOICES = [
  { v: 0, label: "On the day" },
  { v: 1, label: "1 day before" },
  { v: 2, label: "2 days before" },
  { v: 5, label: "5 days before" },
  { v: 7, label: "1 week before" },
];

/** Choose when heads-ups appear: preset offsets plus optional custom dates. */
export function OffsetPicker({
  offsets,
  onChange,
  customDates,
  onCustomChange,
}: {
  offsets: number[];
  onChange: (v: number[]) => void;
  customDates?: string[];
  onCustomChange?: (v: string[]) => void;
}) {
  const [custom, setCustom] = useState("");
  const toggle = (v: number) => onChange(offsets.includes(v) ? offsets.filter((x) => x !== v) : [...offsets, v].sort((a, b) => b - a));
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {OFFSET_CHOICES.map((o) => (
          <button key={o.v} type="button" className="chip" aria-pressed={offsets.includes(o.v)} onClick={() => toggle(o.v)}>
            {o.label}
          </button>
        ))}
      </div>
      {onCustomChange && (
        <div className="mt-2.5">
          <div className="flex gap-2">
            <input type="date" className="input !min-h-[36px] max-w-[190px] !py-1 text-sm" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Custom reminder date" />
            <button
              type="button"
              className="btn btn-tint btn-sm"
              disabled={!custom || customDates?.includes(custom)}
              onClick={() => {
                onCustomChange([...(customDates ?? []), custom].sort());
                setCustom("");
              }}
            >
              <Plus size={14} /> Add date
            </button>
          </div>
          {!!customDates?.length && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {customDates.map((d) => (
                <span key={d} className="tag">
                  {new Date(d + "T00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                  <button type="button" aria-label="Remove date" onClick={() => onCustomChange(customDates.filter((x) => x !== d))} className="opacity-60 hover:opacity-100">
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Palette of small swatches for picking a color. */
export function SwatchPicker({ value, onChange, colors, label }: { value: string; onChange: (v: string) => void; colors: string[]; label: string }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c}
          onClick={() => onChange(c)}
          className="size-8 rounded-[10px] transition-transform duration-200 hover:scale-110"
          style={{ background: c, boxShadow: value === c ? `0 0 0 2px var(--c-glass), 0 0 0 4px ${c}` : "inset 0 0 0 1px rgb(0 0 0 / .06)" }}
        />
      ))}
    </div>
  );
}
