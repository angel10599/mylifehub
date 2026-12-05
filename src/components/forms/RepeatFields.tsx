import { CalendarClock } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { repeatOptions } from "../../data/options";
import { MAX_REPEAT_EVERY, WEEKDAY_SHORT, describeRepeat, firstOccurrenceFrom, normalizeRepeatRule } from "../../data/taskLifecycle";
import type { Recurrence, RepeatRule } from "../../data/types";
import { formatDate, fromISO, toISO, todayISO, type ISODate } from "../../lib/date";
import { Field, Segmented } from "../ui/Controls";
import { Select } from "../ui/Overlay";

const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Monday first, as most weeks are read. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

const fmtDay = (d: ISODate) => formatDate(d, { weekday: "short", month: "short", day: "numeric" });

/** The rule a task starts with when Custom repeat is picked: weekly, on its due date's weekday. */
export function defaultRepeatRule(dueDate?: ISODate): RepeatRule {
  return { every: 1, unit: "week", days: [fromISO(dueDate || todayISO()).getDay()] };
}

/** Problems with a repeat that stop the task from being saved (field → message). */
export function repeatErrors(rec: Recurrence, rule: RepeatRule | undefined, dueDate?: ISODate): { repeat?: string } {
  if (rec !== "custom") return {};
  const r = normalizeRepeatRule(rule);
  if (r.unit === "week" && !r.days?.length) return { repeat: "Pick at least one day of the week." };
  if (r.until && dueDate && r.until < firstOccurrenceFrom(dueDate, rec, r)) return { repeat: "The end date must be on or after the first date." };
  return {};
}

/**
 * The task's Repeats field: Doesn't repeat, Every day, Every week, Weekdays or Custom repeat. A
 * task that already repeats monthly or yearly keeps that option, so editing it doesn't change it.
 * Custom repeat: every N days or weeks, on chosen weekdays, with an optional end date.
 */
export function TaskRepeatField({
  value,
  rule,
  dueDate,
  keep,
  error,
  onChange,
}: {
  value: Recurrence;
  rule: RepeatRule | undefined;
  dueDate?: ISODate;
  /** A repeat the task already has that is no longer offered (monthly / yearly). */
  keep?: Recurrence;
  error?: string;
  onChange: (rec: Recurrence, rule: RepeatRule | undefined) => void;
}) {
  const everyId = useId();
  const endId = useId();
  const choices: Recurrence[] = ["none", "daily", "weekly", "weekdays", "custom"];
  if (keep === "monthly" || keep === "yearly") choices.push(keep);
  const r = normalizeRepeatRule(rule ?? defaultRepeatRule(dueDate));
  const setRule = (next: Partial<RepeatRule>) => onChange("custom", { ...r, ...next });

  const first = dueDate && value !== "none" ? firstOccurrenceFrom(dueDate, value, r) : undefined;
  const summary =
    value === "none" ? "" : [describeRepeat({ recurring: value, repeatRule: r }, (d) => formatDate(d, { month: "short", day: "numeric", year: "numeric" })), first && first !== dueDate ? `starts ${fmtDay(first)}` : ""].filter(Boolean).join(" · ");

  return (
    <div className="grid gap-3">
      <Field label="Repeats" error={error}>
        <Select<Recurrence>
          value={value}
          onChange={(v) => onChange(v, v === "custom" ? r : rule)}
          ariaLabel="Repeats"
          options={repeatOptions(choices)}
        />
      </Field>

      {value === "custom" && (
        <div className="repeat-custom glass-soft !rounded-[var(--r-md)]">
          <div className="grid gap-2">
            <label className="field-label !mb-0" htmlFor={everyId}>
              Repeat every
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <EveryInput id={everyId} value={r.every} onChange={(every) => setRule({ every })} />
              <Segmented<"day" | "week">
                value={r.unit}
                onChange={(unit) => setRule(unit === "week" ? { unit, days: r.days?.length ? r.days : defaultRepeatRule(dueDate).days } : { unit, days: undefined })}
                ariaLabel="Repeat unit"
                options={[
                  { value: "day", label: r.every === 1 ? "Day" : "Days" },
                  { value: "week", label: r.every === 1 ? "Week" : "Weeks" },
                ]}
              />
            </div>
          </div>

          {r.unit === "week" && (
            <div className="grid gap-2">
              <span className="field-label !mb-0">On these days</span>
              <div className="repeat-days" role="group" aria-label="Days of the week">
                {WEEK_ORDER.map((d) => {
                  const on = !!r.days?.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      className="chip repeat-day"
                      aria-pressed={on}
                      aria-label={WEEKDAY_LONG[d]}
                      title={WEEKDAY_LONG[d]}
                      onClick={() => setRule({ days: on ? (r.days ?? []).filter((x) => x !== d) : [...(r.days ?? []), d] })}
                    >
                      {WEEKDAY_SHORT[d].slice(0, 2)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid gap-2">
            <span className="field-label !mb-0">Ends</span>
            <div className="flex flex-wrap items-center gap-2">
              <Segmented<"never" | "date">
                value={r.until ? "date" : "never"}
                onChange={(v) => setRule({ until: v === "date" ? (r.until ?? defaultEnd(first ?? dueDate)) : undefined })}
                ariaLabel="When the repeat ends"
                options={[
                  { value: "never", label: "Never" },
                  { value: "date", label: "On a date" },
                ]}
              />
              {r.until && (
                <input
                  id={endId}
                  type="date"
                  className="input !w-auto flex-1 basis-40"
                  aria-label="Last date"
                  min={first ?? dueDate}
                  value={r.until}
                  onChange={(e) => e.target.value && setRule({ until: e.target.value })}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {summary && (
        <p className="text-soft -mt-1 flex items-center gap-1.5 text-[0.8rem]">
          <CalendarClock size={14} className="flex-none" aria-hidden />
          <span>{summary}</span>
        </p>
      )}
    </div>
  );
}

/** A month after the first date: a sensible starting point for an end date. */
function defaultEnd(from?: ISODate): ISODate {
  const d = fromISO(from || todayISO());
  d.setMonth(d.getMonth() + 1);
  return toISO(d);
}

/** The "every N" number: can be emptied while typing; a blank or invalid entry returns to the last good number. */
function EveryInput({ id, value, onChange }: { id: string; value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText((t) => (Number(t) === value ? t : String(value))), [value]);
  return (
    <input
      id={id}
      type="number"
      inputMode="numeric"
      min={1}
      max={MAX_REPEAT_EVERY}
      className="input !w-20 text-center"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Math.round(Number(e.target.value));
        if (e.target.value !== "" && n >= 1 && n <= MAX_REPEAT_EVERY) onChange(n);
      }}
      onBlur={() => setText(String(value))}
    />
  );
}
