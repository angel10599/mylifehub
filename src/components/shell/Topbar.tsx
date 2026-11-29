import {
  Bell,
  BellRing,
  CalendarDays,
  CheckCheck,
  HandCoins,
  Heart,
  Lightbulb,
  ListTodo,
  Moon,
  NotebookPen,
  Palette,
  PenLine,
  PiggyBank,
  Plus,
  ReceiptText,
  Search,
  Settings,
  Sparkles,
  Sun,
  Target,
  Trash,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { ALARM_STATUS_META } from "../../data/alarms";
import { clearAlarmHistory, clearNotifs, markNotifRead, setActiveTheme, updateSettings, useAppState } from "../../data/store";
import type { AppNotification, NotifKind } from "../../data/types";
import { resolveMode } from "../../theme/applyTheme";
import { PRESETS } from "../../theme/presets";
import { todayISO } from "../../lib/date";
import { cx } from "../../lib/format";
import { useEditor, type EditorKind } from "../forms/EditorContext";
import { Logo } from "../illustrations/Shapes";
import { Segmented } from "../ui/Controls";
import { useConfirm } from "../ui/Feedback";
import { EmptyState } from "../ui/Misc";
import { Popover } from "../ui/Overlay";
import { NOTIF_KIND_LABEL, pageTitle, useNotifications } from "./nav";
import { useCapture } from "./QuickCapture";

const OPEN_NOTIFICATIONS = "daydream:open-notifications";

/* ------------------------------------------------------------------ */
/* Quick add: every "create" action, grouped                           */
/* ------------------------------------------------------------------ */

export interface QuickAction {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  kind?: EditorKind;
  defaults?: () => Record<string, unknown>;
  capture?: boolean;
}

export const QUICK_GROUPS: { label: string; items: QuickAction[] }[] = [
  {
    label: "Your day",
    items: [
      { id: "task", kind: "task", label: "Task", icon: ListTodo, hint: "Something to do" },
      { id: "event", kind: "event", label: "Event", icon: CalendarDays, hint: "Goes on your calendar" },
      { id: "reminder", kind: "reminder", label: "Reminder", icon: BellRing, hint: "A heads-up before a date" },
    ],
  },
  {
    label: "Money",
    items: [
      { id: "expense", kind: "expense", label: "Expense", icon: Wallet, hint: "Money you spent" },
      { id: "bill", kind: "bill", label: "Bill", icon: ReceiptText, hint: "A payment with a due date" },
      { id: "savings", kind: "contribution", label: "Savings", icon: HandCoins, hint: "Add to a savings jar" },
    ],
  },
  {
    label: "Plans",
    items: [
      { id: "goal", kind: "goal", label: "Goal", icon: Target, hint: "Something to work toward" },
      { id: "wish", kind: "wish", label: "Wishlist item", icon: Heart, hint: "Something to buy later" },
    ],
  },
  {
    label: "Write",
    items: [
      { id: "journal", kind: "note", label: "Journal entry", icon: PenLine, hint: "How today went", defaults: () => ({ kind: "journal", date: todayISO() }) },
      { id: "note", kind: "note", label: "Note", icon: NotebookPen, hint: "Lists, ideas, info" },
      { id: "capture", label: "Brain dump", icon: Lightbulb, hint: "Sort it out later", capture: true },
    ],
  },
];
export const QUICK_ADD = QUICK_GROUPS.flatMap((g) => g.items);

/** Runs a quick action: opens its form, or the capture panel. */
export function useQuickAction() {
  const edit = useEditor();
  const capture = useCapture();
  return useCallback(
    (a: QuickAction) => {
      if (a.capture) capture.open();
      else if (a.kind) edit(a.kind, a.defaults ? { defaults: a.defaults() as never } : undefined);
    },
    [edit, capture],
  );
}

export function QuickActionGrid({ onPick, columns = 3 }: { onPick: (a: QuickAction) => void; columns?: 2 | 3 }) {
  return (
    <div className="grid gap-3">
      {QUICK_GROUPS.map((g) => (
        <div key={g.label}>
          <p className="text-soft mb-1 px-1 text-[0.72rem] font-semibold">{g.label}</p>
          <div className={cx("grid gap-1", columns === 3 ? "grid-cols-3" : "grid-cols-2")}>
            {g.items.map((q) => (
              <button key={q.id} role="menuitem" className="menu-item !flex-col !items-start !gap-1 !py-2" onClick={() => onPick(q)}>
                <q.icon size={17} className="text-primary" />
                <span className="text-[0.84rem] leading-tight font-medium">{q.label}</span>
                <span className="text-soft text-[0.7rem] leading-tight">{q.hint}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function QuickAdd() {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const run = useQuickAction();
  return (
    <>
      <button ref={ref} className="btn btn-primary max-md:hidden" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
        <Plus size={18} className={cx("transition-transform duration-300", open && "rotate-45")} />
        <span>New</span>
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} align="end" width={372} label="Quick add">
        <div className="p-3" role="menu">
          <QuickActionGrid
            onPick={(a) => {
              setOpen(false);
              run(a);
            }}
          />
        </div>
      </Popover>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

export const NOTIF_ICON: Record<NotifKind, LucideIcon> = {
  reminder: BellRing,
  bill: ReceiptText,
  task: ListTodo,
  event: CalendarDays,
  savings: PiggyBank,
  wishlist: Heart,
};

export function timeAgo(iso: string) {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 0) return "Today";
  if (diff < 3600) return `${Math.max(1, Math.round(diff / 60))}m ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)}h ago`;
  const d = Math.round(diff / 86400);
  return d === 1 ? "Yesterday" : `${d}d ago`;
}

export function NotificationRow({ n, read, onOpen, onClear }: { n: AppNotification; read: boolean; onOpen: () => void; onClear: () => void }) {
  const Icon = NOTIF_ICON[n.kind];
  const st = n.statusTag ? ALARM_STATUS_META[n.statusTag] : null;
  return (
    <li className="list-row group relative flex gap-3 rounded-[var(--r-sm)] px-2.5 py-2.5">
      <span className={cx("mt-0.5 grid size-9 flex-none place-items-center rounded-[var(--r-xs)]", n.urgent ? "bg-[color-mix(in_srgb,#f08a8a_20%,transparent)] text-[#d0475a]" : "bg-[var(--tint)] text-primary")}>
        <Icon size={17} />
      </span>
      <button className="min-w-0 flex-1 pr-14 text-left" onClick={onOpen}>
        <span className="flex flex-wrap items-center gap-1.5">
          <span className={cx("text-[0.9rem] leading-snug", !read && "font-semibold")}>{n.title}</span>
          {st && (
            <span
              className="tag !py-0 !text-[0.68rem]"
              style={{ ["--tag" as string]: st.color }}
            >
              {st.label}
            </span>
          )}
        </span>
        <span className="text-soft mt-0.5 block text-[0.8rem] leading-snug">{n.body}</span>
        <span className="text-soft mt-0.5 block text-[0.72rem]">
          {timeAgo(n.at)}
          {!read && " · New"}
        </span>
      </button>
      {!read && <span className="dot absolute top-4 right-3 transition-opacity group-hover:opacity-0" aria-hidden style={{ ["--tag" as string]: "var(--c-secondary)" }} />}
      <div className="absolute top-1.5 right-1.5 flex opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-70">
        {!read && (
          <button className="btn btn-ghost btn-icon btn-sm" aria-label="Mark as read" data-tip="Mark read" onClick={() => markNotifRead([n.id])}>
            <CheckCheck size={14} />
          </button>
        )}
        <button className="btn btn-ghost btn-icon btn-sm" aria-label="Clear notification" data-tip="Clear" onClick={onClear}>
          <X size={14} />
        </button>
      </div>
    </li>
  );
}

function NotificationCenter() {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"all" | "unread" | "alarms" | NotifKind>("all");
  const { list, unread, isRead } = useNotifications();
  const nav = useNavigate();
  const confirm = useConfirm();
  const kinds = useMemo(() => [...new Set(list.map((n) => n.kind))], [list]);
  const alarmEvents = useMemo(() => list.filter((n) => n.statusTag !== undefined), [list]);
  const shown =
    tab === "all"
      ? list
      : tab === "unread"
        ? unread
        : tab === "alarms"
          ? alarmEvents
          : list.filter((n) => n.kind === tab);

  // Other parts of the app (like the arrival message) can open this panel
  useEffect(() => {
    const openIt = () => setOpen(true);
    window.addEventListener(OPEN_NOTIFICATIONS, openIt);
    return () => window.removeEventListener(OPEN_NOTIFICATIONS, openIt);
  }, []);

  return (
    <>
      <button ref={ref} className="btn btn-ghost btn-icon relative" aria-label={`Notifications${unread.length ? `, ${unread.length} unread` : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)} data-tip="Notifications">
        <Bell size={20} />
        {unread.length > 0 && <span className={cx("badge-count", unread.some((n) => n.urgent) && "pulse")}>{unread.length > 9 ? "9+" : unread.length}</span>}
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} align="end" width={Math.min(400, window.innerWidth - 16)} label="Notifications">
        <div className="flex flex-col" style={{ maxHeight: "min(640px, 80dvh)" }}>
          <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
            <div>
              <p className="h-card">Notifications</p>
              <p className="text-soft text-xs">{unread.length ? `${unread.length} unread` : "You're all caught up"}</p>
            </div>
            <button className="btn btn-ghost btn-sm" disabled={!unread.length} onClick={() => markNotifRead(unread.map((n) => n.id))}>
              <CheckCheck size={15} /> Mark all read
            </button>
          </div>
          {list.length > 0 && (
            <div className="scroll-x flex gap-1.5 px-4 pb-2">
              <button className="chip !min-h-[30px] flex-none text-xs" aria-pressed={tab === "all"} onClick={() => setTab("all")}>
                All <span className="opacity-60">{list.length}</span>
              </button>
              <button className="chip !min-h-[30px] flex-none text-xs" aria-pressed={tab === "unread"} onClick={() => setTab("unread")}>
                Unread <span className="opacity-60">{unread.length}</span>
              </button>
              {alarmEvents.length > 0 && (
                <button className="chip !min-h-[30px] flex-none text-xs" aria-pressed={tab === "alarms"} onClick={() => setTab("alarms")}>
                  Alarms <span className="opacity-60">{alarmEvents.length}</span>
                </button>
              )}
              {kinds.map((k) => (
                <button key={k} className="chip !min-h-[30px] flex-none text-xs" aria-pressed={tab === k} onClick={() => setTab(k)}>
                  {NOTIF_KIND_LABEL[k]} <span className="opacity-60">{list.filter((n) => n.kind === k).length}</span>
                </button>
              ))}
            </div>
          )}
          <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {shown.length === 0 ? (
              <EmptyState art="envelope" compact title={tab === "unread" ? "Nothing unread" : "Nothing here"} body="Reminders, due bills and milestones show up here." />
            ) : (
              shown.map((n) => (
                <NotificationRow
                  key={n.id}
                  n={n}
                  read={isRead(n.id)}
                  onOpen={() => {
                    markNotifRead([n.id]);
                    setOpen(false);
                    nav(n.link);
                  }}
                  onClear={() => clearNotifs([n.id])}
                />
              ))
            )}
          </ul>
          <div className="flex items-center justify-between gap-2 border-t border-[var(--line)] px-3 py-2">
            <button
              className="btn btn-ghost btn-sm"
              disabled={!list.length}
              onClick={async () => {
                if (await confirm({ title: "Clear all notifications?", body: "Past alarm history will be cleared, and derived reminders will return only if still active.", confirmLabel: "Clear all" })) {
                  clearNotifs(list.map((n) => n.id));
                  clearAlarmHistory();
                }
              }}
            >
              <Trash size={14} /> Clear all
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setOpen(false);
                nav("/settings?section=notifications");
              }}
            >
              <Settings size={14} /> Notification settings
            </button>
          </div>
        </div>
      </Popover>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Appearance & profile shortcut                                       */
/* ------------------------------------------------------------------ */

function AppearanceShortcut() {
  const s = useAppState();
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const mode = resolveMode(s.settings.mode);
  const initial = (s.settings.name.trim()[0] ?? "").toUpperCase();
  const go = (to: string) => {
    setOpen(false);
    nav(to);
  };
  return (
    <>
      <button ref={ref} className="btn btn-ghost btn-icon" aria-label="Appearance and profile" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-tip="Appearance">
        <span className="grid size-8 place-items-center rounded-full text-sm font-bold text-white" style={{ background: "linear-gradient(140deg, var(--c-secondary), var(--c-primary))", boxShadow: "inset 0 1px 0 rgb(255 255 255 / .4)" }}>
          {initial || <Palette size={16} />}
        </span>
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} align="end" width={300} label="Appearance">
        <div className="grid gap-4 p-4">
          <div>
            <p className="h-card">{s.settings.name ? `Hi, ${s.settings.name}` : "Make it yours"}</p>
            <button className="text-soft text-xs underline-offset-2 hover:underline" onClick={() => go("/settings?section=general")}>
              {s.settings.name ? "Edit profile" : "Add your name in Settings"}
            </button>
          </div>
          <Segmented
            value={s.settings.mode}
            onChange={(v) => updateSettings({ mode: v })}
            className="w-full [&>button]:flex-1"
            ariaLabel="Color mode"
            options={[
              { value: "light", label: <span className="inline-flex items-center gap-1.5"><Sun size={14} /> Light</span> },
              { value: "dark", label: <span className="inline-flex items-center gap-1.5"><Moon size={14} /> Dark</span> },
              { value: "system", label: "Auto" },
            ]}
          />
          <div>
            <p className="field-label">Theme</p>
            <div className="grid grid-cols-6 gap-2">
              {PRESETS.map((t) => (
                <button
                  key={t.id}
                  aria-label={t.name}
                  data-tip={t.name}
                  onClick={() => setActiveTheme(t.id)}
                  className="aspect-square rounded-[10px] transition-transform duration-200 hover:scale-110"
                  style={{
                    background: `linear-gradient(140deg, ${t.palette.grad1}, ${t.palette.primary} 55%, ${t.palette.secondary})`,
                    boxShadow: s.themes.activeId === t.id ? `0 0 0 2px var(--c-glass), 0 0 0 4px ${t.palette.primary}` : "inset 0 0 0 1px rgb(0 0 0 / .06)",
                  }}
                />
              ))}
            </div>
            {s.themes.custom.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {s.themes.custom.map((t) => (
                  <button key={t.id} className="chip !min-h-[28px] text-xs" aria-pressed={s.themes.activeId === t.id} onClick={() => setActiveTheme(t.id)}>
                    <span className="dot" style={{ ["--tag" as string]: t.palette.primary }} /> {t.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => updateSettings({ motion: s.settings.motion === "off" ? "system" : "off" })}>
              <Sparkles size={14} />
              {s.settings.motion === "off" ? "Turn motion on" : "Reduce motion"}
            </button>
            <button className="btn btn-tint btn-sm" onClick={() => go("/settings?section=appearance")}>
              <Palette size={14} /> Customize
            </button>
          </div>
          <p className="text-soft -mt-2 text-[0.72rem]">{mode === "dark" ? "Dark mode is generated from your theme colors." : "Every theme also has a dark version."}</p>
        </div>
      </Popover>
    </>
  );
}

export function Topbar({ onSearch }: { onSearch: () => void }) {
  const s = useAppState();
  const loc = useLocation();
  const capture = useCapture();
  const title = pageTitle(loc.pathname);
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <div className="topbar">
      <div className="glass-soft flex items-center gap-1.5 !rounded-[var(--r-lg)] px-2.5 py-2 sm:gap-2.5 sm:px-3">
        <NavLink to="/" className="flex flex-none items-center pl-1 md:hidden" aria-label="MyLifeHub home">
          <Logo size={38} className="-translate-y-[1.5px]" />
        </NavLink>
        <p className="font-display min-w-0 truncate pl-1 text-[1.02rem] font-semibold">{title}</p>
        <div className="flex-1" />
        <button className="input !min-h-[40px] hidden max-w-[280px] flex-1 items-center gap-2 !py-0 text-left lg:flex" onClick={onSearch} aria-label="Search">
          <Search size={17} className="text-soft" />
          <span className="text-soft flex-1 text-sm">Search everything</span>
          <span className="kbd">{isMac ? "⌘" : "Ctrl"}</span>
          <span className="kbd">K</span>
        </button>
        <button className="btn btn-ghost btn-icon lg:hidden" onClick={onSearch} aria-label="Search" data-tip="Search">
          <Search size={20} />
        </button>
        <button className="btn btn-ghost btn-icon relative" onClick={capture.open} aria-label={`Quick capture${s.captures.length ? `, ${s.captures.length} waiting` : ""}`} data-tip="Quick capture">
          <Lightbulb size={20} />
          {s.captures.length > 0 && <span className="badge-count capture-count">{s.captures.length > 9 ? "9+" : s.captures.length}</span>}
        </button>
        <NotificationCenter />
        <QuickAdd />
        <AppearanceShortcut />
      </div>
    </div>
  );
}
