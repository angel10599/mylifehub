import type { ISODate } from "../lib/date";

export type Priority = "low" | "medium" | "high";
/**
 * How a task repeats. "weekdays" is Monday to Friday; "custom" follows the task's `repeatRule`.
 * "monthly" and "yearly" are no longer offered for new tasks but keep working for tasks that use them.
 */
export type Recurrence = "none" | "daily" | "weekly" | "weekdays" | "custom" | "monthly" | "yearly";

/** A custom repeat: every `every` days or weeks; for weeks, on the chosen weekdays; until an optional last date. */
export interface RepeatRule {
  every: number;
  unit: "day" | "week";
  /** Weekdays for unit "week": 0 = Sunday … 6 = Saturday. */
  days?: number[];
  /** Last date an occurrence may fall on (inclusive). */
  until?: ISODate;
}

export type AlarmPreset = "gentle" | "standard" | "persistent";
export type AlarmTone = "chime" | "musicbox" | "bells" | "droplet" | "sunbeam";
export type AlarmEventStatus = "upcoming" | "active" | "snoozed" | "missed" | "dismissed" | "completed" | "rescheduled";

export interface ReminderConfig {
  enabled: boolean;
  /** Advance reminders in minutes before the scheduled date/time (e.g. 7200 = 5d, 1440 = 1d, 60 = 1h, 10 = 10m). */
  minutesBefore: number[];
  preset: AlarmPreset;
  soundEnabled: boolean;
  sound: AlarmTone;
  volume: number; // 0..1
  snoozeMinutes: number;
  repeatAlarm: boolean;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  priority: Priority;
  dueDate?: ISODate;
  dueTime?: string; // "HH:MM"
  category: TaskCategory;
  recurring: Recurrence;
  /** The rule of a "custom" repeat (absent otherwise). */
  repeatRule?: RepeatRule;
  completed: boolean;
  completedAt?: string;
  createdAt: string;
  /** id of the next occurrence created when this recurring task was completed */
  spawnedId?: string;
  /**
   * Day of the month a monthly or yearly task repeats on, so a task due on the 31st returns
   * to the 31st after shorter months. Ignored once the due date is moved to another day.
   */
  anchorDay?: number;
  /**
   * For completed tasks saved without a completion time: when their 30 days in Completed
   * History started.
   */
  retainFrom?: string;
  reminder?: ReminderConfig;
}
export type TaskCategory = "personal" | "school" | "work" | "home" | "errands" | "health" | "other";

export type EventCategory = "personal" | "school" | "work" | "family" | "financial" | "shopping" | "appointment" | "other";
export interface CalendarEvent {
  id: string;
  title: string;
  date: ISODate;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
  category: EventCategory;
  location?: string;
  notes?: string;
  reminder?: ReminderConfig;
}

export type ReminderCategory =
  | "bill"
  | "sale"
  | "birthday"
  | "appointment"
  | "deadline"
  | "important"
  | "purchase"
  | "personal"
  | "savings";
export interface Reminder {
  id: string;
  title: string;
  date: ISODate;
  time?: string;
  category: ReminderCategory;
  /** days before `date` to show a heads-up (0 = on the day) */
  offsets: number[];
  customDates: ISODate[];
  repeat: "none" | "monthly" | "yearly";
  notes?: string;
  done: boolean;
  reminder?: ReminderConfig;
}

export interface SavingsEntry {
  id: string;
  date: ISODate;
  amount: number; // negative = withdrawal / correction
  note?: string;
}
export interface SavingsGoal {
  id: string;
  name: string;
  target: number;
  targetDate?: ISODate;
  description?: string;
  image?: string;
  color: string;
  icon: string;
  history: SavingsEntry[];
  achieved: boolean;
  createdAt: string;
}

export type BillCategory =
  | "electricity"
  | "water"
  | "internet"
  | "phone"
  | "rent"
  | "tuition"
  | "subscription"
  | "installment"
  | "other";
export interface BillPayment {
  id: string;
  paidOn: ISODate;
  amount: number;
  forDue: ISODate;
}
export interface Bill {
  id: string;
  name: string;
  amount: number;
  dueDate: ISODate;
  dueTime?: string;
  category: BillCategory;
  frequency: "once" | "weekly" | "monthly" | "quarterly" | "yearly";
  offsets: number[];
  notes?: string;
  paidAt?: ISODate;
  history: BillPayment[];
  reminder?: ReminderConfig;
}

export type ExpenseCategory = "food" | "transport" | "shopping" | "health" | "fun" | "home" | "school" | "other";
export interface Expense {
  id: string;
  title: string;
  amount: number;
  category: ExpenseCategory;
  date: ISODate;
  note?: string;
}

export type WishCategory = "electronics" | "clothing" | "beauty" | "home" | "school" | "hobbies" | "gifts" | "other";
export interface WishItem {
  id: string;
  name: string;
  image?: string;
  price: number;
  previousPrice?: number;
  link?: string;
  category: WishCategory;
  priority: Priority;
  plannedDate?: ISODate;
  savingsGoalId?: string;
  notes?: string;
  purchased: boolean;
  purchasedOn?: ISODate;
  /** expense logged when this item was marked purchased */
  expenseId?: string;
  createdAt: string;
}

export type GoalCategory = "personal" | "education" | "career" | "financial" | "health" | "travel" | "project";
export type GoalStatus = "planned" | "active" | "paused" | "archived" | "done";
export interface Milestone {
  id: string;
  title: string;
  done: boolean;
  doneOn?: ISODate;
  due?: ISODate;
}
export interface Goal {
  id: string;
  title: string;
  description?: string;
  category: GoalCategory;
  startDate: ISODate;
  targetDate?: ISODate;
  milestones: Milestone[];
  /** used only when there are no milestones */
  manualProgress: number;
  status: GoalStatus;
  image?: string;
  notes?: string;
  createdAt: string;
}

export type Mood = "radiant" | "happy" | "calm" | "tired" | "low" | "stressed";
export interface Note {
  id: string;
  kind: "note" | "journal";
  title: string;
  body: string;
  tags: string[];
  pinned: boolean;
  color: "lilac" | "mint" | "peach" | "sky" | "butter" | "rose";
  mood?: Mood;
  date: ISODate;
  createdAt: string;
  updatedAt: string;
}

export interface Capture {
  id: string;
  text: string;
  createdAt: string;
}

export type AnnouncementCategory = "feature" | "improvement" | "interface" | "notice";

export interface Announcement {
  id: string;
  title: string;
  /** One or two sentences: what changed, shown in the list. */
  description: string;
  /** The full note, shown when it's opened: what was added, improved or fixed, and how to use it. */
  details?: { heading: string; points: string[] }[];
  /** Where to try it. */
  link?: { to: string; label: string };
  publishedAt: ISODate;
  category: AnnouncementCategory;
  published: boolean;
  important: boolean;
  createdAt: string;
  updatedAt: string;
}

export type NotifKind = "reminder" | "bill" | "task" | "event" | "savings" | "wishlist";
export interface AppNotification {
  id: string;
  kind: NotifKind;
  title: string;
  body: string;
  /** ISO datetime used for sorting */
  at: string;
  link: string;
  urgent?: boolean;
  statusTag?: AlarmEventStatus;
  occKey?: string;
}

export interface AlarmInstanceState {
  key: string;
  status: AlarmEventStatus;
  snoozedUntil?: string;
  /** Whether the active snooze came from the main scheduled-time alarm vs an advance alarm */
  snoozedIsMain?: boolean;
  /** Trigger key currently ringing (`main`, `adv:<mins>`, `snooze:<n>`) so modals stay open smoothly */
  activeTriggerKey?: string;
  snoozeCount: number;
  firedTriggers: Record<string, true>;
  missedShown?: boolean;
  actedAt?: string;
}

export interface AlarmHistoryEntry {
  id: string;
  occKey: string;
  kind: "task" | "event" | "bill" | "reminder";
  refId: string;
  title: string;
  scheduledAt: string;
  status: AlarmEventStatus;
  message: string;
  at: string;
  link: string;
}

export interface AlarmSettings {
  enabled: boolean;
  soundEnabled: boolean;
  defaultTone: AlarmTone;
  volume: number;
  defaultPreset: AlarmPreset;
  defaultSnoozeMinutes: number;
  maxSnoozes: number; // 0 = unlimited
  autoDismissSeconds: number; // 0 = never auto-dismiss
  browserNotifications: boolean;
}

export type WidgetId = "greeting" | "tasks" | "money" | "savings" | "week" | "goals" | "wishlist" | "mood";

export type OnboardingReason = "budget" | "expenses-bills" | "savings" | "tasks" | "all";
export type OnboardingActivity =
  | "monthly-budget"
  | "daily-expenses"
  | "bills"
  | "savings-goals"
  | "subscriptions"
  | "all";
export type OnboardingReminderPref =
  | "bills-due"
  | "budget-limit"
  | "savings-contributions"
  | "tasks-deadlines"
  | "all"
  | "later";

export interface OnboardingProfile {
  completed: boolean;
  status: "in_progress" | "completed" | "skipped";
  currentStep: number;
  primaryGoal: OnboardingReason | null;
  monthlyIncome: number | null;
  incomeStatus: "entered" | "none" | "skipped" | null;
  monthlyBudget: number | null;
  budgetStatus: "entered" | "decide-later" | "skipped" | null;
  currency: string | null;
  trackedActivities: OnboardingActivity[];
  reminderPrefs: OnboardingReminderPref[];
  startedAt: string;
  completedAt: string | null;
  updatedAt: string;
}

export interface Settings {
  name: string;
  currency: string;
  /** the current month's budget (0 = not set); mirrors `monthlyBudgets` for this month */
  monthlyBudget: number;
  /** each month's own budget, keyed "YYYY-MM"; see data/budgets.ts */
  monthlyBudgets?: Record<string, number>;
  weekStart: 0 | 1;
  dueSoonDays: number;
  motion: "system" | "lively" | "calm" | "off";
  mode: "light" | "dark" | "system";
  sidebarCompact: boolean;
  dashboard: { order: WidgetId[]; hidden: WidgetId[] };
  quoteOffset: number;
  showCalendarExtras: boolean;
  /** which kinds of in-app notifications to show */
  notifPrefs: Record<NotifKind, boolean>;
  /** whether approaching/exceeded monthly budget limit alerts are enabled */
  budgetAlerts?: boolean;
  /**
   * Whether each new month starts with the previous month's budget. Off (or missing) means a new
   * month starts with no budget until the user sets one (or reuses last month's).
   */
  budgetRepeat?: boolean;
  /** Whether a summary of last month's money is shown at the start of each month (on when missing). */
  monthlyReport?: boolean;
  /** show a message on opening the app when new heads-ups arrived */
  arrivalToasts: boolean;
  alarms: AlarmSettings;
  stickerDecor: StickerDecorConfig;
}

export interface StickerDecorConfig {
  /** sticker ids in slot order; slot N has a fixed spot in the background */
  selected: string[];
  /** rotates which stickers "Surprise me" picks */
  seed: number;
}

export interface Palette {
  bg1: string;
  bg2: string;
  primary: string;
  secondary: string;
  glass: string;
  text: string;
  button: string;
  border: string;
  glow: string;
  grad1: string;
  grad2: string;
  grad3: string;
}

export type BackgroundStyle = "aurora" | "sky" | "mesh" | "petals" | "solid";
export type FontStyle = "dreamy" | "rounded" | "storybook" | "clean";

export interface ThemeStyle {
  glass: number; // 0.15 – 0.9 opacity of glass surfaces
  blur: number; // px
  radius: number; // px, base radius
  background: BackgroundStyle;
  font: FontStyle;
  ambient: number; // 0 – 1 strength of ambient glow
}

export interface Theme {
  id: string;
  name: string;
  palette: Palette;
  style: ThemeStyle;
  preset?: boolean;
}

export interface AppState {
  version: number;
  tasks: Task[];
  events: CalendarEvent[];
  reminders: Reminder[];
  savings: SavingsGoal[];
  bills: Bill[];
  expenses: Expense[];
  wishlist: WishItem[];
  goals: Goal[];
  notes: Note[];
  captures: Capture[];
  /** notifications created by user actions (e.g. savings milestones) */
  storedNotifs: AppNotification[];
  notifRead: Record<string, true>;
  notifCleared: Record<string, true>;
  notifToasted: Record<string, true>;
  announcements: Announcement[];
  announcementRead: Record<string, true>;
  alarmStates: Record<string, AlarmInstanceState>;
  alarmHistory: AlarmHistoryEntry[];
  settings: Settings;
  themes: { activeId: string; custom: Theme[] };
  lastOpened: string;
}

export type FileParentKind = "savings" | "wishlist" | "goals";

export interface UserFileRecord {
  id: string;
  name: string;
  mimeType: string;
  data: string;
  sizeBytes: number;
  parentKind: FileParentKind;
  parentId: string;
  createdAt: string;
  /** Server time the file was last written (from the file's `syncedAt`), when known. */
  syncedAtMs?: number;
}

export interface StorageQuotaState {
  usedBytes: number;
  limitBytes: number;
  fileCount: number;
  /** Bytes still held as unmigrated inline base64 because legacy account exceeded 5 MiB. */
  legacyOverflowBytes: number;
  /** What the stored files actually add up to (shown in the UI). */
  actualBytes: number;
  loaded: boolean;
  migrating: boolean;
}
