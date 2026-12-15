import {
  AlarmClock,
  ArrowRight,
  BellRing,
  CalendarClock,
  Check,
  Clock,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  buildTestAlarm,
  evaluateAlarms,
  formatCountdown,
  formatOffsetMinutes,
  type ActiveAlarmItem,
  type MissedAlarmItem,
} from "../../data/alarms";
import { PRIORITY } from "../../data/meta";
import { reminderTaskId } from "../../data/reminderMigration";
import {
  patch,
  payBill,
  recordAlarmEvent,
  rescheduleScheduledItem,
  toggleTask,
  useAppState,
} from "../../data/store";
import { playToneOnce, startAlarmSound, stopAlarmSound, unlockAlarmAudio } from "../../lib/alarmAudio";
import { addDays, formatClock, formatDate, formatTime, todayISO } from "../../lib/date";
import { showSystemNotification } from "../../lib/serviceWorker";
import { useEditor } from "../forms/EditorContext";
import { Flower, Sparkle } from "../illustrations/Shapes";
import { TimeInput } from "../ui/Controls";
import { useToast } from "../ui/Feedback";
import { Tag } from "../ui/Misc";

const SNOOZE_PRESETS = [5, 10, 15];

/** Through the service worker when there is one (required on Android; tapping it opens MyLifeHub). */
function sendBrowserNotification(title: string, body: string, tag: string) {
  void showSystemNotification(title, { body, tag, icon: "/icons/icon-192.png" });
}

export function AlarmManager() {
  const s = useAppState();
  const edit = useEditor();
  const toast = useToast();
  const nav = useNavigate();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [activeModal, setActiveModal] = useState<ActiveAlarmItem | null>(null);
  const [missedModal, setMissedModal] = useState<MissedAlarmItem | null>(null);
  const [soundPlaying, setSoundPlaying] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);

  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [customSnooze, setCustomSnooze] = useState("10");

  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [resDate, setResDate] = useState(todayISO());
  const [resTime, setResTime] = useState("09:00");
  const [onlyThisOcc, setOnlyThisOcc] = useState(true);

  const seenActiveKeyRef = useRef<string | null>(null);

  // Unlock Web Audio on first user interaction anywhere in the app
  useEffect(() => {
    const unlock = () => unlockAlarmAudio();
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // The alarm sound loops on its own timer: stop it when the app shell goes away (sign-out,
  // account switch, failed load), so one account's alarm never keeps ringing for the next.
  useEffect(() => () => stopAlarmSound(), []);

  // Tick every 1s & re-sync immediately when tab wakes/focuses
  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    const id = window.setInterval(tick, 1000);
    const onWake = () => {
      if (document.visibilityState === "visible") tick();
    };
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, []);

  // Listen for test triggers from Settings
  useEffect(() => {
    const onTest = (e: Event) => {
      const detail = (e as CustomEvent<{ mode?: "active" | "missed" }>).detail;
      const cfg = s.settings.alarms;
      if (detail?.mode === "missed") {
        const d = new Date(Date.now() - 12 * 60_000);
        const hh = String(d.getHours()).padStart(2, "0");
        const mm = String(d.getMinutes()).padStart(2, "0");
        setActiveModal(null);
        stopAlarmSound();
        setSoundPlaying(false);
        setMissedModal({
          occKey: `test-missed:${Date.now()}`,
          kind: "task",
          refId: "test",
          title: "Study for exam",
          description: "Review chapter 4 notes and practice problems.",
          priority: "high",
          date: todayISO(),
          time: `${hh}:${mm}`,
          scheduledAt: d.toISOString(),
          scheduledMs: d.getTime(),
          config: buildTestAlarm(cfg.defaultTone, cfg.volume, cfg.defaultPreset).config,
          link: "/tasks",
        });
        setRescheduleOpen(false);
        return;
      }
      const testItem = buildTestAlarm(cfg.defaultTone, cfg.volume, cfg.defaultPreset);
      setMissedModal(null);
      setSnoozeOpen(false);
      setActiveModal(testItem);
      seenActiveKeyRef.current = testItem.occKey;
      if (cfg.soundEnabled && testItem.config.soundEnabled) {
        void startAlarmSound(testItem.config.sound, testItem.config.volume, testItem.config.repeatAlarm).then((res) => {
          setSoundPlaying(res.playing);
          setSoundBlocked(res.blocked);
        });
      } else {
        setSoundPlaying(false);
        setSoundBlocked(false);
      }
    };
    window.addEventListener("daydream:test-alarm", onTest);
    return () => window.removeEventListener("daydream:test-alarm", onTest);
  }, [s.settings.alarms]);

  // Evaluate schedules against wall-clock time
  const evalResult = useMemo(() => evaluateAlarms(s, nowMs), [s, nowMs]);

  // Fire advance alerts (non-blocking toast + history + optional browser notif)
  useEffect(() => {
    if (!evalResult.advanceAlerts.length) return;
    for (const adv of evalResult.advanceAlerts) {
      recordAlarmEvent({
        occKey: adv.occKey,
        triggerKey: adv.triggerKey,
        kind: adv.kind,
        refId: adv.refId,
        title: adv.title,
        scheduledAt: adv.scheduledAt,
        status: "upcoming",
        message: adv.message,
        link: adv.link,
      });
      toast({
        title: `Upcoming: ${adv.title}`,
        body: adv.message,
        tone: "info",
        duration: 6500,
        action: { label: "View", onClick: () => nav(adv.link) },
      });
      if (s.settings.alarms.soundEnabled && adv.config.soundEnabled) {
        void playToneOnce(adv.config.sound, adv.config.volume * 0.7);
      }
      if (s.settings.alarms.browserNotifications) {
        sendBrowserNotification(`Upcoming: ${adv.title}`, adv.message, adv.occKey);
      }
    }
  }, [evalResult.advanceAlerts, nav, s.settings.alarms.browserNotifications, s.settings.alarms.soundEnabled, toast]);

  // Present active alarm modal prominently
  useEffect(() => {
    const next = evalResult.activeAlarms[0];
    if (!next) return;
    const key = `${next.occKey}:${next.triggerKey}`;
    if (seenActiveKeyRef.current === key) return;
    seenActiveKeyRef.current = key;

    setMissedModal(null);
    setSnoozeOpen(false);
    setActiveModal(next);

    recordAlarmEvent({
      occKey: next.occKey,
      triggerKey: next.triggerKey,
      kind: next.kind,
      refId: next.refId,
      title: next.title,
      scheduledAt: next.scheduledAt,
      status: "active",
      message: next.isSnoozed
        ? `Snoozed alarm rang for ${formatTime(next.time)}.`
        : next.isMainAlarm
          ? `Main alarm ringing for ${formatTime(next.time)}.`
          : `Advance alarm (${formatOffsetMinutes(next.leadMinutes)} before ${formatTime(next.time)}).`,
      link: next.link,
    });

    if (s.settings.alarms.browserNotifications) {
      sendBrowserNotification(
        `${next.title} — ${formatTime(next.time)}`,
        next.isSnoozed
          ? "Snoozed reminder is ringing now!"
          : next.isMainAlarm
            ? "Scheduled time is here!"
            : `${formatOffsetMinutes(next.leadMinutes)}.`,
        next.occKey,
      );
    }

    if (s.settings.alarms.soundEnabled && next.config.soundEnabled) {
      void startAlarmSound(next.config.sound, next.config.volume, next.config.repeatAlarm).then((res) => {
        setSoundPlaying(res.playing);
        setSoundBlocked(res.blocked);
      });
    } else {
      setSoundPlaying(false);
      setSoundBlocked(false);
    }
  }, [evalResult.activeAlarms, s.settings.alarms.browserNotifications, s.settings.alarms.soundEnabled]);

  // Present missed alarm modal when no active alarm is open (one popup per occurrence)
  useEffect(() => {
    if (activeModal || missedModal) return;
    const next = evalResult.missedAlarms[0];
    if (!next) return;

    setMissedModal(next);
    setRescheduleOpen(false);
    setResDate(todayISO());
    const plus30 = new Date(Date.now() + 30 * 60_000);
    setResTime(`${String(plus30.getHours()).padStart(2, "0")}:${String(plus30.getMinutes()).padStart(2, "0")}`);

    recordAlarmEvent({
      occKey: next.occKey,
      kind: next.kind,
      refId: next.refId,
      title: next.title,
      scheduledAt: next.scheduledAt,
      status: "missed",
      message: `Missed scheduled time (${formatDate(next.date)} at ${formatTime(next.time)}).`,
      link: next.link,
      markMissedShown: true,
    });
  }, [activeModal, evalResult.missedAlarms, missedModal]);

  const closeActive = useCallback(() => {
    stopAlarmSound();
    setSoundPlaying(false);
    setSoundBlocked(false);
    setActiveModal(null);
  }, []);

  // Immediately stop/close the active alarm if its item was completed, paid, deleted, or moved
  useEffect(() => {
    if (!activeModal || activeModal.refId === "test") return;
    const stillActive = evalResult.activeAlarms.some((a) => a.occKey === activeModal.occKey);
    if (!stillActive) {
      seenActiveKeyRef.current = null;
      closeActive();
    }
  }, [activeModal, closeActive, evalResult.activeAlarms]);

  const stopSoundOnly = () => {
    stopAlarmSound();
    setSoundPlaying(false);
  };

  const resumeSound = async () => {
    if (!activeModal) return;
    unlockAlarmAudio();
    const res = await startAlarmSound(activeModal.config.sound, activeModal.config.volume, activeModal.config.repeatAlarm);
    setSoundPlaying(res.playing);
    setSoundBlocked(res.blocked);
  };

  const openDetails = (kind: ActiveAlarmItem["kind"], refId: string, link: string) => {
    stopSoundOnly();
    setActiveModal(null);
    setMissedModal(null);
    if (refId === "test") {
      nav("/tasks");
      return;
    }
    if (kind === "task") {
      const item = s.tasks.find((x) => x.id === refId);
      if (item) return edit("task", { item });
    } else if (kind === "event") {
      const item = s.events.find((x) => x.id === refId);
      if (item) return edit("event", { item });
    } else if (kind === "bill") {
      const item = s.bills.find((x) => x.id === refId);
      if (item) return edit("bill", { item });
    } else if (kind === "reminder") {
      // Reminders are tasks now: open the task it became
      const item = s.tasks.find((x) => x.id === reminderTaskId(refId));
      if (item) return edit("task", { item });
    }
    nav(link);
  };

  const handleDismissActive = () => {
    if (!activeModal) return;
    if (activeModal.refId !== "test") {
      if (activeModal.isMainAlarm) {
        recordAlarmEvent({
          occKey: activeModal.occKey,
          triggerKey: activeModal.triggerKey,
          kind: activeModal.kind,
          refId: activeModal.refId,
          title: activeModal.title,
          scheduledAt: activeModal.scheduledAt,
          status: "dismissed",
          message: "Main alarm stopped by user.",
          link: activeModal.link,
          markActed: true,
          markMainStopped: true,
        });
      } else {
        // Dismissing an advance alarm leaves the scheduled main alarm active
        recordAlarmEvent({
          occKey: activeModal.occKey,
          triggerKey: activeModal.triggerKey,
          kind: activeModal.kind,
          refId: activeModal.refId,
          title: activeModal.title,
          scheduledAt: activeModal.scheduledAt,
          status: "upcoming",
          message: `Advance alarm dismissed (${formatOffsetMinutes(activeModal.leadMinutes)}). Scheduled alarm remains active.`,
          link: activeModal.link,
        });
      }
    }
    seenActiveKeyRef.current = null;
    closeActive();
  };

  const handleSnooze = (minutes: number) => {
    if (!activeModal) return;
    const mins = Math.max(1, Math.min(240, Math.round(minutes)));
    const maxSnoozes = s.settings.alarms.maxSnoozes;
    if (maxSnoozes > 0 && activeModal.snoozeCount >= maxSnoozes) {
      toast({ title: "Snooze limit reached", body: `Max ${maxSnoozes} snoozes configured in Settings.`, tone: "info" });
      return;
    }

    if (activeModal.refId === "test") {
      seenActiveKeyRef.current = null;
      closeActive();
      toast({ title: `Test alarm snoozed for ${mins}m`, body: "Real alarms re-ring automatically when snooze ends." });
      return;
    }

    const nextMs = Date.now() + mins * 60_000;
    const nextIso = new Date(nextMs).toISOString();
    recordAlarmEvent({
      occKey: activeModal.occKey,
      triggerKey: activeModal.triggerKey,
      kind: activeModal.kind,
      refId: activeModal.refId,
      title: activeModal.title,
      scheduledAt: activeModal.scheduledAt,
      status: "snoozed",
      message: `Snoozed for ${mins} minutes (until ${formatClock(nextMs)}).`,
      link: activeModal.link,
      snoozedUntil: nextIso,
      snoozedIsMain: activeModal.isMainAlarm,
      incrementSnooze: true,
    });
    seenActiveKeyRef.current = null;
    closeActive();
    toast({ title: `Snoozed for ${mins} minutes`, body: activeModal.title });
  };

  const handleComplete = (item: ActiveAlarmItem | MissedAlarmItem, isActive: boolean) => {
    if (item.refId === "test") {
      if (isActive) closeActive();
      else setMissedModal(null);
      toast({ title: "Marked completed", body: item.title, tone: "celebrate" });
      return;
    }
    if (item.kind === "task") {
      // Never reopen a task that was already completed elsewhere.
      const r = s.tasks.find((t) => t.id === item.refId)?.completed ? null : toggleTask(item.refId);
      toast({
        title: r?.next?.dueDate ? "Done — next occurrence scheduled" : "Task completed!",
        body: r?.next?.dueDate ? `${item.title} · Next: ${formatDate(r.next.dueDate)}` : item.title,
        tone: "celebrate",
      });
    } else if (item.kind === "bill") {
      payBill(item.refId);
      recordAlarmEvent({
        occKey: item.occKey,
        kind: item.kind,
        refId: item.refId,
        title: item.title,
        scheduledAt: item.scheduledAt,
        status: "completed",
        message: "Bill marked paid from alarm.",
        link: item.link,
        markActed: true,
        markMissedShown: true,
      });
      toast({ title: `${item.title} paid`, tone: "celebrate" });
    } else if (item.kind === "reminder") {
      patch("reminders", item.refId, { done: true });
      recordAlarmEvent({
        occKey: item.occKey,
        kind: item.kind,
        refId: item.refId,
        title: item.title,
        scheduledAt: item.scheduledAt,
        status: "completed",
        message: "Reminder marked done.",
        link: item.link,
        markActed: true,
        markMissedShown: true,
      });
      toast({ title: "Reminder completed", body: item.title, tone: "celebrate" });
    } else {
      recordAlarmEvent({
        occKey: item.occKey,
        kind: item.kind,
        refId: item.refId,
        title: item.title,
        scheduledAt: item.scheduledAt,
        status: "completed",
        message: "Marked done.",
        link: item.link,
        markActed: true,
        markMissedShown: true,
      });
      toast({ title: "Marked done", body: item.title });
    }

    if (isActive) closeActive();
    else setMissedModal(null);
  };

  const applyQuickReschedule = (newDate: string, newTime?: string) => {
    if (!missedModal) return;
    if (missedModal.refId === "test") {
      setMissedModal(null);
      toast({ title: "Rescheduled", body: `${newDate}${newTime ? ` at ${formatTime(newTime)}` : ""}` });
      return;
    }
    rescheduleScheduledItem({
      kind: missedModal.kind,
      refId: missedModal.refId,
      occKey: missedModal.occKey,
      newDate,
      newTime,
      onlyThisOccurrence: onlyThisOcc,
    });
    setMissedModal(null);
    toast({ title: "Rescheduled", body: `${missedModal.title} · ${formatDate(newDate)}${newTime ? ` at ${formatTime(newTime)}` : ""}` });
  };

  const missedTask = missedModal?.kind === "task" ? s.tasks.find((t) => t.id === missedModal.refId) : undefined;
  const isRecurringTask = !!missedTask && missedTask.recurring !== "none";

  const maxSnoozes = s.settings.alarms.maxSnoozes;
  const snoozeLimitReached = !!activeModal && maxSnoozes > 0 && activeModal.snoozeCount >= maxSnoozes;

  return (
    <>
      {/* ── Active Persistent Alarm Modal ── */}
      {activeModal &&
        createPortal(
          <div className="fixed inset-0 z-[95] grid grid-rows-1 place-items-center p-4" role="dialog" aria-modal="true" aria-labelledby="alarm-modal-title">
            <div className="scrim !z-0 !bg-[color-mix(in_srgb,var(--c-text)_34%,transparent)]" />
            {/* On a short screen (a phone on its side) the card scrolls inside, so every button can be reached */}
            <div className="halo relative z-10 flex max-h-full w-full max-w-[470px] flex-col rounded-[var(--r-lg)]">
              <div className="glass-strong relative min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-[var(--r-lg)] !bg-[color-mix(in_srgb,var(--c-glass)_95%,transparent)] p-6 sm:p-7">
                {/* Ambient kawaii sky glow inside the alarm card */}
                <div
                  className="pointer-events-none absolute -top-16 -right-16 size-48 rounded-full opacity-45 blur-2xl"
                  style={{ background: "radial-gradient(circle, var(--c-secondary), var(--c-primary), transparent 70%)" }}
                  aria-hidden
                />
                <Sparkle size={14} className="decor-piece top-5 right-14" style={{ ["--anim" as string]: "twinkle", ["--d" as string]: "2.6s" }} color="var(--c-secondary)" />
                <Flower size={22} className="absolute right-5 bottom-20 opacity-45" />

                <div className="relative flex flex-col gap-4">
                  {/* Top status & sound indicator */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="tag font-semibold" style={{ ["--tag" as string]: "var(--c-secondary)" }}>
                      <AlarmClock size={13} />
                      {activeModal.isSnoozed
                        ? "Snoozed alarm! ♡"
                        : activeModal.isMainAlarm
                          ? "Scheduled alarm! ♡"
                          : `Advance alarm · ${formatOffsetMinutes(activeModal.leadMinutes)}`}
                    </span>

                    <div className="flex items-center gap-1.5">
                      {activeModal.priority && (
                        <Tag color={PRIORITY[activeModal.priority].color}>{PRIORITY[activeModal.priority].label}</Tag>
                      )}
                      {soundPlaying ? (
                        <button type="button" onClick={stopSoundOnly} className="hit-44 btn btn-tint btn-sm !min-h-[28px] !px-2.5 text-xs">
                          <Volume2 size={13} /> Stop sound
                        </button>
                      ) : soundBlocked ? (
                        <button type="button" onClick={() => void resumeSound()} className="hit-44 btn btn-primary btn-sm !min-h-[28px] !px-2.5 text-xs">
                          <Volume2 size={13} /> Tap for sound
                        </button>
                      ) : (
                        <span className="text-soft inline-flex items-center gap-1 text-xs">
                          <VolumeX size={13} /> {activeModal.config.soundEnabled ? "Sound muted" : "Silent"}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Animated countdown centerpiece */}
                  <div className="glass-soft flex items-center gap-4 !rounded-[var(--r-md)] p-4">
                    <div
                      className="grid size-14 flex-none place-items-center rounded-[var(--r-md)] text-white shadow-md"
                      style={{ background: "linear-gradient(140deg, var(--c-secondary), var(--c-primary))" }}
                    >
                      <AlarmClock size={26} className="bob" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="num text-title leading-tight font-semibold text-primary">
                        {formatCountdown(activeModal.scheduledMs - nowMs)}
                      </p>
                      <p className="text-soft mt-0.5 flex items-center gap-1.5 text-xs font-medium">
                        <Clock size={12} />
                        Scheduled for {formatTime(activeModal.time)} · {formatDate(activeModal.date)}
                      </p>
                    </div>
                  </div>

                  {/* Task/item details */}
                  <div>
                    <h2 id="alarm-modal-title" className="h-page !text-[1.55rem]">
                      {activeModal.title}
                    </h2>
                    <p className="text-soft mt-1.5 text-sm">
                      {activeModal.description ||
                        (activeModal.isMainAlarm
                          ? `Scheduled time (${formatTime(activeModal.time)}) has arrived. Stays active until stopped or completed.`
                          : `Starts in ${activeModal.leadMinutes} ${activeModal.leadMinutes === 1 ? "minute" : "minutes"}. Your ${formatTime(activeModal.time)} main alarm will still ring on time.`)}
                    </p>
                    {activeModal.snoozeCount > 0 && (
                      <p className="text-soft mt-1 text-xs">Snoozed {activeModal.snoozeCount}×</p>
                    )}
                  </div>

                  {/* Snooze picker drawer inside modal */}
                  {snoozeOpen && (
                    <div className="glass-soft grid gap-2.5 !rounded-[var(--r-md)] p-3">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold">Snooze for how long?</p>
                        <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Close snooze options" onClick={() => setSnoozeOpen(false)}>
                          <X size={14} />
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {SNOOZE_PRESETS.map((m) => (
                          <button key={m} type="button" className="btn btn-tint btn-sm" onClick={() => handleSnooze(m)}>
                            {m} min
                          </button>
                        ))}
                      </div>
                      <form
                        className="flex items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleSnooze(Number(customSnooze) || 5);
                        }}
                      >
                        <input
                          type="number"
                          min={1}
                          max={240}
                          value={customSnooze}
                          onChange={(e) => setCustomSnooze(e.target.value)}
                          className="input !min-h-[34px] w-24 !py-1 text-sm"
                          aria-label="Custom snooze minutes"
                        />
                        <span className="text-soft text-xs">minutes</span>
                        <button type="submit" className="btn btn-primary btn-sm ml-auto">
                          Snooze
                        </button>
                      </form>
                    </div>
                  )}

                  {/* Interactive controls */}
                  <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
                    <button type="button" className="btn btn-primary flex-1" onClick={handleDismissActive} data-autofocus>
                      <Check size={16} /> {activeModal.isMainAlarm ? "Stop Alarm" : "Dismiss Alert"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-tint"
                      disabled={snoozeLimitReached}
                      title={snoozeLimitReached ? "Max snoozes reached" : `Snooze (${activeModal.config.snoozeMinutes}m default)`}
                      onClick={() => setSnoozeOpen((o) => !o)}
                    >
                      <Pause size={15} /> Snooze
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => openDetails(activeModal.kind, activeModal.refId, activeModal.link)}
                    >
                      <ExternalLink size={15} /> {activeModal.kind === "task" ? "View Task" : "View Details"}
                    </button>
                    {(activeModal.kind === "task" || activeModal.kind === "bill" || activeModal.kind === "reminder") && (
                      <button
                        type="button"
                        className="btn btn-ghost w-full justify-center text-sm"
                        onClick={() => handleComplete(activeModal, true)}
                      >
                        <Sparkles size={15} className="text-primary" />
                        {activeModal.kind === "bill" ? "Mark Bill Paid" : "Mark as Completed"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* ── Missed Alarm Modal ── */}
      {!activeModal &&
        missedModal &&
        createPortal(
          <div className="fixed inset-0 z-[94] grid grid-rows-1 place-items-center p-4" role="dialog" aria-modal="true" aria-labelledby="missed-modal-title">
            <div
              className="scrim !z-0 !bg-[color-mix(in_srgb,var(--c-text)_34%,transparent)]"
              onClick={() => {
                setMissedModal(null);
              }}
            />
            <div className="glass-strong relative z-10 max-h-full w-full max-w-[460px] overflow-y-auto overscroll-contain rounded-[var(--r-lg)] !bg-[color-mix(in_srgb,var(--c-glass)_95%,transparent)] p-6 sm:p-7">
              <div className="flex flex-col gap-4">
                <div className="flex items-start justify-between gap-3">
                  <span className="tag font-semibold" style={{ ["--tag" as string]: "var(--c-danger)" }}>
                    <BellRing size={13} /> Missed reminder
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm -mt-1 -mr-1"
                    aria-label="Dismiss missed reminder"
                    onClick={() => setMissedModal(null)}
                  >
                    <X size={16} />
                  </button>
                </div>

                <div>
                  <h2 id="missed-modal-title" className="h-section text-title">
                    {missedModal.title}
                  </h2>
                  <p className="text-soft mt-1 text-sm">
                    Was scheduled for {formatDate(missedModal.date)} at {formatTime(missedModal.time)}.
                  </p>
                  <p className="mt-2.5 text-sm font-medium">Looks like this time has passed. What would you like to do?</p>
                </div>

                {rescheduleOpen && (
                  <div className="glass-soft grid gap-2.5 !rounded-[var(--r-md)] p-3">
                    <p className="text-xs font-semibold">Pick a new time</p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        className="btn btn-tint btn-sm"
                        onClick={() => {
                          const d = new Date(Date.now() + 15 * 60_000);
                          applyQuickReschedule(todayISO(), `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
                        }}
                      >
                        In 15 min
                      </button>
                      <button
                        type="button"
                        className="btn btn-tint btn-sm"
                        onClick={() => {
                          const d = new Date(Date.now() + 60 * 60_000);
                          applyQuickReschedule(todayISO(), `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
                        }}
                      >
                        In 1 hour
                      </button>
                      <button
                        type="button"
                        className="btn btn-tint btn-sm"
                        onClick={() => applyQuickReschedule(addDays(todayISO(), 1), missedModal.time)}
                      >
                        Tomorrow
                      </button>
                    </div>
                    <form
                      className="grid grid-cols-2 gap-2 pt-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        applyQuickReschedule(resDate, resTime);
                      }}
                    >
                      <input type="date" className="input col-span-2 !min-h-[38px] !py-1 text-sm" value={resDate} onChange={(e) => setResDate(e.target.value)} aria-label="New date" />
                      <TimeInput label="New time" value={resTime} onChange={setResTime} clearable={false} compact className="col-span-2" />
                      {isRecurringTask && (
                        <label className="text-soft col-span-2 flex cursor-pointer items-center gap-2 text-xs">
                          <input type="checkbox" checked={onlyThisOcc} onChange={(e) => setOnlyThisOcc(e.target.checked)} />
                          Move only this occurrence (keep recurring schedule intact)
                        </label>
                      )}
                      <button type="submit" className="btn btn-primary btn-sm col-span-2" disabled={!resDate || !resTime}>
                        <CalendarClock size={14} /> Save new time
                      </button>
                    </form>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-3">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      if (missedModal.refId !== "test") {
                        recordAlarmEvent({
                          occKey: missedModal.occKey,
                          kind: missedModal.kind,
                          refId: missedModal.refId,
                          title: missedModal.title,
                          scheduledAt: missedModal.scheduledAt,
                          status: "active",
                          message: "Started now after missed reminder.",
                          link: missedModal.link,
                          markActed: true,
                          markMissedShown: true,
                        });
                      }
                      openDetails(missedModal.kind, missedModal.refId, missedModal.link);
                      toast({ title: `Starting: ${missedModal.title}`, body: "You've got this!" });
                    }}
                  >
                    <Play size={15} /> Start Now
                  </button>
                  <button type="button" className="btn btn-tint" onClick={() => setRescheduleOpen((o) => !o)}>
                    <RotateCcw size={15} /> Reschedule
                  </button>
                  <button type="button" className="btn" onClick={() => handleComplete(missedModal, false)}>
                    <Check size={15} /> Mark Completed
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      if (missedModal.refId !== "test") {
                        recordAlarmEvent({
                          occKey: missedModal.occKey,
                          kind: missedModal.kind,
                          refId: missedModal.refId,
                          title: missedModal.title,
                          scheduledAt: missedModal.scheduledAt,
                          status: "dismissed",
                          message: "Missed reminder dismissed.",
                          link: missedModal.link,
                          markActed: true,
                          markMissedShown: true,
                        });
                      }
                      setMissedModal(null);
                    }}
                  >
                    Dismiss <ArrowRight size={14} className="opacity-60" />
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
