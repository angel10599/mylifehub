import { CalendarDays, ListTodo, PiggyBank, Plus, Wallet, type LucideIcon } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { markToasted, runRollover, runTaskRetention, useAppState } from "../../data/store";
import { todayISO } from "../../lib/date";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { useToast } from "../ui/Feedback";
import { useEditor, type EditorKind } from "../forms/EditorContext";
import { Modal } from "../ui/Overlay";
import { PageSkeleton } from "../ui/Skeleton";
import { Ambient } from "./Ambient";
import { NAV_MAIN, isNavActive, useNotifications, type NavItem } from "./nav";
import { AlarmManager } from "./AlarmManager";
import { ConnectionToasts } from "./Connection";
import { InstallNotice } from "./InstallApp";
import { CaptureProvider } from "./QuickCapture";
import { SearchPalette } from "./SearchPalette";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";

/** Opens the notification center from anywhere (e.g. the arrival message). */
export const OPEN_NOTIFICATIONS = "daydream:open-notifications";

/** The center button's sheet on phones: the four most common things to add. */
const QUICK_SHEET: { id: string; label: string; hint: string; icon: LucideIcon; kind: EditorKind }[] = [
  { id: "task", label: "Add Task", hint: "Something to do", icon: ListTodo, kind: "task" },
  { id: "event", label: "Add Event", hint: "Goes on your calendar", icon: CalendarDays, kind: "event" },
  { id: "expense", label: "Add Transaction", hint: "Record money you spent", icon: Wallet, kind: "expense" },
  { id: "savings", label: "Create Savings Jar", hint: "Start saving toward something", icon: PiggyBank, kind: "savings" },
];

/**
 * Bottom navigation on phones: Home, Calendar, [+], Tasks, Money. The + sits in the exact center
 * and opens the quick-add sheet. Plans, Journal, Settings, quick capture and notifications are in
 * the account menu (top right).
 */
function MobileNav() {
  const loc = useLocation();
  const edit = useEditor();
  const [add, setAdd] = useState(false);
  const [home, calendar, tasks, money] = NAV_MAIN;
  const link = (n: NavItem) => (
    <NavLink key={n.to} to={n.to} end={n.to === "/"} className="mnav-item" aria-current={isNavActive(n.to, loc.pathname) ? "page" : undefined}>
      <n.icon size={21} strokeWidth={1.9} aria-hidden />
      <span className="mnav-label">{n.label}</span>
    </NavLink>
  );
  return (
    <>
      <nav className="mobile-nav glass-strong" aria-label="Main navigation">
        {link(home)}
        {link(calendar)}
        <div className="mnav-center">
          <button type="button" className="mnav-add" aria-label="Add something new" aria-haspopup="dialog" aria-expanded={add} onClick={() => setAdd(true)}>
            <Plus size={26} strokeWidth={2.2} className={add ? "rotate-45 transition-transform duration-300" : "transition-transform duration-300"} />
          </button>
        </div>
        {link(tasks)}
        {link(money)}
      </nav>

      <Modal open={add} onClose={() => setAdd(false)} title="Quick add">
        <div className="grid grid-cols-2 gap-2.5 pb-2" role="menu" aria-label="Quick add">
          {QUICK_SHEET.map((q) => (
            <button
              key={q.id}
              type="button"
              role="menuitem"
              className="quick-sheet-item glass-soft"
              onClick={() => {
                setAdd(false);
                // After the sheet has closed, so the form gets the focus.
                window.setTimeout(() => edit(q.kind), 150);
              }}
            >
              <span className="quick-sheet-icon" aria-hidden>
                <q.icon size={20} />
              </span>
              <span className="text-[0.9rem] leading-tight font-semibold">{q.label}</span>
              <span className="text-soft text-[0.74rem] leading-snug">{q.hint}</span>
            </button>
          ))}
        </div>
      </Modal>
    </>
  );
}

/** When the app opens, one gentle message for heads-ups that arrived since last time. */
function ArrivalToasts() {
  const s = useAppState();
  const { unread } = useNotifications();
  const toast = useToast();
  const nav = useNavigate();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const fresh = unread.filter((n) => !s.notifToasted[n.id]);
    if (!fresh.length) return;
    if (!s.settings.arrivalToasts) {
      markToasted(fresh.map((n) => n.id));
      return;
    }
    const t = window.setTimeout(() => {
      const lead = fresh.find((n) => n.urgent) ?? fresh[0];
      toast({
        title: fresh.length === 1 ? lead.title : `${fresh.length} things need your attention`,
        body: fresh.length === 1 ? lead.body : `Including: ${lead.title}`,
        tone: "info",
        duration: 7000,
        action: { label: "View", onClick: () => (fresh.length === 1 ? nav(lead.link) : window.dispatchEvent(new Event(OPEN_NOTIFICATIONS))) },
      });
      markToasted(fresh.map((n) => n.id));
    }, 1400);
    return () => window.clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

export function AppShell() {
  const loc = useLocation();
  const [search, setSearch] = useState(false);

  // Keyboard: Ctrl/Cmd+K or "/" opens search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /input|textarea|select/i.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setSearch((o) => !o);
      } else if (e.key === "/" && !typing && !document.querySelector(".modal, .drawer")) {
        e.preventDefault();
        setSearch(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // When the day changes while the app is open, move recurring items forward
  useEffect(() => {
    let day = todayISO();
    const t = window.setInterval(() => {
      if (todayISO() !== day) {
        day = todayISO();
        runRollover();
      } else {
        // Completed tasks leave Completed History 30 days after completion, to the minute.
        runTaskRetention();
      }
    }, 60_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [loc.pathname]);

  return (
    <CaptureProvider>
      <Ambient />
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-[var(--c-glass)] focus:px-3 focus:py-2">
        Skip to content
      </a>
      <div className="app">
        <Sidebar />
        <div className="main">
          <Topbar onSearch={() => setSearch(true)} />
          <main id="main" className="content" tabIndex={-1}>
            {/* Keyed per page: a new boundary shows the page's skeleton right away while the page
                loads, even during a router transition (pages already loaded render instantly). */}
            {/* A page that fails (e.g. its code is gone after an update) shows a message with Reload
                here, and the sidebar keeps working. */}
            <ErrorBoundary variant="page" resetKey={loc.pathname}>
              <Suspense key={loc.pathname} fallback={<PageSkeleton path={loc.pathname} />}>
                <div className="page-enter">
                  <Outlet />
                </div>
              </Suspense>
            </ErrorBoundary>
          </main>
        </div>
      </div>
      <MobileNav />
      <SearchPalette open={search} onClose={() => setSearch(false)} />
      <ArrivalToasts />
      <ConnectionToasts />
      <InstallNotice />
      <AlarmManager />
    </CaptureProvider>
  );
}
