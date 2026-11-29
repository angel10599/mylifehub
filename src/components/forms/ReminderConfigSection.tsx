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
import { cx } from "../../lib/format";
import { Field, Range, Segmented, SwitchRow } from "../ui/Controls";
import { Select } from "../ui/Overlay";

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
  const [customUnit, setCustomUnit] = useState<"m" | "h" | "d">("m");

  const set = <K extends keyof ReminderConfig>(k: K, v: ReminderConfig[K]) => onChange({ ...value, [k]: v });

  const toggleMinute = (mins: number) => {
    const exists = value.minutesBefore.includes(mins);
    const next = exists ? value.minutesBefore.filter((x) => x !== mins) : [...value.minutesBefore, mins].sort((a, b) => b - a);
    set("minutesBefore", next);
  };

  const addCustomOffset = () => {
    const n = Math.max(1, Math.round(Number(customNum) || 0));
    if (!n) return;
    const mult = customUnit === "d" ? 1440 : customUnit === "h" ? 60 : 1;
    const mins = n * mult;
    if (!value.minutesBefore.includes(mins)) {
      set("minutesBefore", [...value.minutesBefore, mins].sort((a, b) => b - a));
    }
  };

  const summary = !value.enabled
    ? "Off"
    : [
        value.alarmEnabled && hasClockTime ? `${value.alarmLeadMinutes}m alarm` : null,
        value.minutesBefore.length ? `${value.minutesBefore.length} reminder${value.minutesBefore.length === 1 ? "" : "s"}` : null,
        REMINDER_PRESETS[value.preset].label,
      ]
        .filter(Boolean)
        .join(" · ");

  return (
    <div className="glass-soft !rounded-[var(--r-md)] p-3.5 sm:p-4">
      <div className="flex items-center justify-between gap-2">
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
        <div className="mt-3 grid gap-3.5 border-t border-[var(--line)] pt-3.5">
          {/* Preset selector */}
          <Field label="Alert style" hint={REMINDER_PRESETS[value.preset].hint}>
            <Segmented<AlarmPreset>
              value={value.preset}
              onChange={(p) => onChange(applyPreset(value, p))}
              className="w-full [&>button]:flex-1"
              ariaLabel="Reminder preset"
              options={[
                { value: "gentle", label: "Gentle" },
                { value: "standard", label: "Standard" },
                { value: "persistent", label: "Persistent" },
              ]}
            />
          </Field>

          {/* Active alarm before start time */}
          <div className="rounded-[var(--r-sm)] bg-[color-mix(in_srgb,var(--c-glass)_55%,transparent)] px-3 py-2">
            <SwitchRow
              checked={value.alarmEnabled}
              onChange={(v) => set("alarmEnabled", v)}
              label={`Trigger active alarm ${value.alarmLeadMinutes} min before`}
              hint={
                hasClockTime
                  ? "Opens the persistent alarm card with countdown & snooze."
                  : `Add a ${kind === "task" ? "time" : "start time"} above to fire a clock alarm.`
              }
            />
            {value.alarmEnabled && hasClockTime && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pb-1">
                <span className="text-soft mr-1 text-xs">Alarm timing:</span>
                {[2, 5, 10, 15].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="chip !min-h-[28px] !px-2.5 text-xs"
                    aria-pressed={value.alarmLeadMinutes === m}
                    onClick={() => set("alarmLeadMinutes", m)}
                  >
                    {m}m before
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Multiple advance reminder schedules */}
          <Field label="Advance reminder schedule" hint="Pick multiple times to be reminded ahead of schedule.">
            <div className="flex flex-wrap gap-1.5">
              {ADVANCE_CHOICES.map((c) => (
                <button
                  key={c.minutes}
                  type="button"
                  className="chip !min-h-[30px] text-xs"
                  aria-pressed={value.minutesBefore.includes(c.minutes)}
                  onClick={() => toggleMinute(c.minutes)}
                >
                  {c.label}
                </button>
              ))}
              {value.minutesBefore
                .filter((m) => !ADVANCE_CHOICES.some((c) => c.minutes === m))
                .map((m) => (
                  <span key={m} className="tag">
                    {formatOffsetMinutes(m)}
                    <button
                      type="button"
                      aria-label={`Remove ${formatOffsetMinutes(m)}`}
                      onClick={() => toggleMinute(m)}
                      className="opacity-65 hover:opacity-100"
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                type="number"
                min={1}
                max={999}
                value={customNum}
                onChange={(e) => setCustomNum(e.target.value)}
                className="input !min-h-[38px] w-20 !py-1 text-sm"
                aria-label="Custom reminder amount"
              />
              <Select
                value={customUnit}
                onChange={setCustomUnit}
                compact
                className="w-28"
                ariaLabel="Custom reminder unit"
                options={[
                  { value: "m", label: "Minutes" },
                  { value: "h", label: "Hours" },
                  { value: "d", label: "Days" },
                ]}
              />
              <button type="button" className="btn btn-tint btn-sm" onClick={addCustomOffset}>
                <Plus size={14} /> Add reminder
              </button>
            </div>
          </Field>

          {/* Sound, volume & snooze */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <SwitchRow
                checked={value.soundEnabled}
                onChange={(v) => set("soundEnabled", v)}
                label="Alarm sound"
              />
              {value.soundEnabled && (
                <div className="mt-1.5 flex items-center gap-2">
                  <Select<AlarmTone>
                    value={value.sound}
                    onChange={(v) => set("sound", v)}
                    compact
                    className="flex-1"
                    ariaLabel="Alarm tone"
                    options={ALARM_TONES.map((t) => ({ value: t.id, label: t.label }))}
                  />
                  <button
                    type="button"
                    className="btn btn-tint btn-sm"
                    onClick={() => void playToneOnce(value.sound, value.volume)}
                    aria-label="Preview alarm sound"
                  >
                    <Volume2 size={14} /> Test
                  </button>
                </div>
              )}
              {!value.soundEnabled && (
                <p className="text-soft flex items-center gap-1.5 text-xs">
                  <VolumeX size={13} /> Silent visual alert
                </p>
              )}
            </div>

            <div className="grid gap-2">
              <Range
                label="Volume"
                min={0.1}
                max={1}
                step={0.05}
                value={value.volume}
                onChange={(v) => set("volume", v)}
                format={(v) => `${Math.round(v * 100)}%`}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-soft text-xs">Snooze:</span>
                {[5, 10, 15].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={cx("chip !min-h-[26px] !px-2 text-xs")}
                    aria-pressed={value.snoozeMinutes === m}
                    onClick={() => set("snoozeMinutes", m)}
                  >
                    {m}m
                  </button>
                ))}
              </div>
            </div>
          </div>

          <SwitchRow
            checked={value.repeatAlarm}
            onChange={(v) => set("repeatAlarm", v)}
            label="Repeat alarm sound until acknowledged"
            hint="Gently replays the chime every few seconds while the alarm is open."
          />
        </div>
      )}
    </div>
  );
}
