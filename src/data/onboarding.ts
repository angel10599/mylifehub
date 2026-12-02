import { DEFAULT_WIDGETS } from "./mock";
import type {
  OnboardingActivity,
  OnboardingProfile,
  OnboardingReason,
  OnboardingReminderPref,
  Settings,
  WidgetId,
} from "./types";

const ONBOARDING_DRAFT_PREFIX = "mylifehub:onboarding:";

export const ONBOARDING_REASONS: Array<{
  id: OnboardingReason;
  label: string;
  hint: string;
}> = [
  { id: "budget", label: "Manage my monthly budget", hint: "Keep monthly spending within a comfortable target." },
  { id: "expenses-bills", label: "Track expenses and bills", hint: "Stay on top of due dates and daily spending." },
  { id: "savings", label: "Save money for specific goals", hint: "Build savings jars for trips, gifts, or milestones." },
  { id: "tasks", label: "Organize tasks and daily responsibilities", hint: "Focus on routines, deadlines, and weekly schedules." },
  { id: "all", label: "All of the above", hint: "A balanced workspace for money, goals, and daily life." },
];

export const ONBOARDING_ACTIVITIES: Array<{
  id: OnboardingActivity;
  label: string;
  hint: string;
}> = [
  { id: "monthly-budget", label: "Monthly budget", hint: "Track how much room you have left this month." },
  { id: "daily-expenses", label: "Daily expenses", hint: "Log food, transport, shopping, and everyday spends." },
  { id: "bills", label: "Bills and recurring payments", hint: "Keep utilities, rent, and installments organized." },
  { id: "savings-goals", label: "Savings goals", hint: "Follow progress across your dedicated savings jars." },
  { id: "subscriptions", label: "Subscriptions", hint: "Monitor repeating memberships and renewals." },
  { id: "all", label: "All of the above", hint: "Include every financial tracker in your workspace." },
];

export const ONBOARDING_REMINDERS: Array<{
  id: OnboardingReminderPref;
  label: string;
  hint: string;
}> = [
  { id: "bills-due", label: "Before bills are due", hint: "Get a heads-up before upcoming bill deadlines." },
  { id: "budget-limit", label: "When approaching my budget limit", hint: "Gentle alerts at 80% and over your monthly target." },
  { id: "savings-contributions", label: "For savings contributions", hint: "Milestone encouragement and target-date reminders." },
  { id: "tasks-deadlines", label: "For upcoming tasks and deadlines", hint: "Daily task alerts and scheduled deadline heads-ups." },
  { id: "all", label: "All reminders", hint: "Turn on bills, budget limits, savings, and task alerts." },
  { id: "later", label: "Customize later", hint: "Keep your current alert defaults and adjust in Settings anytime." },
];

const VALID_REASONS = new Set<string>(ONBOARDING_REASONS.map((r) => r.id));
const VALID_ACTIVITIES = new Set<string>(ONBOARDING_ACTIVITIES.map((a) => a.id));
const VALID_REMINDERS = new Set<string>(ONBOARDING_REMINDERS.map((r) => r.id));

/** Creates a blank onboarding profile without assuming financial amounts. */
export function createInitialOnboardingProfile(seedCurrency: string | null = null): OnboardingProfile {
  const now = new Date().toISOString();
  return {
    completed: false,
    status: "in_progress",
    currentStep: 0,
    primaryGoal: null,
    monthlyIncome: null,
    incomeStatus: null,
    monthlyBudget: null,
    budgetStatus: null,
    currency: seedCurrency,
    trackedActivities: [],
    reminderPrefs: [],
    startedAt: now,
    completedAt: null,
    updatedAt: now,
  };
}

/** Validates and normalizes an onboarding payload read from local cache or Firestore. */
export function normalizeOnboardingProfile(raw: unknown): OnboardingProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const now = new Date().toISOString();

  const status = r.status === "completed" || r.status === "skipped" || r.status === "in_progress"
    ? r.status
    : r.completed === true
      ? "completed"
      : "in_progress";

  const stepNum = typeof r.currentStep === "number" && Number.isFinite(r.currentStep)
    ? Math.max(0, Math.min(4, Math.trunc(r.currentStep)))
    : 0;

  const primaryGoal = typeof r.primaryGoal === "string" && VALID_REASONS.has(r.primaryGoal)
    ? (r.primaryGoal as OnboardingReason)
    : null;

  const monthlyIncome = typeof r.monthlyIncome === "number" && Number.isFinite(r.monthlyIncome) && r.monthlyIncome >= 0
    ? r.monthlyIncome
    : null;

  const incomeStatus = r.incomeStatus === "entered" || r.incomeStatus === "none" || r.incomeStatus === "skipped"
    ? r.incomeStatus
    : null;

  const monthlyBudget = typeof r.monthlyBudget === "number" && Number.isFinite(r.monthlyBudget) && r.monthlyBudget >= 0
    ? r.monthlyBudget
    : null;

  const budgetStatus = r.budgetStatus === "entered" || r.budgetStatus === "decide-later" || r.budgetStatus === "skipped"
    ? r.budgetStatus
    : null;

  const currency = typeof r.currency === "string" && r.currency.trim().length > 0
    ? r.currency.trim().slice(0, 10)
    : null;

  const trackedActivities = Array.isArray(r.trackedActivities)
    ? [...new Set(r.trackedActivities.filter((x): x is OnboardingActivity => typeof x === "string" && VALID_ACTIVITIES.has(x)))]
    : [];

  const reminderPrefs = Array.isArray(r.reminderPrefs)
    ? [...new Set(r.reminderPrefs.filter((x): x is OnboardingReminderPref => typeof x === "string" && VALID_REMINDERS.has(x)))]
    : [];

  return {
    completed: Boolean(r.completed) || status === "completed" || status === "skipped",
    status,
    currentStep: stepNum,
    primaryGoal,
    monthlyIncome,
    incomeStatus,
    monthlyBudget,
    budgetStatus,
    currency,
    trackedActivities,
    reminderPrefs,
    startedAt: typeof r.startedAt === "string" && r.startedAt ? r.startedAt : now,
    completedAt: typeof r.completedAt === "string" && r.completedAt ? r.completedAt : null,
    updatedAt: typeof r.updatedAt === "string" && r.updatedAt ? r.updatedAt : now,
  };
}

export function loadOnboardingDraft(uid: string): OnboardingProfile | null {
  try {
    const raw = localStorage.getItem(`${ONBOARDING_DRAFT_PREFIX}${uid}`);
    if (!raw) return null;
    return normalizeOnboardingProfile(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Removes the saved onboarding answers of one account from this browser. */
export function clearOnboardingDraft(uid: string): void {
  try {
    localStorage.removeItem(`${ONBOARDING_DRAFT_PREFIX}${uid}`);
  } catch {
    /* ignore storage errors */
  }
}

export function saveOnboardingDraft(uid: string, profile: OnboardingProfile): void {
  try {
    localStorage.setItem(`${ONBOARDING_DRAFT_PREFIX}${uid}`, JSON.stringify(profile));
  } catch {
    /* ignore storage errors */
  }
}

/** Chooses the authoritative onboarding profile between Firestore and the local draft. */
export function mergeOnboardingProfiles(
  remote: OnboardingProfile | null,
  local: OnboardingProfile | null,
): OnboardingProfile | null {
  if (remote && !local) return remote;
  if (local && !remote) return local;
  if (!remote || !local) return null;
  if (remote.completed && !local.completed) return remote;
  if (local.completed && !remote.completed) return local;
  return local.updatedAt > remote.updatedAt ? local : remote;
}

/**
 * Computes non-destructive Settings updates from onboarding answers.
 * Preserves existing user settings/records when questions are skipped or existing data is present.
 */
export function buildSettingsFromOnboarding(
  current: Settings,
  onboarding: OnboardingProfile,
  options: { preserveExistingFinancial?: boolean } = {},
): Partial<Settings> {
  const patch: Partial<Settings> = {};

  if (onboarding.currency) {
    patch.currency = onboarding.currency;
  }

  if (onboarding.budgetStatus === "entered" && onboarding.monthlyBudget !== null && onboarding.monthlyBudget > 0) {
    patch.monthlyBudget = onboarding.monthlyBudget;
  } else if (onboarding.budgetStatus === "decide-later" && !options.preserveExistingFinancial) {
    patch.monthlyBudget = 0;
  }

  // Personalize dashboard widget priority order based on Q1 & Q4 without hiding/deleting records
  const hasGoal = onboarding.primaryGoal !== null;
  const hasActivities = onboarding.trackedActivities.length > 0;
  if (hasGoal || hasActivities) {
    const acts = new Set(onboarding.trackedActivities);
    const wantsAllActs = acts.has("all");
    const wantsMoney =
      wantsAllActs ||
      acts.has("monthly-budget") ||
      acts.has("daily-expenses") ||
      acts.has("bills") ||
      acts.has("subscriptions");
    const wantsSavings = wantsAllActs || acts.has("savings-goals");

    let priorityAfterGreeting: WidgetId[];
    switch (onboarding.primaryGoal) {
      case "budget":
      case "expenses-bills":
        priorityAfterGreeting = ["money", "savings", "tasks", "week", "goals", "wishlist", "mood"];
        break;
      case "savings":
        priorityAfterGreeting = ["savings", "money", "goals", "wishlist", "tasks", "week", "mood"];
        break;
      case "tasks":
        priorityAfterGreeting = ["tasks", "week", "goals", "money", "savings", "wishlist", "mood"];
        break;
      default:
        priorityAfterGreeting = ["tasks", "money", "savings", "week", "goals", "wishlist", "mood"];
        break;
    }

    if (wantsSavings && !wantsMoney && onboarding.primaryGoal === null) {
      priorityAfterGreeting = ["savings", "goals", "tasks", "money", "week", "wishlist", "mood"];
    } else if (wantsMoney && onboarding.primaryGoal === "all") {
      priorityAfterGreeting = ["money", "tasks", "savings", "week", "goals", "wishlist", "mood"];
    }

    const order: WidgetId[] = ["greeting"];
    for (const id of priorityAfterGreeting) {
      if (!order.includes(id)) order.push(id);
    }
    for (const id of current.dashboard.order) {
      if (!order.includes(id)) order.push(id);
    }
    for (const id of DEFAULT_WIDGETS) {
      if (!order.includes(id)) order.push(id);
    }
    patch.dashboard = {
      order,
      hidden: [...current.dashboard.hidden],
    };
  }

  // Map Q5 reminder preferences to notification toggles without breaking unrelated channels
  const rems = new Set(onboarding.reminderPrefs);
  if (rems.size > 0 && !rems.has("later")) {
    if (rems.has("all")) {
      patch.notifPrefs = {
        ...current.notifPrefs,
        bill: true,
        reminder: true,
        task: true,
        event: true,
        savings: true,
        wishlist: true,
      };
      patch.budgetAlerts = true;
    } else {
      patch.notifPrefs = {
        ...current.notifPrefs,
        bill: rems.has("bills-due"),
        savings: rems.has("savings-contributions"),
        task: rems.has("tasks-deadlines"),
        reminder: rems.has("tasks-deadlines") || rems.has("bills-due"),
      };
      patch.budgetAlerts = rems.has("budget-limit");
    }
  }

  return patch;
}

export function reasonLabel(id: OnboardingReason | null): string {
  return ONBOARDING_REASONS.find((r) => r.id === id)?.label ?? "Not specified";
}

export function activityLabels(ids: OnboardingActivity[]): string[] {
  if (ids.includes("all")) return ["All financial activities"];
  return ids
    .map((id) => ONBOARDING_ACTIVITIES.find((a) => a.id === id)?.label)
    .filter((label): label is string => Boolean(label));
}

export function reminderLabels(ids: OnboardingReminderPref[]): string[] {
  if (ids.includes("all")) return ["All reminders"];
  if (ids.includes("later")) return ["Customize later"];
  return ids
    .map((id) => ONBOARDING_REMINDERS.find((r) => r.id === id)?.label)
    .filter((label): label is string => Boolean(label));
}
