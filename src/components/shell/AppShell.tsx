import { Suspense, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { isRecentAnnouncement } from "../../data/announcements";
import { markToasted, runRollover, runTaskRetention, useAppState } from "../../data/store";
import { todayISO } from "../../lib/date";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { useToast } from "../ui/Feedback";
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
import { OPEN_WHATS_NEW, useWhatsNew } from "./WhatsNew";

/** Opens the notification center from anywhere (e.g. the arrival message). */
export const OPEN_NOTIFICATIONS = "daydream:open-notifications";

/**
 * Bottom navigation on phones: Tasks, Money, Home, Plans, Journal. Home sits in the exact center
 * with two pages on each side. Adding things is the top bar's New button; Settings, quick capture
 * and notifications are in the top bar too.
 */
function MobileNav() {
  const loc = useLocation();
  const [home, tasks, money, plans, journal] = NAV_MAIN;
  const link = (n: NavItem) => (
    <NavLink key={n.to} to={n.to} end={n.to === "/"} className="mnav-item" aria-current={isNavActive(n.to, loc.pathname) ? "page" : undefined}>
      <n.icon size={21} strokeWidth={1.9} aria-hidden />
      <span className="mnav-label">{n.label}</span>
    </NavLink>
  );
  return (
    <nav className="mobile-nav glass-strong" aria-label="Main navigation">
      {[tasks, money, home, plans, journal].map(link)}
    </nav>
  );
}

/**
 * When the app opens, one gentle message for heads-ups that arrived since last time. When there
 * are none, the newest unread app update from the last two weeks gets its message instead, once
 * (remembered as shown like the heads-ups, under "news:<id>"), so there's never more than one.
 */
function ArrivalToasts() {
  const s = useAppState();
  const { unread } = useNotifications();
  const { published } = useWhatsNew();
  const toast = useToast();
  const nav = useNavigate();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const fresh = unread.filter((n) => !s.notifToasted[n.id]);
    if (!fresh.length) {
      const news = published.find((a) => !s.announcementRead[a.id] && !s.notifToasted[`news:${a.id}`] && isRecentAnnouncement(a));
      if (!news || !s.settings.arrivalToasts) return;
      const t = window.setTimeout(() => {
        toast({
          title: "New in MyLifeHub",
          body: news.title,
          tone: "info",
          duration: 7000,
          action: { label: "Read", onClick: () => window.dispatchEvent(new CustomEvent(OPEN_WHATS_NEW, { detail: news.id })) },
        });
        markToasted([`news:${news.id}`]);
      }, 1400);
      return () => window.clearTimeout(t);
    }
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
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-[var(--r-sm)] focus:bg-[var(--c-glass)] focus:px-3 focus:py-2">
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
