import { AlertTriangle, LayoutTemplate, Sparkles, TrendingUp, type LucideIcon } from "lucide-react";
import { addDays, diffDays, todayISO } from "../lib/date";
import type { Announcement, AnnouncementCategory } from "./types";

export const RECENT_ANNOUNCEMENT_DAYS = 14;

export const ANNOUNCEMENT_CATEGORIES: AnnouncementCategory[] = ["feature", "improvement", "interface", "notice"];

export const ANNOUNCEMENT_CATEGORY_META: Record<
  AnnouncementCategory,
  { label: string; shortLabel: string; color: string; icon: LucideIcon }
> = {
  feature: { label: "New feature", shortLabel: "Feature", color: "#9c7ff0", icon: Sparkles },
  improvement: { label: "Feature improvement", shortLabel: "Improvement", color: "#6ec5a7", icon: TrendingUp },
  interface: { label: "Interface update", shortLabel: "Interface", color: "#e598d8", icon: LayoutTemplate },
  notice: { label: "Important system notice", shortLabel: "Notice", color: "#e88496", icon: AlertTriangle },
};

/** Returns true when an announcement is published within the recent window (up to 14 days old). */
export function isRecentAnnouncement(a: Pick<Announcement, "published" | "publishedAt">, today = todayISO()): boolean {
  if (!a.published) return false;
  const age = diffDays(a.publishedAt, today);
  return age >= 0 && age <= RECENT_ANNOUNCEMENT_DAYS;
}

/** Sorts announcements newest publication date first, breaking ties with important notices first. */
export function sortAnnouncements(list: Announcement[]): Announcement[] {
  return [...list].sort((a, b) => {
    if (a.publishedAt !== b.publishedAt) return a.publishedAt > b.publishedAt ? -1 : 1;
    if (a.important !== b.important) return a.important ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function defaultAnnouncements(today = todayISO()): Announcement[] {
  const stamp = new Date().toISOString();
  return [
    {
      id: "ann-whats-new-bulletin",
      title: "What's New Bulletin in Navbar",
      description: "Stay up to date with new features, refinements, and system notices from the account menu in the top bar.",
      publishedAt: today,
      category: "feature",
      published: true,
      important: false,
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: "ann-logo-identity",
      title: "Unified MyLifeHub Visual Identity",
      description: "The MyLifeHub mascot logo now appears across the desktop sidebar, mobile header, and installable PWA icons.",
      publishedAt: addDays(today, -2),
      category: "interface",
      published: true,
      important: false,
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: "ann-local-backup-notice",
      title: "Local Storage & Backup Reminder",
      description: "Your data is stored locally in this browser. Export a JSON backup regularly in Settings → Data & backup.",
      publishedAt: addDays(today, -5),
      category: "notice",
      published: true,
      important: true,
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: "ann-alarms-snooze",
      title: "Smarter Task Alarms & Rescheduling",
      description: "Timed tasks and bills now support customizable alert tones, snooze limits, and quick rescheduling.",
      publishedAt: addDays(today, -18),
      category: "improvement",
      published: true,
      important: false,
      createdAt: stamp,
      updatedAt: stamp,
    },
  ];
}
