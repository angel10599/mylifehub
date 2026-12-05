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
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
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

/** "13:05" → { hour: "1", minute: "05", pm: true }; null for an empty or unreadable value. */
export function splitTime(v?: string): { hour: string; minute: string; pm: boolean } | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(v ?? "");
  if (!m) return null;
  const h = Number(m[1]);
  if (h > 23 || Number(m[2]) > 59) return null;
  return { hour: String(h % 12 === 0 ? 12 : h % 12), minute: m[2], pm: h >= 12 };
}

/** 12-hour parts → stored "HH:MM" (24-hour), or "" while the hour is missing or not 1–12. */
export function joinTime(hour: string, minute: string, pm: boolean): string {
  const h = Number(hour);
  if (!hour || !Number.isInteger(h) || h < 1 || h > 12) return "";
  const m = minute === "" ? 0 : Number(minute);
  if (!Number.isInteger(m) || m < 0 || m > 59) return "";
  return `${String((h % 12) + (pm ? 12 : 0)).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * A clock time in 12-hour form: hour : minutes and AM / PM, the same on every device (a native
 * time input follows the device's locale and may show 24-hour time). The value stays the stored
 * 24-hour "HH:MM" ("" for no time), so scheduling is unchanged.
 */
export function TimeInput({
  value,
  onChange,
  id,
  label,
  invalid,
  clearable = true,
  compact,
  className,
}: {
  value: string | undefined;
  onChange: (v: string) => void;
  id?: string;
  /** Names the field for screen readers ("Time", "Starts"…). */
  label: string;
  invalid?: boolean;
  /** Shows a clear button while a time is set (for optional times). */
  clearable?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const initial = splitTime(value);
  const [hour, setHour] = useState(initial?.hour ?? "");
  const [minute, setMinute] = useState(initial?.minute ?? "");
  const [pm, setPm] = useState(initial?.pm ?? new Date().getHours() >= 12);
  const hourRef = useRef<HTMLInputElement>(null);
  const minuteRef = useRef<HTMLInputElement>(null);
  const sent = useRef(value ?? "");

  // A time set from outside (a default, a reset) replaces what is shown.
  useEffect(() => {
    if ((value ?? "") === sent.current) return;
    sent.current = value ?? "";
    const p = splitTime(value);
    setHour(p?.hour ?? "");
    setMinute(p?.minute ?? "");
    if (p) setPm(p.pm);
  }, [value]);

  const commit = (h: string, m: string, isPm: boolean) => {
    const next = joinTime(h, m, isPm);
    if (next === sent.current) return;
    sent.current = next;
    onChange(next);
  };

  const onHour = (raw: string) => {
    let d = raw.replace(/\D/g, "").slice(0, 2);
    if (d.length === 2 && (Number(d) > 12 || Number(d) === 0)) d = d.slice(1);
    setHour(d);
    commit(d, minute, pm);
    // "1" may still become 10–12; any other digit is a whole hour.
    if (d.length === 2 || (d.length === 1 && Number(d) > 1)) {
      minuteRef.current?.focus();
      minuteRef.current?.select();
    }
  };
  const onMinute = (raw: string) => {
    let d = raw.replace(/\D/g, "").slice(0, 2);
    if (d.length === 1 && Number(d) > 5) d = `0${d}`;
    if (d.length === 2 && Number(d) > 59) d = d.slice(1);
    setMinute(d);
    commit(hour, d, pm);
  };
  /** Arrow keys step the hour (1–12) or the minutes (00–59), wrapping around. */
  const step = (part: "h" | "m", dir: 1 | -1) => {
    if (part === "h") {
      const h = Number(hour) || (dir === 1 ? 0 : 1);
      const next = String(((h - 1 + dir + 12) % 12) + 1);
      setHour(next);
      commit(next, minute, pm);
    } else {
      const m = minute === "" ? 0 : Number(minute);
      const next = String((m + dir + 60) % 60).padStart(2, "0");
      setMinute(next);
      commit(hour, next, pm);
    }
  };
  const clear = () => {
    setHour("");
    setMinute("");
    commit("", "", pm);
    hourRef.current?.focus();
  };

  const partProps = {
    type: "text",
    inputMode: "numeric" as const,
    autoComplete: "off",
    maxLength: 2,
    placeholder: "--",
    className: "time12-part",
  };
  return (
    <div className={cx("time12", compact && "time12-compact", className)} role="group" aria-label={label}>
      <div className="input time12-box" onClick={(e) => e.target === e.currentTarget && hourRef.current?.focus()}>
        <input
          {...partProps}
          ref={hourRef}
          id={id}
          value={hour}
          aria-label={`${label}, hour`}
          aria-invalid={invalid || undefined}
          onChange={(e) => onHour(e.target.value)}
          onBlur={(e) => {
            if (!hour) return;
            setHour(String(Number(hour)));
            // Leaving with only an hour typed means on the hour: show the :00 that was saved.
            if (minute === "" && e.relatedTarget !== minuteRef.current) setMinute("00");
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              step("h", e.key === "ArrowUp" ? 1 : -1);
            }
          }}
        />
        <span aria-hidden className="text-soft">
          :
        </span>
        <input
          {...partProps}
          ref={minuteRef}
          value={minute}
          aria-label={`${label}, minutes`}
          onChange={(e) => onMinute(e.target.value)}
          onBlur={() => minute.length === 1 && setMinute(minute.padStart(2, "0"))}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              step("m", e.key === "ArrowUp" ? 1 : -1);
            } else if (e.key === "Backspace" && minute === "") {
              e.preventDefault();
              hourRef.current?.focus();
            }
          }}
        />
      </div>
      <Segmented
        value={pm ? "PM" : "AM"}
        onChange={(v) => {
          setPm(v === "PM");
          commit(hour, minute, v === "PM");
        }}
        ariaLabel={`${label}, AM or PM`}
        options={[
          { value: "AM", label: "AM" },
          { value: "PM", label: "PM" },
        ]}
      />
      {clearable && (hour || minute) && (
        <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Clear ${label.toLowerCase()}`} onClick={clear}>
          <X size={16} />
        </button>
      )}
    </div>
  );
}
