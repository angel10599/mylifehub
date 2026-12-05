import { BellRing, Plus, Volume2, VolumeX, X } from "lucide-react";
import { useState } from "react";
import {
  ADVANCE_CHOICES,
  REMINDER_PRESETS,
  applyPreset,
  formatOffsetMinutes,
  type SchedulableKind,
} from "../../data/alarms";
import type { AlarmPreset, AlarmTone, ReminderConfig } from "../../data/types";
import { ALARM_TONES, playToneOnce } from "../../lib/alarmAudio";
import { Field, Range, Segmented, SwitchRow } from "../ui/Controls";
import { Select } from "../ui/Overlay";

/** The quick advance-reminder buttons; anything else is added with the custom row. */
const QUICK_ADVANCE = ADVANCE_CHOICES.filter((c) => c.minutes === 2 || c.minutes === 10 || c.minutes === 1440);
const SNOOZE_CHOICES = [5, 10, 15];
const MAX_CUSTOM = 999;
const UNIT_MINUTES = { m: 1, h: 60, d: 1440 } as const;

export function ReminderConfigSection({
  kind,
  value,
  onChange,
  hasClockTime,
  isRecurring,
}: {
  kind: SchedulableKind;
  value: ReminderConfig;
  onChange: (next: ReminderConfig) => void;
  hasClockTime: boolean;
  isRecurring?: boolean;
}) {
  const [customNum, setCustomNum] = useState("30");
  const [customUnit, setCustomUnit] = useState<keyof typeof UNIT_MINUTES>("m");
  /** A short note under the custom row (already added, or not a valid number). */
  const [customNote, setCustomNote] = useState("");

  const set = <K extends keyof ReminderConfig>(k: K, v: ReminderConfig[K]) => onChange({ ...value, [k]: v });
  /** Reminders are kept once each, largest lead first. */
  const setOffsets = (list: number[]) => set("minutesBefore", [...new Set(list)].sort((a, b) => b - a));

  const toggleMinute = (mins: number) => {
    setCustomNote("");
    setOffsets(value.minutesBefore.includes(mins) ? value.minutesBefore.filter((x) => x !== mins) : [...value.minutesBefore, mins]);
  };

  const addCustomOffset = () => {
    const n = Number(customNum);
    if (!Number.isInteger(n) || n < 1 || n > MAX_CUSTOM) {
      setCustomNote(`Enter a whole number from 1 to ${MAX_CUSTOM}.`);
      return;
    }
    const mins = n * UNIT_MINUTES[customUnit];
    if (value.minutesBefore.includes(mins)) {
      setCustomNote(`"${formatOffsetMinutes(mins)}" is already added.`);
      return;
    }
    setCustomNote("");
    setOffsets([...value.minutesBefore, mins]);
  };

  const summary = !value.enabled
    ? "Off"
    : [hasClockTime ? "Main alarm at time" : null, value.minutesBefore.length ? `${value.minutesBefore.length} advance` : null, REMINDER_PRESETS[value.preset].label]
        .filter(Boolean)
        .join(" · ");

  return (
    <div className="glass-soft !rounded-[var(--r-md)] p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <BellRing size={16} className="text-primary" />
          Alarms & advance reminders
        </span>
        <span className="text-soft text-xs">{summary}</span>
      </div>

      <SwitchRow
        checked={value.enabled}
        onChange={(v) => set("enabled", v)}
        label="Enable reminders for this item"
        hint={isRecurring ? "Each recurring occurrence keeps its own independent alarm." : undefined}
      />

      {value.enabled && (
        <div className="mt-3 grid gap-5 border-t border-[var(--line)] pt-4">
          {/* Preset selector */}
          <Field label="Alert style" hint={REMINDER_PRESETS[value.preset].hint}>
            <Segmented<AlarmPreset>
              value={value.preset}
              onChange={(p) => onChange(applyPreset(value, p))}
              className="w-full [&>button]:min-w-0 [&>button]:flex-1 [&>button]:!px-2"
              ariaLabel="Reminder preset"
              options={[
                { value: "gentle", label: "Gentle" },
                { value: "standard", label: "Standard" },
                { value: "persistent", label: "Persistent" },
              ]}
            />
          </Field>

          {/* Advance reminders: three quick choices, any other lead time with the custom row */}
          <div className="grid gap-2.5">
            <div>
              <p className="field-label !mb-0.5">Advance reminder schedule</p>
              <p className="field-hint !mt-0">
                {hasClockTime
                  ? "Heads-ups before your scheduled time. The main alarm also rings at the exact time."
                  : `Heads-ups before the day. Add a ${kind === "task" ? "time" : "start time"} above to also ring a clock alarm.`}
              </p>
            </div>
            <div className="advance-quick" role="group" aria-label="Quick reminders">
              {QUICK_ADVANCE.map((c) => (
                <button key={c.minutes} type="button" className="chip advance-chip" aria-pressed={value.minutesBefore.includes(c.minutes)} onClick={() => toggleMinute(c.minutes)}>
                  {c.label}
                </button>
              ))}
            </div>

            <div className="advance-custom">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_CUSTOM}
                value={customNum}
                onChange={(e) => {
                  setCustomNum(e.target.value);
                  setCustomNote("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustomOffset();
                  }
                }}
                className="input advance-custom-num text-center"
                aria-label="Custom reminder amount"
              />
              <Select
                value={customUnit}
                onChange={(u) => {
                  setCustomUnit(u);
                  setCustomNote("");
                }}
                className="advance-custom-unit"
                ariaLabel="Custom reminder unit"
                options={[
                  { value: "m", label: "Minutes before" },
                  { value: "h", label: "Hours before" },
                  { value: "d", label: "Days before" },
                ]}
              />
              <button type="button" className="btn btn-tint advance-custom-add" onClick={addCustomOffset}>
                <Plus size={16} /> Add reminder
              </button>
            </div>
            {customNote && (
              <p className="field-error !mt-0" role="status">
                {customNote}
              </p>
            )}

            {value.minutesBefore.length > 0 && (
              <div className="grid gap-1.5">
                <span className="text-soft text-xs font-medium">Reminders set</span>
                <ul className="flex flex-wrap gap-1.5" aria-label="Reminders set">
                  {value.minutesBefore.map((m) => (
                    <li key={m} className="tag advance-tag">
                      {formatOffsetMinutes(m)}
                      <button type="button" aria-label={`Remove ${formatOffsetMinutes(m)}`} onClick={() => toggleMinute(m)} className="advance-tag-x">
                        <X size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Sound: one control per row, so long sound names never crowd the others */}
          <div className="alarm-sound grid gap-3.5 border-t border-[var(--line)] pt-4">
            <SwitchRow checked={value.soundEnabled} onChange={(v) => set("soundEnabled", v)} label="Alarm sound" hint={value.soundEnabled ? undefined : "Silent visual alert only"} />

            {value.soundEnabled ? (
              <>
                <Field label="Sound">
                  <Select<AlarmTone>
                    value={value.sound}
                    onChange={(v) => set("sound", v)}
                    className="w-full"
                    ariaLabel="Alarm tone"
                    options={ALARM_TONES.map((t) => ({ value: t.id, label: t.label, hint: t.hint }))}
                  />
                </Field>
                <div>
                  <button type="button" className="btn btn-tint" onClick={() => void playToneOnce(value.sound, value.volume)} aria-label="Test alarm sound">
                    <Volume2 size={16} /> Test sound
                  </button>
                </div>
                <Range label="Volume" min={0.1} max={1} step={0.05} value={value.volume} onChange={(v) => set("volume", v)} format={(v) => `${Math.round(v * 100)}%`} />
              </>
            ) : (
              <p className="text-soft -mt-2 flex items-center gap-1.5 text-xs">
                <VolumeX size={13} aria-hidden /> No sound will play; the alarm still appears on screen.
              </p>
            )}

            <div className="grid gap-2">
              <span className="field-label !mb-0">Snooze duration</span>
              <div className="snooze-choices" role="group" aria-label="Snooze duration">
                {SNOOZE_CHOICES.map((m) => (
                  <button key={m} type="button" className="chip justify-center" aria-pressed={value.snoozeMinutes === m} onClick={() => set("snoozeMinutes", m)}>
                    {m} min
                  </button>
                ))}
              </div>
            </div>

            <SwitchRow
              checked={value.repeatAlarm}
              onChange={(v) => set("repeatAlarm", v)}
              label="Repeat alarm sound until acknowledged"
              hint="Repeat the alarm gently until you acknowledge it."
            />
          </div>
        </div>
      )}
    </div>
  );
}
