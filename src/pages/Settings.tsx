import {
  AlarmClock,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BellRing,
  Database,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  Info,
  LayoutGrid,
  Link2,
  Loader2,
  LogOut,
  Palette,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash,
  TriangleAlert,
  Upload,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { formatAuthError, useAuth } from "../auth/AuthContext";
import { useConfirmedLogout } from "../auth/useConfirmedLogout";
import { DangerZone } from "../components/account/DeleteAccount";
import { NOTIF_KIND_LABEL } from "../components/shell/nav";
import { Field, MoneyInput, Range, Segmented, SwitchRow, parseMoney } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { RESET_LAYOUT_QUESTION } from "../components/ui/confirmations";
import { PageHeader } from "../components/ui/Misc";
import { Select } from "../components/ui/Overlay";
import { INSTALL_CARD_DESCRIPTION, InstallSection } from "../components/shell/InstallApp";
import { PageTabs, TabPanel, useTabParam } from "../components/ui/PageTabs";
import { ProgressBar } from "../components/ui/Progress";
import { REMINDER_PRESETS } from "../data/alarms";
import { DEFAULT_WIDGETS } from "../data/mock";
import { activityLabels, reasonLabel, reminderLabels } from "../data/onboarding";
import { MANUAL_CLEANUP_GRACE_MS, formatFileSize, formatQuotaSummary, toFileRef } from "../data/storageQuota";
import {
  clearAllData,
  deleteUploadedFile,
  exportBackup,
  exportData,
  getStorageError,
  hasUnmigratedLegacyData,
  importData,
  importLegacyBrowserData,
  resetToSample,
  sweepUnlinkedFiles,
  setState,
  updateAlarmSettings,
  updateSettings,
  useAppState,
  useStorageState,
} from "../data/store";
import type { AlarmPreset, AlarmTone, FileParentKind, NotifKind, WidgetId } from "../data/types";
import { tooMuchMoney, tooMuchMoneyMessage } from "../data/limits";
import { ALARM_TONES, playToneOnce } from "../lib/alarmAudio";
import { monthLabel, todayISO } from "../lib/date";
import { CURRENCIES, cx, money } from "../lib/format";
import { AppearanceSettings } from "../sections/AppearanceSettings";

const SECTIONS = ["general", "appearance", "layout", "notifications", "data"] as const;
type Section = (typeof SECTIONS)[number];

const SECTION_META: Record<Section, { label: string; icon: LucideIcon; hint: string }> = {
  general: { label: "General", icon: SlidersHorizontal, hint: "Name, currency, budget" },
  appearance: { label: "Appearance", icon: Palette, hint: "Themes, colors, motion" },
  layout: { label: "Layout", icon: LayoutGrid, hint: "Home widgets, sidebar" },
  notifications: { label: "Notifications", icon: BellRing, hint: "What you're told about" },
  data: { label: "Data & backup", icon: Database, hint: "Export, restore, reset" },
};

const WIDGET_NAMES: Record<WidgetId, { name: string; hint: string }> = {
  greeting: { name: "Today's overview", hint: "Greeting, quote and today at a glance" },
  tasks: { name: "Today's tasks", hint: "Tick off what's due" },
  money: { name: "Money", hint: "Budget and upcoming bills" },
  savings: { name: "Savings jars", hint: "Your closest goals" },
  week: { name: "This week", hint: "A 7-day preview of what's coming" },
  goals: { name: "Goals", hint: "Progress and next steps" },
  wishlist: { name: "Wishlist", hint: "Things you're planning to buy" },
  mood: { name: "Mood check-in", hint: "Start a journal entry" },
};

const NOTIF_HINTS: Record<NotifKind, string> = {
  reminder: "Heads-ups on the days you chose for each reminder",
  bill: "Bills due soon and bills that are overdue",
  task: "Tasks due today and tasks past their date",
  event: "Events happening today or tomorrow",
  savings: "Milestones reached and target dates coming up",
  wishlist: "Purchases planned in the next three days",
};

function Card({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="glass panel-pad">
      <h2 className="h-section">{title}</h2>
      {description && <p className="text-soft mt-1 mb-5 text-sm leading-relaxed">{description}</p>}
      {!description && <div className="mb-5" />}
      {children}
    </section>
  );
}

function General() {
  const st = useAppState().settings;
  const { user, onboarding, linkGoogleAccount } = useAuth();
  const confirmedLogout = useConfirmedLogout();
  const nav = useNavigate();
  const toast = useToast();
  const [name, setName] = useState(st.name);
  const [budget, setBudget] = useState(st.monthlyBudget > 0 ? String(st.monthlyBudget) : "");
  const [linking, setLinking] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const providers = new Set(user?.providerData.map((p) => p.providerId) ?? []);
  const hasGoogle = providers.has("google.com");

  const incomeSummary =
    onboarding?.incomeStatus === "entered" && onboarding.monthlyIncome !== null
      ? money(onboarding.monthlyIncome, { decimals: false })
      : onboarding?.incomeStatus === "none"
        ? "No regular monthly income"
        : "Not specified";

  return (
    <div className="grid grid-cols-1 gap-4">
      <Card title="General" description="The basics MyLifeHub uses across every page.">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label="Your name" hint="Used in the greeting on Home." htmlFor="set-name">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                updateSettings({ name: name.trim() });
                toast({ title: "Name saved" });
              }}
            >
              <input id="set-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="What should we call you?" maxLength={30} />
              <button className="btn btn-tint" disabled={name.trim() === st.name}>
                Save
              </button>
            </form>
          </Field>
          <Field label="Currency">
            <Select value={st.currency} onChange={(v) => (updateSettings({ currency: v }), toast({ title: "Currency updated", body: money(1234.5) }))} options={CURRENCIES.map((c) => ({ value: c.code, label: c.label }))} ariaLabel="Currency" />
          </Field>
          <Field
            label={`Budget for ${monthLabel(todayISO())}`}
            hint={
              st.monthlyBudget > 0
                ? "Past months keep their own; change them in Money › Budget."
                : "Not set yet — enter a target anytime."
            }
            htmlFor="set-budget"
          >
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const v = parseMoney(budget);
                if (v === null || v <= 0) return toast({ title: "Enter a budget above zero", tone: "error" });
                if (tooMuchMoney(v)) return toast({ title: tooMuchMoneyMessage("The budget"), tone: "error" });
                updateSettings({ monthlyBudget: v });
                toast({ title: `Budget for ${monthLabel(todayISO())} saved`, body: money(v) });
              }}
            >
              <MoneyInput id="set-budget" value={budget} onChange={setBudget} />
              <button className="btn btn-tint" disabled={parseMoney(budget) === st.monthlyBudget}>
                Save
              </button>
            </form>
            <SwitchRow
              checked={st.budgetRepeat === true}
              onChange={(v) => updateSettings({ budgetRepeat: v })}
              label="Repeat my budget every month"
              hint={st.budgetRepeat === true ? "Each new month starts with the latest budget." : "Each new month starts without a budget, so you can set a new one."}
            />
          </Field>
          <Field label="Week starts on">
            <Segmented
              value={String(st.weekStart) as "0" | "1"}
              onChange={(v) => updateSettings({ weekStart: Number(v) as 0 | 1 })}
              className="w-full [&>button]:flex-1"
              options={[
                { value: "0", label: "Sunday" },
                { value: "1", label: "Monday" },
              ]}
            />
          </Field>
        </div>
      </Card>

      {user && (
        <Card title="Personalization & goals" description="Your planning focus, income context, and financial tracking preferences.">
          <div className="glass-soft grid grid-cols-1 gap-3.5 !rounded-[var(--r-md)] p-4 sm:grid-cols-2">
            <div>
              <p className="text-soft text-xs">Main focus</p>
              <p className="mt-0.5 text-sm font-semibold">{reasonLabel(onboarding?.primaryGoal ?? null)}</p>
            </div>
            <div>
              <p className="text-soft text-xs">Monthly income / allowance</p>
              <p className="num mt-0.5 text-sm font-semibold">{incomeSummary}</p>
            </div>
            <div>
              <p className="text-soft text-xs">Tracked activities</p>
              <p className="mt-0.5 text-sm font-medium">
                {onboarding?.trackedActivities?.length ? activityLabels(onboarding.trackedActivities).join(", ") : "Not specified"}
              </p>
            </div>
            <div>
              <p className="text-soft text-xs">Reminder focus</p>
              <p className="mt-0.5 text-sm font-medium">
                {onboarding?.reminderPrefs?.length ? reminderLabels(onboarding.reminderPrefs).join(", ") : "Standard defaults"}
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-soft text-xs">Updating preferences personalizes your dashboard and reminders without erasing existing data.</p>
            <Link to="/onboarding?edit=1" className="btn btn-tint btn-sm">
              Update onboarding answers
            </Link>
          </div>
        </Card>
      )}

      {user && (
        <Card title="Account & security" description="Manage your MyLifeHub sign-in methods and cloud session.">
          <div className="glass-soft flex flex-wrap items-center justify-between gap-4 !rounded-[var(--r-md)] p-4">
            <div className="flex min-w-0 items-center gap-3">
              {user.photoURL ? (
                <img src={user.photoURL} alt="" className="size-11 flex-none rounded-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                <span className="grid size-11 flex-none place-items-center rounded-full bg-[var(--tint)] text-primary">
                  <ShieldCheck size={20} />
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate font-semibold">{user.displayName || st.name || "MyLifeHub Account"}</p>
                <p className="text-soft truncate text-xs">{user.email}</p>
                <p className="text-soft mt-1 text-xs">
                  Connected: {[providers.has("password") ? "Email & password" : null, hasGoogle ? "Google" : null].filter(Boolean).join(" · ") || "Firebase Auth"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!hasGoogle && (
                <button
                  type="button"
                  className="btn btn-tint btn-sm"
                  disabled={linking}
                  onClick={async () => {
                    setLinking(true);
                    try {
                      await linkGoogleAccount();
                      toast({ title: "Google account linked", body: "You can now sign in with either method." });
                    } catch (err) {
                      toast({ title: "Couldn't link Google", body: formatAuthError(err), tone: "error" });
                    } finally {
                      setLinking(false);
                    }
                  }}
                >
                  <Link2 size={14} /> {linking ? "Linking..." : "Link Google"}
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                disabled={signingOut}
                onClick={async () => {
                  if (signingOut) return;
                  setSigningOut(true);
                  try {
                    if (await confirmedLogout()) nav("/login", { replace: true });
                  } catch {
                    toast({ title: "Couldn't sign out", body: "Please try again.", tone: "error" });
                  } finally {
                    setSigningOut(false);
                  }
                }}
              >
                {signingOut ? <Loader2 size={14} className="animate-spin" /> : <LogOut size={14} />} {signingOut ? "Signing out..." : "Log out"}
              </button>
            </div>
          </div>
        </Card>
      )}
      <Card title="MyLifeHub app" description={INSTALL_CARD_DESCRIPTION}>
        <InstallSection />
      </Card>
      <DangerZone />
    </div>
  );
}

function Layout() {
  const st = useAppState().settings;
  const toast = useToast();
  const confirm = useConfirm();
  const { order, hidden } = st.dashboard;
  const save = (o: WidgetId[], h: WidgetId[]) => updateSettings({ dashboard: { order: o, hidden: h } });
  const move = (i: number, d: number) => {
    const o = [...order];
    const j = i + d;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    save(o, hidden);
  };
  return (
    <div className="grid grid-cols-1 gap-4">
      <Card title="Home widgets" description="Choose what appears on Home and in what order. You can also drag widgets with Arrange on the Home page.">
        <ul className="grid grid-cols-1 gap-1.5">
          {order.map((w, i) => {
            const off = hidden.includes(w);
            return (
              <li key={w} className={cx("glass-soft flex min-w-0 items-center gap-2 !rounded-[var(--r-sm)] px-3 py-2 sm:gap-3", off && "opacity-60")}>
                <span className="num text-soft w-5 text-center text-sm max-sm:hidden">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-medium">{WIDGET_NAMES[w].name}</span>
                  <span className="text-soft block truncate text-caption">{WIDGET_NAMES[w].hint}</span>
                </span>
                <button className="btn btn-ghost btn-icon btn-sm" aria-label={`Move ${WIDGET_NAMES[w].name} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp size={15} />
                </button>
                <button className="btn btn-ghost btn-icon btn-sm" aria-label={`Move ${WIDGET_NAMES[w].name} down`} disabled={i === order.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown size={15} />
                </button>
                <button className="btn btn-sm sm:min-w-[86px]" aria-label={`${off ? "Show" : "Hide"} ${WIDGET_NAMES[w].name}`} aria-pressed={!off} onClick={() => save(order, off ? hidden.filter((x) => x !== w) : [...hidden, w])}>
                  {off ? <EyeOff size={14} /> : <Eye size={14} />} <span className="max-sm:hidden">{off ? "Hidden" : "Shown"}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              if (!(await confirm(RESET_LAYOUT_QUESTION))) return;
              save([...DEFAULT_WIDGETS], []);
              toast({ title: "Home layout reset" });
            }}
          >
            <RotateCcw size={14} /> Reset layout
          </button>
          <Link to="/" className="btn btn-tint btn-sm">
            <LayoutGrid size={14} /> Arrange on Home
          </Link>
        </div>
      </Card>
      <Card title="Navigation">
        <SwitchRow checked={!st.sidebarCompact} onChange={(v) => updateSettings({ sidebarCompact: !v })} label="Show labels in the sidebar" hint="Turn off for a compact, icon-only sidebar on wide screens." />
      </Card>
    </div>
  );
}

function Notifications() {
  const s = useAppState();
  const st = s.settings;
  const al = st.alarms;
  const toast = useToast();
  const cleared = Object.keys(s.notifCleared).length;
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">(() =>
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported",
  );

  const requestBrowserPerm = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    const res = await Notification.requestPermission();
    setPerm(res);
    if (res === "granted") {
      updateAlarmSettings({ browserNotifications: true });
      toast({ title: "Browser notifications enabled", body: "MyLifeHub can show system alerts while open in your browser." });
    } else {
      updateAlarmSettings({ browserNotifications: false });
      toast({ title: "Permission not granted", body: "In-app alarms and sounds still work whenever MyLifeHub is open.", tone: "info" });
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4">
      <Card title="Task alarms & sounds" description="Timed tasks ring a persistent alarm at their scheduled time, with optional advance alarms before it, sounds and snooze.">
        <SwitchRow
          checked={al.enabled}
          onChange={(v) => updateAlarmSettings({ enabled: v })}
          label="Enable active alarms & advance reminders"
          hint="Turn off to pause floating alarm modals across MyLifeHub."
        />
        <SwitchRow
          checked={al.soundEnabled}
          onChange={(v) => updateAlarmSettings({ soundEnabled: v })}
          label="Play alarm sounds"
          hint="Gentle synthesized chimes subject to browser audio permissions."
        />

        <div className="mt-3 grid grid-cols-1 gap-4 border-t border-[var(--line)] pt-4 sm:grid-cols-2">
          <Field label="Default alarm tone">
            <div className="flex items-center gap-2">
              <Select<AlarmTone>
                value={al.defaultTone}
                onChange={(v) => updateAlarmSettings({ defaultTone: v })}
                className="min-w-0 flex-1"
                ariaLabel="Default alarm tone"
                options={ALARM_TONES.map((t) => ({ value: t.id, label: t.label, hint: t.hint }))}
              />
              <button
                type="button"
                className="btn btn-tint"
                onClick={() => void playToneOnce(al.defaultTone, al.volume)}
                aria-label="Preview default alarm tone"
              >
                <Volume2 size={15} /> Preview
              </button>
            </div>
          </Field>

          <Range
            label="Default volume"
            min={0.1}
            max={1}
            step={0.05}
            value={al.volume}
            onChange={(v) => updateAlarmSettings({ volume: v })}
            format={(v) => `${Math.round(v * 100)}%`}
          />

          <Field label="Default alert style" hint={REMINDER_PRESETS[al.defaultPreset].hint}>
            <Segmented<AlarmPreset>
              value={al.defaultPreset}
              onChange={(v) => updateAlarmSettings({ defaultPreset: v })}
              className="w-full [&>button]:flex-1"
              ariaLabel="Default alert style"
              options={[
                { value: "gentle", label: "Gentle" },
                { value: "standard", label: "Standard" },
                { value: "persistent", label: "Persistent" },
              ]}
            />
          </Field>

          <Field label="Default snooze duration">
            <Segmented
              value={String(al.defaultSnoozeMinutes) as "5" | "10" | "15"}
              onChange={(v) => updateAlarmSettings({ defaultSnoozeMinutes: Number(v) })}
              className="w-full [&>button]:flex-1"
              ariaLabel="Default snooze duration"
              options={[
                { value: "5", label: "5 min" },
                { value: "10", label: "10 min" },
                { value: "15", label: "15 min" },
              ]}
            />
          </Field>

          <Field label="Snooze limit" hint="Allow repeated snoozing or set a cap per occurrence.">
            <Segmented
              value={String(al.maxSnoozes) as "0" | "1" | "2" | "3"}
              onChange={(v) => updateAlarmSettings({ maxSnoozes: Number(v) })}
              className="w-full [&>button]:flex-1"
              ariaLabel="Snooze limit"
              options={[
                { value: "0", label: "Unlimited" },
                { value: "1", label: "1×" },
                { value: "2", label: "2×" },
                { value: "3", label: "3×" },
              ]}
            />
          </Field>

          <Field label="Main alarm persistence" hint="Main alarms keep ringing on screen until you manually stop them, snooze, or complete the item.">
            <div className="glass-soft flex min-h-[38px] items-center rounded-[var(--r-sm)] px-3 text-xs font-medium text-primary">
              Rings until stopped or completed
            </div>
          </Field>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-4">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => window.dispatchEvent(new CustomEvent("daydream:test-alarm", { detail: { mode: "active" } }))}
          >
            <AlarmClock size={15} /> Test active alarm
          </button>
          <button
            type="button"
            className="btn btn-tint btn-sm"
            onClick={() => window.dispatchEvent(new CustomEvent("daydream:test-alarm", { detail: { mode: "missed" } }))}
          >
            <BellRing size={15} /> Test missed alert
          </button>
        </div>

        <div className="glass-soft mt-4 flex flex-wrap items-start justify-between gap-3 !rounded-[var(--r-md)] p-3.5 text-sm">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <Info size={16} className="mt-0.5 flex-none text-primary" />
            <div>
              <p className="font-medium">Browser notifications & background limits</p>
              <p className="text-soft mt-0.5 text-xs leading-relaxed">
                Optional browser notifications can pop desktop banners for upcoming reminders and alarms while MyLifeHub is open in a tab. Because MyLifeHub currently runs locally in your browser without a backend push server, alarms and sounds cannot ring when the browser is closed or your device is asleep—missed reminders are detected automatically when you return.
              </p>
            </div>
          </div>
          {perm === "unsupported" ? (
            <span className="text-soft text-xs">Not supported here</span>
          ) : perm === "granted" ? (
            <SwitchRow
              checked={al.browserNotifications}
              onChange={(v) => updateAlarmSettings({ browserNotifications: v })}
              label="Desktop banners"
            />
          ) : (
            <button type="button" className="btn btn-tint btn-sm" onClick={() => void requestBrowserPerm()}>
              <BellRing size={14} /> Enable browser alerts
            </button>
          )}
        </div>
      </Card>

      <Card title="What to notify you about" description="Notifications appear in the bell at the top of every page. They're worked out from your own reminders, bills and plans, and stay inside MyLifeHub.">
        {(Object.keys(NOTIF_KIND_LABEL) as NotifKind[]).map((k) => (
          <SwitchRow key={k} checked={st.notifPrefs[k] !== false} onChange={(v) => updateSettings({ notifPrefs: { ...st.notifPrefs, [k]: v } })} label={NOTIF_KIND_LABEL[k]} hint={NOTIF_HINTS[k]} />
        ))}
        <SwitchRow
          checked={st.budgetAlerts !== false}
          onChange={(v) => updateSettings({ budgetAlerts: v })}
          label="Monthly budget limit"
          hint="Gentle alerts when monthly spending reaches 80% or exceeds your budget"
        />
        <SwitchRow
          checked={st.monthlyReport !== false}
          onChange={(v) => updateSettings({ monthlyReport: v })}
          label="Monthly money summary"
          hint="At the start of each month: what you spent last month, how it compared with your budget, where most of it went, and what you saved"
        />
      </Card>
      <Card title="Timing & messages">
        <Field label="Bills count as due soon" hint="How many days before the due date a bill is flagged.">
          <Segmented
            value={String(st.dueSoonDays) as "1" | "3" | "5" | "7"}
            onChange={(v) => updateSettings({ dueSoonDays: Number(v) })}
            className="w-full max-w-[420px] [&>button]:flex-1"
            options={[
              { value: "1", label: "1 day" },
              { value: "3", label: "3 days" },
              { value: "5", label: "5 days" },
              { value: "7", label: "1 week" },
            ]}
          />
        </Field>
        <div className="mt-3">
          <SwitchRow checked={st.arrivalToasts} onChange={(v) => updateSettings({ arrivalToasts: v })} label="Show a message when I open MyLifeHub" hint="A short note listing heads-ups that arrived since your last visit." />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
          <p className="text-soft text-sm">{cleared ? `${cleared} cleared ${cleared === 1 ? "notification is" : "notifications are"} hidden.` : "You haven't cleared any notifications."}</p>
          <button
            className="btn btn-sm"
            disabled={!cleared}
            onClick={() => {
              setState((x) => ({ ...x, notifCleared: {} }));
              toast({ title: "Cleared notifications restored", body: "Any that still apply are back in the bell." });
            }}
          >
            <RotateCcw size={14} /> Bring back cleared ones
          </button>
        </div>
      </Card>
    </div>
  );
}

const PARENT_KIND_LABEL: Record<FileParentKind, string> = {
  savings: "Savings",
  wishlist: "Wishlist",
  goals: "Goals",
};

function Data() {
  const toast = useToast();
  const confirm = useConfirm();
  const appState = useAppState();
  const { files, quota } = useStorageState();
  const fileRef = useRef<HTMLInputElement>(null);
  const storageKB = useMemo(() => Math.round(new Blob([exportData()]).size / 1024), [appState, files]);
  const legacyAvailable = hasUnmigratedLegacyData();
  const [importingLegacy, setImportingLegacy] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);

  const fileList = useMemo(
    () => Object.values(files).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [files],
  );

  const linkedRefs = useMemo(() => {
    const refs = new Set<string>();
    for (const g of appState.savings) if (g.image) refs.add(g.image);
    for (const w of appState.wishlist) if (w.image) refs.add(w.image);
    for (const g of appState.goals) if (g.image) refs.add(g.image);
    return refs;
  }, [appState.savings, appState.wishlist, appState.goals]);

  const breakdown = useMemo(() => {
    const sums: Record<FileParentKind, { count: number; bytes: number }> = {
      savings: { count: 0, bytes: 0 },
      wishlist: { count: 0, bytes: 0 },
      goals: { count: 0, bytes: 0 },
    };
    let unlinkedCount = 0;
    let unlinkedBytes = 0;
    for (const f of fileList) {
      sums[f.parentKind].count += 1;
      sums[f.parentKind].bytes += f.sizeBytes;
      if (!linkedRefs.has(toFileRef(f.id))) {
        unlinkedCount += 1;
        unlinkedBytes += f.sizeBytes;
      }
    }
    return { sums, unlinkedCount, unlinkedBytes };
  }, [fileList, linkedRefs]);

  // Shown: the actual size of the stored images. Available space also respects the usage counter
  // the cloud enforces (the two are equal unless older data left the counter behind).
  const effectiveUsed = quota.actualBytes + quota.legacyOverflowBytes;
  const pct = Math.min(100, (effectiveUsed / quota.limitBytes) * 100);
  const remainingBytes = Math.max(0, quota.limitBytes - Math.max(quota.usedBytes, quota.actualBytes) - quota.legacyOverflowBytes);
  const [cleaningUp, setCleaningUp] = useState(false);
  const barColor = pct >= 95 ? "var(--c-danger)" : pct >= 80 ? "#e59a3a" : "var(--c-primary)";

  return (
    <div className="grid grid-cols-1 gap-5">
      <Card
        title="Cloud storage"
        description="Each account has its own 5 MiB cloud image storage allowance. It covers images uploaded in Savings, Wishlist, and Goals."
      >
        <div className="glass-soft mb-4 !rounded-[var(--r-md)] p-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive size={16} className="text-primary" />
              <span className="num text-base font-semibold">
                {formatQuotaSummary(effectiveUsed, quota.limitBytes)}
              </span>
              <span className="text-soft text-xs">({Math.round(pct)}% used)</span>
            </div>
            <span className="text-soft text-xs tabular-nums">
              {formatFileSize(remainingBytes)} available · {fileList.length} {fileList.length === 1 ? "file" : "files"}
            </span>
          </div>
          <ProgressBar value={pct} color={barColor} label="Your account's cloud image storage" />
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {(["savings", "wishlist", "goals"] as const).map((kind) => (
              <span key={kind} className="chip">
                {PARENT_KIND_LABEL[kind]}: {breakdown.sums[kind].count} ({formatFileSize(breakdown.sums[kind].bytes)})
              </span>
            ))}
            {breakdown.unlinkedCount > 0 && (
              <>
                <span className="chip">
                  Unlinked: {breakdown.unlinkedCount} ({formatFileSize(breakdown.unlinkedBytes)})
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={cleaningUp}
                  onClick={async () => {
                    if (
                      !(await confirm({
                        title: "Are you sure you want to remove unlinked images?",
                        body: `${breakdown.unlinkedCount} image${breakdown.unlinkedCount === 1 ? "" : "s"} that no item uses will be deleted from cloud storage. Images uploaded in the last 10 minutes are kept in case another device still needs them.`,
                        confirmLabel: "Remove Images",
                      }))
                    ) {
                      return;
                    }
                    setCleaningUp(true);
                    try {
                      const res = await sweepUnlinkedFiles(MANUAL_CLEANUP_GRACE_MS);
                      toast(
                        res.deleted > 0
                          ? { title: "Unlinked images removed", body: `${res.deleted} image${res.deleted === 1 ? "" : "s"} no item was using.`, tone: "info" }
                          : {
                              title: "Nothing removed yet",
                              body: "Images uploaded in the last 10 minutes, or while offline, are kept for now in case an item on another device still uses them.",
                              tone: "info",
                            },
                      );
                    } finally {
                      setCleaningUp(false);
                    }
                  }}
                >
                  {cleaningUp ? "Cleaning up…" : "Clean up"}
                </button>
              </>
            )}
          </div>
        </div>

        {quota.legacyOverflowBytes > 0 && (
          <div className="glass-soft mb-4 flex items-start gap-2.5 !rounded-[var(--r-md)] border border-amber-400/40 p-3.5 text-sm">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-500" />
            <div>
              <p className="font-medium">Existing images exceed your 5 MiB allowance ({formatFileSize(quota.legacyOverflowBytes)} still inline)</p>
              <p className="text-soft text-xs leading-relaxed">
                None of your existing images were deleted. Remove unused images from Savings, Wishlist, or Goals to free space before uploading new files.
              </p>
            </div>
          </div>
        )}

        {fileList.length === 0 ? (
          <p className="text-soft text-sm">
            0 MiB of your 5 MiB used. No uploaded images yet — pictures added in Savings, Wishlist, or Goals will appear here so you can manage your space anytime.
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-2">
            {fileList.map((file) => {
              const isLinked = linkedRefs.has(toFileRef(file.id));
              return (
                <li
                  key={file.id}
                  className="glass-soft flex flex-wrap items-center justify-between gap-3 !rounded-[var(--r-sm)] px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <img
                      src={file.data}
                      alt=""
                      className="size-10 shrink-0 rounded-[var(--r-xs)] border border-[var(--line)] object-cover"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{file.name}</p>
                      <p className="text-soft text-xs">
                        {PARENT_KIND_LABEL[file.parentKind]} · {formatFileSize(file.sizeBytes)}
                        {!isLinked ? " · Unlinked" : ""}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm text-rose-500"
                    disabled={deletingFileId === file.id || busyAction}
                    onClick={async () => {
                      if (
                        !(await confirm({
                          title: "Are you sure you want to delete this image?",
                          body: `"${file.name}" (${formatFileSize(file.sizeBytes)}) will be removed from cloud storage and detached from its ${PARENT_KIND_LABEL[file.parentKind].toLowerCase()} item.`,
                          confirmLabel: "Delete Image",
                        }))
                      ) {
                        return;
                      }
                      setDeletingFileId(file.id);
                      try {
                        const outcome = await deleteUploadedFile(file.id);
                        toast(
                          outcome === "deleted"
                            ? { title: "Image deleted", body: `Freed ${formatFileSize(file.sizeBytes)}.`, tone: "info" }
                            : outcome === "in-use"
                              ? {
                                  title: "Image kept",
                                  body: "An item saved on another device still uses this image, so it wasn't deleted. Reload the page to see that item.",
                                  tone: "info",
                                }
                              : { title: "Image removed from its item", body: "It will be deleted from cloud storage as soon as the connection allows.", tone: "info" },
                        );
                      } catch {
                        toast({ title: "Couldn't delete image", tone: "error" });
                      } finally {
                        setDeletingFileId(null);
                      }
                    }}
                  >
                    <Trash size={14} /> {deletingFileId === file.id ? "Deleting…" : "Delete"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Data & backup" description={`Synced privately with your Cloud Firestore account and cached locally (${storageKB} KiB).`}>
        {getStorageError() && <p className="field-error mb-3">{getStorageError()}</p>}
        {legacyAvailable && (
          <div className="glass-soft mb-4 flex flex-wrap items-center justify-between gap-3 !rounded-[var(--r-md)] p-4">
            <div>
              <p className="font-medium">Pre-login browser data detected</p>
              <p className="text-soft text-xs">
                Import data saved in this browser before accounts were enabled without deleting your original local copy.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-tint btn-sm"
              disabled={importingLegacy || busyAction}
              onClick={async () => {
                if (
                  !(await confirm({
                    title: "Are you sure you want to import this browser's data?",
                    body: "This replaces your current cloud workspace with the local data found in this browser. The original local copy is kept.",
                    confirmLabel: "Import Data",
                    icon: TriangleAlert,
                  }))
                ) {
                  return;
                }
                setImportingLegacy(true);
                try {
                  const ok = await importLegacyBrowserData();
                  toast(ok ? { title: "Local data imported to your account" } : { title: "Nothing to import", tone: "info" });
                } catch (err) {
                  toast({
                    title: "Could not import local data",
                    body: err instanceof Error ? err.message : undefined,
                    tone: "error",
                  });
                } finally {
                  setImportingLegacy(false);
                }
              }}
            >
              <Upload size={14} /> {importingLegacy ? "Importing..." : "Import local data"}
            </button>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="glass-soft !rounded-[var(--r-md)] p-4">
            <p className="font-medium">Back up</p>
            <p className="text-soft mb-3 text-sm">Download a copy you can keep or move to another browser.</p>
            <button
              className="btn btn-primary"
              disabled={busyAction}
              onClick={async () => {
                setBusyAction(true);
                try {
                  const { json, missingImages } = await exportBackup();
                  const blob = new Blob([json], { type: "application/json" });
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(blob);
                  a.download = `mylifehub-backup-${todayISO()}.json`;
                  a.click();
                  URL.revokeObjectURL(a.href);
                  toast(
                    missingImages
                      ? {
                          title: "Backup downloaded",
                          body: `${missingImages} image${missingImages === 1 ? " was" : "s were"} no longer in cloud storage and couldn't be included.`,
                          tone: "info",
                        }
                      : { title: "Backup downloaded" },
                  );
                } catch (err) {
                  toast({ title: "Couldn't make a backup", body: err instanceof Error ? err.message : "Try again.", tone: "error" });
                } finally {
                  setBusyAction(false);
                }
              }}
            >
              <Download size={16} /> Download backup
            </button>
          </div>
          <div className="glass-soft !rounded-[var(--r-md)] p-4">
            <p className="font-medium">Restore</p>
            <p className="text-soft mb-3 text-sm">Replace everything here with a backup file (images must fit within your 5 MiB allowance).</p>
            <button className="btn" disabled={busyAction} onClick={() => fileRef.current?.click()}>
              <Upload size={16} /> {busyAction ? "Working..." : "Restore from backup"}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                if (!(await confirm({ title: "Are you sure you want to replace everything with this backup?", body: "Your current tasks, savings, notes and settings will be replaced by the ones in the file.", confirmLabel: "Restore Backup", icon: TriangleAlert }))) return;
                setBusyAction(true);
                try {
                  const err = await importData(await f.text());
                  toast(err ? { title: "Couldn't restore", body: err, tone: "error" } : { title: "Backup restored" });
                } finally {
                  setBusyAction(false);
                }
              }}
            />
          </div>
        </div>
        <div className="mt-5 grid grid-cols-1 gap-2 border-t border-[var(--line)] pt-4 sm:grid-cols-2">
          <button
            className="btn"
            disabled={busyAction}
            onClick={async () => {
              if (await confirm({ title: "Are you sure you want to replace your items with sample data?", body: "Your current items will be replaced with the example tasks, bills and savings. Uploaded images are cleared and your theme and settings stay.", confirmLabel: "Load Sample Data", icon: TriangleAlert })) {
                setBusyAction(true);
                try {
                  const waiting = await resetToSample();
                  toast({ title: "Sample data loaded", body: waiting ? `${waiting} old image${waiting === 1 ? "" : "s"} will be removed from cloud storage automatically later.` : undefined });
                } catch (err) {
                  toast({ title: "Couldn't load the sample data", body: err instanceof Error ? err.message : "Try again.", tone: "error" });
                } finally {
                  setBusyAction(false);
                }
              }
            }}
          >
            <RotateCcw size={16} /> Load sample data
          </button>
          <button
            className="btn btn-danger"
            disabled={busyAction}
            onClick={async () => {
              if (await confirm({ title: "Are you sure you want to delete all your data?", body: "Every task, event, reminder, bill, savings goal, wishlist item, goal, uploaded image and note will be deleted. Your theme and settings stay. Download a backup first if you might want them back.", confirmLabel: "Delete Everything" })) {
                setBusyAction(true);
                try {
                  const waiting = await clearAllData();
                  toast({
                    title: "Everything cleared",
                    body: waiting ? `A clean slate. ${waiting} image${waiting === 1 ? "" : "s"} will be removed from cloud storage automatically later.` : "A clean slate.",
                    tone: "info",
                  });
                } catch (err) {
                  toast({ title: "Couldn't clear your data", body: err instanceof Error ? err.message : "Try again.", tone: "error" });
                } finally {
                  setBusyAction(false);
                }
              }
            }}
          >
            <Trash size={16} /> Start fresh
          </button>
        </div>
      </Card>
    </div>
  );
}

export default function Settings() {
  const [section, setSection] = useTabParam<Section>(SECTIONS, "general", "section");
  return (
    <div>
      <PageHeader title="Settings" subtitle="Preferences, appearance and your data — all in one place." />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[248px_minmax(0,1fr)]">
        {/* Side menu on wide screens, tabs on smaller ones */}
        <nav className="glass-soft sticky top-24 hidden gap-1.5 !rounded-[var(--r-md)] p-2.5 lg:grid" aria-label="Settings sections">
          {SECTIONS.map((k) => {
            const m = SECTION_META[k];
            const on = section === k;
            return (
              <button key={k} className={cx("flex items-center gap-3 rounded-[var(--r-sm)] px-3 py-2.5 text-left transition-colors", on ? "bg-[var(--tint)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--c-primary)_22%,transparent)]" : "hover:bg-[var(--tint)]")} aria-current={on ? "page" : undefined} onClick={() => setSection(k)}>
                <m.icon size={18} className={on ? "text-primary" : "text-soft"} />
                <span className="min-w-0">
                  <span className={cx("block text-body", on ? "font-semibold" : "font-medium")}>{m.label}</span>
                  <span className="text-soft block truncate text-caption">{m.hint}</span>
                </span>
              </button>
            );
          })}
        </nav>
        <div className="min-w-0 lg:hidden">
          <PageTabs label="Settings sections" value={section} onChange={setSection} tabs={SECTIONS.map((k) => ({ value: k, label: SECTION_META[k].label, icon: SECTION_META[k].icon }))} />
        </div>
        <div className="min-w-0">
          <TabPanel id={section}>
            {section === "general" ? <General /> : section === "appearance" ? <AppearanceSettings /> : section === "layout" ? <Layout /> : section === "notifications" ? <Notifications /> : <Data />}
          </TabPanel>
        </div>
      </div>
    </div>
  );
}
