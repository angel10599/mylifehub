import {
  Bell,
  BellRing,
  CalendarDays,
  CheckCheck,
  CloudOff,
  Download,
  HandCoins,
  Heart,
  Lightbulb,
  ListTodo,
  Loader2,
  LogOut,
  Megaphone,
  NotebookPen,
  PenLine,
  PiggyBank,
  Plus,
  ReceiptText,
  Search,
  Settings,
  Target,
  Trash,
  UserRound,
  Wallet,
  WifiOff,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import { useConfirmedLogout } from "../../auth/useConfirmedLogout";
import { ALARM_STATUS_META } from "../../data/alarms";
import { clearAlarmHistory, clearNotifs, markNotifRead, useAppState, useSyncStatus } from "../../data/store";
import type { AppNotification, NotifKind } from "../../data/types";
import { todayISO } from "../../lib/date";
import { cx } from "../../lib/format";
import { useOnline } from "../../lib/network";
import "../../styles/navbar.css";
import { useEditor, type EditorKind } from "../forms/EditorContext";
import { Segmented } from "../ui/Controls";
import { useConfirm, useToast } from "../ui/Feedback";
import { EmptyState } from "../ui/Misc";
import { Popover } from "../ui/Overlay";
import { OFFLINE_MESSAGE } from "./Connection";
import { INSTALL_LABEL, useInstallMyLifeHub } from "./InstallApp";
import { pageTitle, useNotifications, usePhoneLayout } from "./nav";
import { useCapture } from "./QuickCapture";
import { OPEN_WHATS_NEW, useWhatsNew, WhatsNewPopover } from "./WhatsNew";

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
      { id: "task", kind: "task", label: "Task", icon: ListTodo, hint: "To-dos, dates and alarms" },
      { id: "event", kind: "event", label: "Event", icon: CalendarDays, hint: "Something happening at a time" },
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
          <p className="text-soft mb-1 px-1 text-caption font-semibold">{g.label}</p>
          <div className={cx("grid gap-1", columns === 3 ? "grid-cols-3" : "grid-cols-2")}>
            {g.items.map((q) => (
              <button key={q.id} role="menuitem" className="menu-item !flex-col !items-start !gap-1 !py-2" onClick={() => onPick(q)}>
                <q.icon size={17} className="text-primary" />
                <span className="text-body-sm leading-tight font-medium">{q.label}</span>
                <span className="text-soft text-micro leading-tight">{q.hint}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** "+ New" on wide screens, a round "+" on phones. */
function QuickAdd() {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const run = useQuickAction();
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="nav-new"
        aria-label="New"
        aria-expanded={open}
        aria-haspopup="menu"
        data-tip="New"
        data-tip-side="bottom"
        onClick={() => setOpen((o) => !o)}
      >
        <Plus size={18} className={cx("flex-none transition-transform duration-[var(--t-med)]", open && "rotate-45")} />
        <span className="nav-new-label">New</span>
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} align="end" width={Math.min(372, window.innerWidth - 16)} label="Quick add">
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

/** Count badge for a navbar icon: hidden at 0, "9+" past 9, pink when something is urgent. */
function NavBadge({ count, urgent, inline }: { count: number; urgent?: boolean; inline?: boolean }) {
  if (count <= 0) return null;
  return (
    <span className={cx("nav-badge", inline && "is-inline")} data-urgent={urgent ? "true" : undefined} aria-hidden>
      {count > 9 ? "9+" : count}
    </span>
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

/** Time-based heads-ups. Everything else (savings, wishlist) reads as a message. */
const REMINDER_KINDS: ReadonlySet<NotifKind> = new Set<NotifKind>(["reminder", "bill", "task", "event"]);
const isReminder = (n: AppNotification) => REMINDER_KINDS.has(n.kind);

type BellTab = "all" | "messages" | "reminders";

const ROW = "list-row group relative flex items-start gap-3 rounded-[var(--r-sm)] px-2.5 py-2.5";
const ROW_ICON = "mt-0.5 grid size-9 flex-none place-items-center rounded-[var(--r-xs)]";
const ROW_TIME = "text-soft min-w-[4.25rem] flex-none text-right text-caption whitespace-nowrap";

export function NotificationRow({ n, read, onOpen, onClear }: { n: AppNotification; read: boolean; onOpen: () => void; onClear: () => void }) {
  const Icon = NOTIF_ICON[n.kind];
  const st = n.statusTag ? ALARM_STATUS_META[n.statusTag] : null;
  return (
    <li className={ROW}>
      <span className={cx(ROW_ICON, n.urgent ? "bg-[color-mix(in_srgb,var(--c-danger)_14%,transparent)] text-danger" : "bg-[var(--tint)] text-primary")}>
        <Icon size={17} />
      </span>
      <button className="min-w-0 flex-1 text-left" onClick={onOpen}>
        <span className="flex items-baseline gap-2">
          <span className={cx("min-w-0 flex-1 text-body-sm leading-snug", !read && "font-semibold")}>
            {n.title}
            {!read && <span className="sr-only"> (unread)</span>}
          </span>
          <time dateTime={n.at} className={cx(ROW_TIME, "transition-opacity md:group-focus-within:opacity-0 md:group-hover:opacity-0")}>
            {!read && <span className="dot mr-1.5 inline-block align-middle" aria-hidden style={{ ["--tag" as string]: "var(--nav-accent)" }} />}
            {timeAgo(n.at)}
          </time>
        </span>
        {(st || n.body) && (
          <span className="text-soft mt-0.5 block text-small leading-snug">
            {st && (
              <span className="tag mr-1.5 !py-0 !text-micro" style={{ ["--tag" as string]: st.color }}>
                {st.label}
              </span>
            )}
            {n.body}
          </span>
        )}
      </button>
      <div className="flex flex-none transition-opacity md:absolute md:top-1.5 md:right-1.5 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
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

/** One message row for brain-dump notes still waiting to be sorted. */
function CaptureRow({ count, at, onOpen }: { count: number; at: string; onOpen: () => void }) {
  return (
    <li className={ROW}>
      <span className={cx(ROW_ICON, "bg-[var(--tint)] text-primary")}>
        <Lightbulb size={17} />
      </span>
      <button className="min-w-0 flex-1 text-left" onClick={onOpen}>
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 text-body-sm leading-snug font-semibold">
            {count === 1 ? "1 note is waiting in your brain dump" : `${count} notes are waiting in your brain dump`}
          </span>
          <time dateTime={at} className={ROW_TIME}>
            {timeAgo(at)}
          </time>
        </span>
        <span className="text-soft mt-0.5 block text-small leading-snug">Sort them into tasks, events or notes.</span>
      </button>
    </li>
  );
}

const EMPTY: Record<BellTab, { title: string; body: string }> = {
  all: { title: "Nothing here", body: "Reminders, due bills, milestones and brain-dump notes show up here." },
  messages: { title: "No messages", body: "Savings milestones, wishlist dates and brain-dump notes show up here." },
  reminders: { title: "No reminders", body: "Due tasks, bills and events show up here." },
};

function NotificationCenter() {
  const s = useAppState();
  const capture = useCapture();
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<BellTab>("all");
  const { list, unread, isRead } = useNotifications();
  const nav = useNavigate();
  const confirm = useConfirm();

  const messages = useMemo(() => list.filter((n) => !isReminder(n)), [list]);
  const reminders = useMemo(() => list.filter(isReminder), [list]);
  const waiting = s.captures.length;
  const latestCapture = useMemo(() => s.captures.reduce((a, c) => (c.createdAt > a ? c.createdAt : a), ""), [s.captures]);

  // One badge for both: unread notifications plus brain-dump notes waiting to be sorted
  const unreadMessages = unread.filter((n) => !isReminder(n)).length + waiting;
  const unreadReminders = unread.filter(isReminder).length;
  const total = unreadMessages + unreadReminders;
  const urgent = unread.some((n) => n.urgent);

  const shown = tab === "all" ? list : tab === "messages" ? messages : reminders;
  const showCaptures = waiting > 0 && tab !== "reminders";

  // Other parts of the app (like the arrival message) can open this panel
  useEffect(() => {
    const openIt = () => setOpen(true);
    window.addEventListener(OPEN_NOTIFICATIONS, openIt);
    return () => window.removeEventListener(OPEN_NOTIFICATIONS, openIt);
  }, []);

  const tabLabel = (label: string, count: number) => (
    <span className="inline-flex items-center gap-1.5">
      {label}
      {count > 0 && <span className="text-caption font-semibold opacity-60">{count > 9 ? "9+" : count}</span>}
    </span>
  );

  return (
    <>
      <button
        ref={ref}
        type="button"
        className="nav-btn"
        aria-label={`Notifications${total ? `, ${total} new` : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-tip="Notifications"
        data-tip-side="bottom"
        onClick={() => setOpen((o) => !o)}
      >
        <Bell size={20} />
        <NavBadge count={total} urgent={urgent} />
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
          <div className="px-4 pb-2">
            <Segmented<BellTab>
              value={tab}
              onChange={setTab}
              ariaLabel="Show"
              className="w-full [&>button]:flex-1"
              options={[
                { value: "all", label: tabLabel("All", total) },
                { value: "messages", label: tabLabel("Messages", unreadMessages) },
                { value: "reminders", label: tabLabel("Reminders", unreadReminders) },
              ]}
            />
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {showCaptures && (
              <CaptureRow
                count={waiting}
                at={latestCapture}
                onOpen={() => {
                  setOpen(false);
                  capture.open();
                }}
              />
            )}
            {shown.map((n) => (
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
            ))}
            {!showCaptures && shown.length === 0 && <EmptyState art="envelope" compact title={EMPTY[tab].title} body={EMPTY[tab].body} />}
          </ul>
          <div className="flex items-center justify-between gap-2 border-t border-[var(--line)] px-3 py-2">
            <button
              className="btn btn-ghost btn-sm"
              disabled={!list.length}
              onClick={async () => {
                if (await confirm({ title: "Are you sure you want to clear all notifications?", body: "Past alarm history will be cleared, and derived reminders will return only if still active.", confirmLabel: "Clear All" })) {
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
/* Account menu: What's new, Install (when offered), Settings, Log out. */
/* On phones it also holds the pages that aren't in the bottom bar.     */
/* ------------------------------------------------------------------ */

interface AccountItem {
  id: string;
  label: string;
  icon: LucideIcon;
  onSelect?: () => void;
  count?: number;
  urgent?: boolean;
  disabled?: boolean;
  hint?: string;
  /** Starts a new group (a line above it). */
  groupStart?: boolean;
}

function AccountMenu() {
  const s = useAppState();
  const { user } = useAuth();
  const confirmedLogout = useConfirmedLogout();
  const nav = useNavigate();
  const toast = useToast();
  const ref = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [news, setNews] = useState(false);
  const [newsId, setNewsId] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  // "Read" on the new-update message opens the bulletin at that update
  useEffect(() => {
    const onOpen = (e: Event) => {
      setOpen(false);
      setNewsId(typeof (e as CustomEvent).detail === "string" ? (e as CustomEvent).detail : null);
      setNews(true);
    };
    window.addEventListener(OPEN_WHATS_NEW, onOpen);
    return () => window.removeEventListener(OPEN_WHATS_NEW, onOpen);
  }, []);
  const { unreadIds, importantUnread } = useWhatsNew();
  const name = (s.settings.name.trim() || user?.displayName?.trim() || "").trim();
  const initial = name ? [...name][0].toUpperCase() : user?.email?.[0]?.toUpperCase() ?? "";

  const [signingOut, setSigningOut] = useState(false);
  const handleLogout = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      // The "Signed out" message (what was actually saved) comes from confirmedLogout.
      if (!(await confirmedLogout())) return;
      nav("/login", { replace: true });
    } catch {
      toast({ title: "Couldn't sign out", body: "Please try again.", tone: "error" });
    } finally {
      setSigningOut(false);
    }
  };

  const installApp = useInstallMyLifeHub();
  const phone = usePhoneLayout();
  const capture = useCapture();
  const { unread } = useNotifications();
  // After the menu has closed, so the panel that opens next gets the focus.
  const afterClose = (fn: () => void) => () => window.setTimeout(fn, 80);

  // The bottom bar on phones has the five pages; the rest is here.
  const phonePages: AccountItem[] = phone
    ? [
        { id: "profile", label: "Profile", hint: "Name, currency, budget", icon: UserRound, onSelect: () => nav("/settings?section=general") },
        { id: "capture", label: "Quick capture", icon: Lightbulb, count: s.captures.length, onSelect: afterClose(capture.open) },
        { id: "notifications", label: "Notifications", icon: Bell, count: unread.length, onSelect: afterClose(() => window.dispatchEvent(new Event(OPEN_NOTIFICATIONS))) },
      ]
    : [];

  const items: AccountItem[] = [
    ...phonePages,
    { id: "news", groupStart: phone, label: "What's new", icon: Megaphone, count: unreadIds.length, urgent: importantUnread, onSelect: () => (setNewsId(null), setNews(true)) },
    ...(installApp.offered ? [{ id: "install", label: INSTALL_LABEL, icon: Download, onSelect: () => void installApp.install() }] : []),
    { id: "settings", label: "Settings", icon: Settings, onSelect: () => nav("/settings") },
    { id: "logout", label: signingOut ? "Signing out..." : "Log out", icon: signingOut ? Loader2 : LogOut, disabled: signingOut, onSelect: () => void handleLogout() },
  ];

  /** Next enabled item from `from` in direction `dir`, wrapping around. */
  const step = (from: number, dir: 1 | -1) => {
    for (let k = 1; k <= items.length; k++) {
      const i = (from + dir * k + items.length) % items.length;
      if (!items[i].disabled) return i;
    }
    return from;
  };

  useEffect(() => {
    if (!open) return;
    setActive(0);
    const t = window.setTimeout(() => listRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  const choose = (it: AccountItem) => {
    if (it.disabled) return;
    setOpen(false);
    it.onSelect?.();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => step(a, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => step(a, -1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (items[active]) choose(items[active]);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  const avatar = (
    <span className="nav-avatar-circle">
      {user?.photoURL ? (
        <img src={user.photoURL} alt="" className="size-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        initial || <UserRound size={18} />
      )}
    </span>
  );

  return (
    <>
      <button
        ref={ref}
        type="button"
        className="nav-avatar"
        aria-label={`Account menu${unreadIds.length ? `, ${unreadIds.length} unread update${unreadIds.length === 1 ? "" : "s"}` : ""}`}
        aria-haspopup="menu"
        aria-expanded={open || news}
        data-tip="Account menu"
        data-tip-side="bottom"
        onClick={() => {
          if (news) setNews(false);
          else setOpen((o) => !o);
        }}
      >
        {avatar}
        <NavBadge count={unreadIds.length} urgent={importantUnread} />
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} align="end" width={248} label="Account menu">
        <div className="flex items-center gap-3 px-3.5 pt-3.5 pb-2.5">
          {avatar}
          <div className="min-w-0">
            <p className="truncate text-body font-semibold">{name || "Welcome"}</p>
            <p className="text-soft truncate text-xs">{user?.email || "Synced with your account"}</p>
          </div>
        </div>
        <div ref={listRef} role="menu" aria-label="Account" tabIndex={-1} onKeyDown={onKey} className="border-t border-[var(--line)] p-1.5 outline-none">
          {items.map((it, i) => [
            it.groupStart ? <div key={`${it.id}-line`} role="separator" className="mx-1.5 my-1 border-t border-[var(--line)]" /> : null,
            <button
              key={it.id}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-disabled={it.disabled || undefined}
              data-active={i === active && !it.disabled}
              className="menu-item"
              onMouseEnter={() => !it.disabled && setActive(i)}
              onClick={() => choose(it)}
            >
              <it.icon size={16} className="flex-none opacity-75" />
              <span className="min-w-0 flex-1">
                {it.label}
                {it.hint && <span className="text-soft block text-xs font-normal">{it.hint}</span>}
              </span>
              {it.count !== undefined && <NavBadge count={it.count} urgent={it.urgent} inline />}
              {it.count ? <span className="sr-only">{`, ${it.count} unread`}</span> : null}
            </button>,
          ])}
        </div>
      </Popover>
      <WhatsNewPopover anchor={ref} open={news} openId={newsId} onClose={() => setNews(false)} />
      {installApp.dialog}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The bar                                                             */
/* ------------------------------------------------------------------ */

/**
 * Small inline cloud-sync indicator next to the page title: "Offline" without a connection,
 * "Saving..." while edits are being uploaded, and a clear "Not synced" note if an upload failed.
 * Nothing is shown when everything is saved. To avoid flicker it appears only if an upload takes
 * more than a moment, and once shown it stays briefly (it never delays or blocks anything).
 */
function SyncIndicator() {
  const { saving, error } = useSyncStatus();
  const online = useOnline();
  const [showSaving, setShowSaving] = useState(false);
  const shownAt = useRef(0);
  useEffect(() => {
    if (saving) {
      if (showSaving) return;
      const t = window.setTimeout(() => {
        shownAt.current = Date.now();
        setShowSaving(true);
      }, 300);
      return () => window.clearTimeout(t);
    }
    if (!showSaving) return;
    const t = window.setTimeout(() => setShowSaving(false), Math.max(0, 700 - (Date.now() - shownAt.current)));
    return () => window.clearTimeout(t);
  }, [saving, showSaving]);

  if (!online) {
    return (
      <span className="nav-sync is-error" role="status" title={OFFLINE_MESSAGE} data-tip={OFFLINE_MESSAGE} data-tip-side="bottom">
        <WifiOff size={13} aria-hidden /> Offline
      </span>
    );
  }
  if (error) {
    return (
      <span className="nav-sync is-error" role="status" title={error} data-tip={error} data-tip-side="bottom">
        <CloudOff size={13} aria-hidden /> Not synced
      </span>
    );
  }
  if (!showSaving) return null;
  return (
    <span className="nav-sync" role="status">
      <Loader2 size={13} className="animate-spin" aria-hidden /> Saving...
    </span>
  );
}

export function Topbar({ onSearch }: { onSearch: () => void }) {
  const loc = useLocation();
  const title = pageTitle(loc.pathname);
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <div className="topbar">
      <header className="navbar">
        <div className="nav-brand">
          <p className="nav-title">{title}</p>
          <SyncIndicator />
        </div>
        <button type="button" className="nav-search" onClick={onSearch} aria-label="Search" aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"}>
          <Search size={17} className="flex-none" />
          <span className="truncate">Search ({isMac ? "⌘K" : "Ctrl K"})</span>
        </button>
        <div className="nav-actions">
          <button type="button" className="nav-btn nav-search-icon" onClick={onSearch} aria-label="Search" data-tip="Search" data-tip-side="bottom">
            <Search size={20} />
          </button>
          <NotificationCenter />
          <QuickAdd />
          <AccountMenu />
        </div>
      </header>
    </div>
  );
}
