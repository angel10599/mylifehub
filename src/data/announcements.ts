import { AlertTriangle, LayoutTemplate, Sparkles, TrendingUp, type LucideIcon } from "lucide-react";
import { diffDays, todayISO } from "../lib/date";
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

/**
 * MyLifeHub's release notes: one entry per update that was published (released to the live app),
 * newest first, written for the people who use it. They ship with the app (they aren't stored in
 * anyone's account); which ones were read is saved per account (`announcementRead`).
 *
 * Add an entry here only for an update that is being published, dated the day it goes live.
 * Internal work (tests, refactors, tooling) doesn't get an entry.
 */
const RELEASE_NOTES: Announcement[] = [
  {
    id: "2026-12-14-money-months",
    title: "Each month has its own budget, and a monthly money summary",
    description:
      "A new month now starts fresh: spending starts again from zero and you choose that month's budget. At the start of each month you also get a short summary of the month before.",
    details: [
      {
        heading: "What's new",
        points: [
          "Each month has its own budget. When a new month begins, its spending starts again from zero and it starts without a budget, so you can pick an amount that fits that month. Earlier months keep their budgets and spending, and you can look back at any of them with the arrows in Money › Budget.",
          "Want the same budget every month? Turn on “Repeat my budget every month” (in Money › Budget › Edit budget, or in Settings). Or, when a month has no budget, tap “Use last month's budget”.",
          "At the start of each month you get a summary of the month before, in plain words: how much you spent, whether you stayed within your budget, where most of the money went, and how much you put into your savings jars. Tap it to open that month in Money › Budget.",
          "Your budget is now a limit: an expense that would take a month over its budget isn't saved. You'll see how much is left, and you can lower the amount or update that month's budget right there.",
        ],
      },
      {
        heading: "Also improved",
        points: [
          "Money's tabs are now Daily ledger, Budget and Savings jars, and New jar sits beside Log expense at the top of the page.",
          "Edit budget is a clear button next to the month, and you can plan next month's budget ahead of time.",
          "The “Today” marker on the budget bar shows today's date and moves on by itself, even if the app stays open overnight.",
        ],
      },
      {
        heading: "Good to know",
        points: [
          "Savings jars never reset: a new month only changes what counts as “this month”, not how much is in a jar.",
          "Don't want the monthly summary? Turn off “Monthly money summary” in Settings › Notifications.",
        ],
      },
    ],
    link: { to: "/money?item=budget", label: "Open Budget" },
    publishedAt: "2026-12-15",
    category: "feature",
    published: true,
    important: false,
    createdAt: "2026-12-15T00:00:00.000Z",
    updatedAt: "2026-12-15T00:00:00.000Z",
  },
  {
    id: "2026-12-14-money-tabs",
    title: "Money has three tabs, and savings jars moved to Money",
    description: "Money is now arranged in tabs along the top, like Tasks, and your savings jars live in Money instead of Plans.",
    details: [
      {
        heading: "What changed",
        points: [
          "Money has three tabs: All activity (every expense, bill payment and savings movement), Spending & budget, and Savings jars.",
          "Savings jars are now in Money, next to your spending. Plans keeps your goals and wishlist. Old links to a jar still open it, under Money › Savings jars.",
          "Bills are no longer shown on Money. Nothing was deleted: your bills and their payment history are in Tasks, with your other to-dos.",
          "There's one Log expense button, at the top of the page.",
        ],
      },
      {
        heading: "On phones",
        points: ["The tabs scroll sideways instead of squeezing onto two lines."],
      },
    ],
    link: { to: "/money", label: "Open Money" },
    publishedAt: "2026-12-14",
    category: "interface",
    published: true,
    important: false,
    createdAt: "2026-12-14T00:00:00.000Z",
    updatedAt: "2026-12-14T00:00:00.000Z",
  },
  {
    id: "2026-12-13-safer-saving",
    title: "Safer sign-in, saving and signing out",
    description: "Opening MyLifeHub in a second tab keeps you signed in, forms tell you when something is too long, and signing out makes sure your changes are saved first.",
    details: [
      {
        heading: "What's fixed",
        points: [
          "With “Remember me” on, opening MyLifeHub in another browser tab no longer signs you out of the first one.",
          "If a name, note or amount is too long or too large to save, the form now says so and what to change, instead of the change quietly not being saved.",
          "When you log out, your waiting changes are uploaded first. If something couldn't be saved, you're told before you leave, and can choose to stay signed in.",
        ],
      },
    ],
    publishedAt: "2026-12-13",
    category: "improvement",
    published: true,
    important: false,
    createdAt: "2026-12-13T00:00:00.000Z",
    updatedAt: "2026-12-13T00:00:00.000Z",
  },
  {
    id: "2026-12-13-money-redesign",
    title: "A cleaner Money page, steady bill dates and easier-to-read colours",
    description: "Money got a simpler layout, repeating bills keep their usual day, and buttons are easier to read on every theme.",
    details: [
      {
        heading: "What's new",
        points: [
          "A redesigned Money page, with your spending, history and savings jars laid out more simply.",
          "Repeating bills keep their day of the month: a bill due on the 15th stays on the 15th after you pay it.",
          "A savings jar you mark as reached (or reopen) stays that way.",
        ],
      },
      {
        heading: "Easier to read and tap",
        points: [
          "Filled buttons are readable on every theme, in light and dark mode.",
          "Buttons and controls are larger to tap on phones.",
        ],
      },
    ],
    publishedAt: "2026-12-13",
    category: "improvement",
    published: true,
    important: false,
    createdAt: "2026-12-13T00:00:00.000Z",
    updatedAt: "2026-12-13T00:00:00.000Z",
  },
  {
    id: "2026-12-12-tasks-events",
    title: "Tasks and Events in separate tabs, Journal previews and a tidier Plans",
    description: "Tasks has its own tab for events, Journal entries show a short preview, and Plans shows the latest items of each section.",
    details: [
      {
        heading: "Tasks",
        points: [
          "The Tasks page has two tabs: Tasks and Events. New task and New event sit at the top, in the same order.",
          "Event reminders and alarms open the event itself.",
          "A new task or event opens the tab where it's listed and highlights it.",
        ],
      },
      {
        heading: "Journal and Plans",
        points: [
          "Journal entries show the first few lines, with See more to read the rest. Your entries themselves are unchanged.",
          "Plans shows the two latest items of each section, each with See all for the full list.",
        ],
      },
    ],
    link: { to: "/tasks", label: "Open Tasks" },
    publishedAt: "2026-12-12",
    category: "interface",
    published: true,
    important: false,
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
  },
  {
    id: "2026-12-11-plans-journal",
    title: "Plans redesigned, and Journal entries coloured by mood",
    description: "Plans shows your goals as clear cards you can open with a tap, and each Journal entry takes the colour of the mood you picked.",
    details: [
      {
        heading: "What's new",
        points: [
          "Plans groups your items into tidy cards. Tap a goal card to open the goal.",
          "Update progress opens its own small window, where you move the slider or tick milestones, then Save (or Cancel to leave it as it was).",
          "Journal entries are coloured by the mood you chose, so you can see your weeks at a glance.",
        ],
      },
    ],
    link: { to: "/plans", label: "Open Plans" },
    publishedAt: "2026-12-11",
    category: "feature",
    published: true,
    important: false,
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
  },
  {
    id: "2026-12-11-five-pages",
    title: "Five pages, reminders inside Tasks, and centred pop-ups",
    description: "MyLifeHub now has five pages: Home, Tasks, Money, Plans and Journal. Your reminders became tasks, with nothing lost.",
    details: [
      {
        heading: "What changed",
        points: [
          "The pages are Home, Tasks, Money, Plans and Journal, on computers and phones. The Calendar page was removed; old Calendar links open Tasks.",
          "Reminders became tasks automatically, keeping their dates, times, repeats, alarms and notes, without duplicates.",
          "Pop-up windows open in the middle of the screen and scroll inside, and Quick capture is a pop-up too.",
          "Picking a time uses hour, minute and AM/PM lists instead of typing.",
        ],
      },
    ],
    publishedAt: "2026-12-11",
    category: "interface",
    published: true,
    important: false,
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
  },
];

/** The published release notes (a copy, so the list itself can't be changed by accident). */
export function defaultAnnouncements(): Announcement[] {
  return RELEASE_NOTES.map((a) => ({ ...a }));
}
