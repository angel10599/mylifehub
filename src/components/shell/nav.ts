import {
  BellRing,
  CalendarDays,
  Database,
  Heart,
  House,
  LayoutGrid,
  ListTodo,
  NotebookPen,
  Palette,
  PiggyBank,
  ReceiptText,
  Settings,
  Sparkles,
  Target,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { deriveNotifications } from "../../data/selectors";
import { useAppState } from "../../data/store";
import type { NotifKind } from "../../data/types";
import { todayISO } from "../../lib/date";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

/** The main navigation: six places plus Settings. */
export const NAV_MAIN: NavItem[] = [
  { to: "/", label: "Home", icon: House },
  { to: "/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/tasks", label: "Tasks", icon: ListTodo },
  { to: "/money", label: "Money", icon: Wallet },
  { to: "/plans", label: "Plans", icon: Sparkles },
  { to: "/journal", label: "Journal", icon: NotebookPen },
];
export const NAV_SETTINGS: NavItem = { to: "/settings", label: "Settings", icon: Settings };
export const ALL_NAV = [...NAV_MAIN, NAV_SETTINGS];

/** Every tab and section, so search can jump straight to it. */
export const DESTINATIONS: (NavItem & { keywords?: string })[] = [
  ...ALL_NAV,
  { to: "/calendar?view=reminders", label: "Calendar › Reminders", icon: BellRing, keywords: "heads-up birthday sale" },
  { to: "/tasks?tab=upcoming", label: "Tasks › Upcoming", icon: CalendarDays, keywords: "agenda schedule list upcoming deadlines" },
  { to: "/money?tab=bills", label: "Money › Bills", icon: ReceiptText, keywords: "payments due" },
  { to: "/money?tab=spending", label: "Money › Spending & budget", icon: Wallet, keywords: "expenses budget breakdown" },
  { to: "/money?tab=history", label: "Money › History", icon: Wallet, keywords: "payments transactions activity" },
  { to: "/plans?tab=goals", label: "Plans › Goals", icon: Target, keywords: "milestones" },
  { to: "/plans?tab=savings", label: "Plans › Savings", icon: PiggyBank, keywords: "jars" },
  { to: "/plans?tab=wishlist", label: "Plans › Wishlist", icon: Heart, keywords: "buy shopping" },
  { to: "/journal?tab=notes", label: "Journal › Notes", icon: NotebookPen, keywords: "lists" },
  { to: "/settings?section=appearance", label: "Settings › Appearance", icon: Palette, keywords: "theme studio colors dark mode fonts" },
  { to: "/settings?section=layout", label: "Settings › Layout", icon: LayoutGrid, keywords: "home widgets sidebar" },
  { to: "/settings?section=notifications", label: "Settings › Notifications", icon: BellRing, keywords: "alerts heads-up" },
  { to: "/settings?section=data", label: "Settings › Data & backup", icon: Database, keywords: "export import restore reset" },
];

export function isNavActive(to: string, pathname: string) {
  return to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(to + "/");
}

export function pageTitle(path: string) {
  return ALL_NAV.find((n) => isNavActive(n.to, path))?.label ?? "MyLifeHub";
}

export const NOTIF_KIND_LABEL: Record<NotifKind, string> = {
  reminder: "Reminders",
  bill: "Bills",
  task: "Tasks",
  event: "Events",
  savings: "Savings",
  wishlist: "Wishlist",
};

export function useNotifications() {
  const s = useAppState();
  const today = todayISO();
  return useMemo(() => {
    const list = deriveNotifications(s, today);
    const unread = list.filter((n) => !s.notifRead[n.id]);
    return { list, unread, isRead: (id: string) => !!s.notifRead[id] };
  }, [s, today]);
}

/** The phone layout (bottom navigation instead of the sidebar); matches the CSS breakpoint. */
export const PHONE_LAYOUT = "(max-width: 767px)";

/** Whether the phone layout is showing; follows rotation and window resizing. */
export function usePhoneLayout() {
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(PHONE_LAYOUT).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(PHONE_LAYOUT);
    if (!mq) return;
    const update = () => setPhone(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return phone;
}
