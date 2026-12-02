import { Ellipsis, Lightbulb, Plus } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { markToasted, runRollover, runTaskRetention, useAppState } from "../../data/store";
import { todayISO } from "../../lib/date";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { useToast } from "../ui/Feedback";
import { Modal } from "../ui/Overlay";
import { PageSkeleton } from "../ui/Skeleton";
import { Ambient } from "./Ambient";
import { ALL_NAV, NAV_MAIN, isNavActive, useNotifications } from "./nav";
import { AlarmManager } from "./AlarmManager";
import { ConnectionToasts } from "./Connection";
import { InstallNotice } from "./InstallApp";
import { CaptureProvider, useCapture } from "./QuickCapture";
import { SearchPalette } from "./SearchPalette";
import { Sidebar } from "./Sidebar";
import { QuickActionGrid, Topbar, useQuickAction } from "./Topbar";

/** Opens the notification center from anywhere (e.g. the arrival message). */
export const OPEN_NOTIFICATIONS = "daydream:open-notifications";

function MobileNav() {
  const s = useAppState();
  const loc = useLocation();
  const nav = useNavigate();
  const run = useQuickAction();
  const capture = useCapture();
  const [more, setMore] = useState(false);
  const [add, setAdd] = useState(false);
  // Home, Calendar, [+], Tasks, Money — everything else lives under More
  const primary = [NAV_MAIN[0], NAV_MAIN[1], NAV_MAIN[2], NAV_MAIN[3]];
  const moreActive = !primary.some((p) => isNavActive(p.to, loc.pathname));
  return (
    <>
      <nav className="mobile-nav glass-strong" aria-label="Main navigation">
        {primary.slice(0, 2).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === "/"} className="mnav-item" aria-current={isNavActive(n.to, loc.pathname) ? "page" : undefined}>
            <n.icon size={21} strokeWidth={1.9} />
            {n.label}
          </NavLink>
        ))}
        <button className="mnav-add" aria-label="Add something new" onClick={() => setAdd(true)}>
          <Plus size={26} />
        </button>
        {primary.slice(2).map((n) => (
          <NavLink key={n.to} to={n.to} className="mnav-item" aria-current={isNavActive(n.to, loc.pathname) ? "page" : undefined}>
            <n.icon size={21} strokeWidth={1.9} />
            {n.label}
          </NavLink>
        ))}
        <button className="mnav-item" aria-current={moreActive ? "page" : undefined} onClick={() => setMore(true)} aria-label="More pages">
          <Ellipsis size={21} />
          More
        </button>
      </nav>

      <Modal open={more} onClose={() => setMore(false)} title="Go to">
        <div className="grid grid-cols-3 gap-2 pb-2">
          {ALL_NAV.map((n) => (
            <button
              key={n.to}
              className="glass-soft flex flex-col items-center gap-1.5 !rounded-[var(--r-md)] px-1 py-3.5 text-center text-[0.82rem] font-medium transition-transform active:scale-95"
              style={isNavActive(n.to, loc.pathname) ? { background: "var(--tint)", borderColor: "color-mix(in srgb, var(--c-primary) 40%, transparent)" } : undefined}
              aria-current={isNavActive(n.to, loc.pathname) ? "page" : undefined}
              onClick={() => {
                setMore(false);
                nav(n.to);
              }}
            >
              <n.icon size={22} className="text-primary" />
              {n.label}
            </button>
          ))}
          <button
            className="glass-soft flex flex-col items-center gap-1.5 !rounded-[var(--r-md)] px-1 py-3.5 text-center text-[0.82rem] font-medium transition-transform active:scale-95"
            onClick={() => {
              setMore(false);
              window.setTimeout(capture.open, 150);
            }}
          >
            <Lightbulb size={22} className="text-primary" />
            Quick capture{s.captures.length ? ` · ${s.captures.length}` : ""}
          </button>
        </div>
      </Modal>

      <Modal open={add} onClose={() => setAdd(false)} title="Add something">
        <div className="pb-2" role="menu">
          <QuickActionGrid
            onPick={(a) => {
              setAdd(false);
              window.setTimeout(() => run(a), 150);
            }}
          />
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
