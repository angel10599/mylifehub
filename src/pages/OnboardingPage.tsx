import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  CalendarClock,
  Check,
  Coins,
  CreditCard,
  LayoutGrid,
  ListTodo,
  Loader2,
  PiggyBank,
  ReceiptText,
  Repeat,
  ShieldAlert,
  Sparkles,
  Target,
  Wallet,
} from "lucide-react";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { Logo, Sparkle } from "../components/illustrations/Shapes";
import { Ambient } from "../components/shell/Ambient";
import { parseMoney } from "../components/ui/Controls";
import { useToast } from "../components/ui/Feedback";
import { LoadingScreen, WorkspaceErrorScreen } from "../components/ui/LoadingScreen";
import { Select } from "../components/ui/Overlay";
import {
  ONBOARDING_ACTIVITIES,
  ONBOARDING_REASONS,
  ONBOARDING_REMINDERS,
  createInitialOnboardingProfile,
} from "../data/onboarding";
import { describeLoadError, useAppState } from "../data/store";
import { MAX_ONBOARDING_MONEY, tooMuchMoney, tooMuchMoneyMessage } from "../data/limits";
import type {
  OnboardingActivity,
  OnboardingProfile,
  OnboardingReason,
  OnboardingReminderPref,
} from "../data/types";
import { CURRENCIES, cx } from "../lib/format";

const TOTAL_STEPS = 5;

const REASON_ICONS: Record<OnboardingReason, ComponentType<{ size?: number; className?: string }>> = {
  budget: Wallet,
  "expenses-bills": ReceiptText,
  savings: PiggyBank,
  tasks: ListTodo,
  all: Sparkles,
};

const ACTIVITY_ICONS: Record<OnboardingActivity, ComponentType<{ size?: number; className?: string }>> = {
  "monthly-budget": Wallet,
  "daily-expenses": CreditCard,
  bills: ReceiptText,
  "savings-goals": PiggyBank,
  subscriptions: Repeat,
  all: LayoutGrid,
};

const REMINDER_ICONS: Record<OnboardingReminderPref, ComponentType<{ size?: number; className?: string }>> = {
  "bills-due": ReceiptText,
  "budget-limit": ShieldAlert,
  "savings-contributions": Target,
  "tasks-deadlines": CalendarClock,
  all: BellRing,
  later: Sparkles,
};

const INDIVIDUAL_ACTIVITIES: OnboardingActivity[] = [
  "monthly-budget",
  "daily-expenses",
  "bills",
  "savings-goals",
  "subscriptions",
];

const INDIVIDUAL_REMINDERS: OnboardingReminderPref[] = [
  "bills-due",
  "budget-limit",
  "savings-contributions",
  "tasks-deadlines",
];

function formatMoneyPreview(amount: number, currencyCode: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currencyCode,
      maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    }).format(amount);
  } catch {
    return `${currencyCode} ${amount.toLocaleString()}`;
  }
}

function currencySymbolFor(code: string): string {
  try {
    const parts = new Intl.NumberFormat(undefined, { style: "currency", currency: code }).formatToParts(0);
    return parts.find((p) => p.type === "currency")?.value ?? code;
  } catch {
    return code;
  }
}

/** Title and subtitle of each onboarding question. */
const STEP_META = [
  {
    title: "What is your main reason for using MyLifeHub?",
    subtitle: "We'll highlight the tools that matter most to you on Home.",
  },
  {
    title: "What is your estimated monthly income or allowance?",
    subtitle: "Optional — helps give context when planning your budget and savings.",
  },
  {
    title: "How much do you usually want to spend monthly?",
    subtitle: "Sets your monthly budget gauge so you can pace spending comfortably.",
  },
  {
    title: "What financial activities do you want to track?",
    subtitle: "Choose everything you want to keep an eye on.",
  },
  {
    title: "When would you like to receive reminders?",
    subtitle: "Pick the gentle heads-ups you find most helpful.",
  },
];

export default function OnboardingPage() {
  const { user, onboarding, saveOnboardingProgress, completeOnboarding } = useAuth();
  const appSettings = useAppState().settings;
  const toast = useToast();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const isEditing = params.get("edit") === "1";

  const [draft, setDraft] = useState<OnboardingProfile>(() => {
    if (onboarding) {
      return {
        ...onboarding,
        currentStep: isEditing ? 0 : onboarding.currentStep,
        currency: onboarding.currency ?? appSettings.currency ?? "PHP",
      };
    }
    return createInitialOnboardingProfile(appSettings.currency || "PHP");
  });

  const [incomeInput, setIncomeInput] = useState<string>(() =>
    draft.incomeStatus === "entered" && draft.monthlyIncome !== null ? String(draft.monthlyIncome) : "",
  );
  const [budgetInput, setBudgetInput] = useState<string>(() =>
    draft.budgetStatus === "entered" && draft.monthlyBudget !== null ? String(draft.monthlyBudget) : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Latest draft, so answers are saved outside React's state updater (not during render). */
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  /** Setup of a new account failed: the answers to retry with, and why it failed. */
  const [setupFailed, setSetupFailed] = useState<{ draft: OnboardingProfile; message: string } | null>(null);

  // Sync if async hydration finished cleanly
  useEffect(() => {
    if (!onboarding) return;
    setDraft((prev) => {
      if (prev.updatedAt >= onboarding.updatedAt && prev.startedAt === onboarding.startedAt) return prev;
      return {
        ...onboarding,
        currentStep: isEditing ? prev.currentStep : onboarding.currentStep,
        currency: onboarding.currency ?? appSettings.currency ?? "PHP",
      };
    });
  }, [onboarding, isEditing, appSettings.currency]);

  // If user already finished onboarding and didn't request edit mode, go straight to Dashboard
  if (!isEditing && onboarding?.completed) {
    return <Navigate to="/" replace />;
  }

  // Finishing setup: the account's workspace and answers are being saved. The cat stays until
  // that is actually done, then the Dashboard opens; on failure, a clear error with Try again.
  if (!isEditing && saving) {
    return <LoadingScreen fullScreen label="Setting up your little space..." />;
  }
  if (!isEditing && setupFailed) {
    return (
      <WorkspaceErrorScreen
        title="We couldn't finish setting up your space"
        message={setupFailed.message}
        onRetry={() => void finishSetup(setupFailed.draft)}
        onBack={() => setSetupFailed(null)}
        backLabel="Back to questions"
      />
    );
  }

  const activeCurrency = draft.currency ?? appSettings.currency ?? "PHP";
  const symbol = currencySymbolFor(activeCurrency);
  const step = Math.max(0, Math.min(TOTAL_STEPS - 1, draft.currentStep));
  const displayName = user?.displayName?.split(" ")[0] || appSettings.name || "";

  const commitDraft = (updater: (prev: OnboardingProfile) => OnboardingProfile) => {
    setError(null);
    const next = updater(draftRef.current);
    draftRef.current = next;
    setDraft(next);
    if (!isEditing) {
      saveOnboardingProgress(next);
    }
  };

  const goToStep = (targetStep: number) => {
    const clamped = Math.max(0, Math.min(TOTAL_STEPS - 1, targetStep));
    commitDraft((prev) => ({ ...prev, currentStep: clamped }));
  };

  const handleSelectReason = (id: OnboardingReason) => {
    commitDraft((prev) => ({ ...prev, primaryGoal: id }));
  };

  const handleCurrencyChange = (code: string) => {
    commitDraft((prev) => ({ ...prev, currency: code }));
  };

  const handleIncomeChange = (raw: string) => {
    setIncomeInput(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      commitDraft((prev) => ({
        ...prev,
        monthlyIncome: null,
        incomeStatus: prev.incomeStatus === "none" ? "none" : null,
      }));
      return;
    }
    const val = parseMoney(trimmed);
    if (val !== null && val >= 0 && !tooMuchMoney(val, MAX_ONBOARDING_MONEY)) {
      commitDraft((prev) => ({
        ...prev,
        monthlyIncome: val,
        incomeStatus: "entered",
        currency: activeCurrency,
      }));
    }
  };

  const toggleNoRegularIncome = () => {
    const nextNone = draft.incomeStatus !== "none";
    if (nextNone) setIncomeInput("");
    commitDraft((prev) => ({
      ...prev,
      monthlyIncome: nextNone ? null : prev.monthlyIncome,
      incomeStatus: nextNone ? "none" : null,
    }));
  };

  const handleBudgetChange = (raw: string) => {
    setBudgetInput(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      commitDraft((prev) => ({
        ...prev,
        monthlyBudget: null,
        budgetStatus: prev.budgetStatus === "decide-later" ? "decide-later" : null,
      }));
      return;
    }
    const val = parseMoney(trimmed);
    if (val !== null && val > 0 && !tooMuchMoney(val, MAX_ONBOARDING_MONEY)) {
      commitDraft((prev) => ({
        ...prev,
        monthlyBudget: val,
        budgetStatus: "entered",
        currency: activeCurrency,
      }));
    }
  };

  const toggleDecideLaterBudget = () => {
    const nextLater = draft.budgetStatus !== "decide-later";
    if (nextLater) setBudgetInput("");
    commitDraft((prev) => ({
      ...prev,
      monthlyBudget: nextLater ? null : prev.monthlyBudget,
      budgetStatus: nextLater ? "decide-later" : null,
    }));
  };

  const toggleActivity = (id: OnboardingActivity) => {
    commitDraft((prev) => {
      if (id === "all") {
        const hasAll = prev.trackedActivities.includes("all");
        return {
          ...prev,
          trackedActivities: hasAll ? [] : ["all", ...INDIVIDUAL_ACTIVITIES],
        };
      }
      const next = new Set<OnboardingActivity>(prev.trackedActivities.filter((a) => a !== "all"));
      if (next.has(id)) next.delete(id);
      else next.add(id);
      const list = [...next];
      if (INDIVIDUAL_ACTIVITIES.every((a) => next.has(a))) {
        return { ...prev, trackedActivities: ["all", ...INDIVIDUAL_ACTIVITIES] };
      }
      return { ...prev, trackedActivities: list };
    });
  };

  const toggleReminderPref = (id: OnboardingReminderPref) => {
    commitDraft((prev) => {
      if (id === "all") {
        const hasAll = prev.reminderPrefs.includes("all");
        return {
          ...prev,
          reminderPrefs: hasAll ? [] : ["all", ...INDIVIDUAL_REMINDERS],
        };
      }
      if (id === "later") {
        const hasLater = prev.reminderPrefs.includes("later");
        return {
          ...prev,
          reminderPrefs: hasLater ? [] : ["later"],
        };
      }
      const next = new Set<OnboardingReminderPref>(prev.reminderPrefs.filter((r) => r !== "all" && r !== "later"));
      if (next.has(id)) next.delete(id);
      else next.add(id);
      const list = [...next];
      if (INDIVIDUAL_REMINDERS.every((r) => next.has(r))) {
        return { ...prev, reminderPrefs: ["all", ...INDIVIDUAL_REMINDERS] };
      }
      return { ...prev, reminderPrefs: list };
    });
  };

  const finishSetup = async (finalDraft: OnboardingProfile) => {
    setSaving(true);
    setError(null);
    setSetupFailed(null);
    try {
      await completeOnboarding(finalDraft, {
        preserveExistingFinancial: isEditing && finalDraft.budgetStatus !== "entered",
      });
      toast({
        title: isEditing ? "Preferences updated ♡" : "Your MyLifeHub is ready ♡",
        body: "You can revisit or adjust these settings anytime.",
      });
      nav(isEditing ? "/settings" : "/", { replace: true });
    } catch (err) {
      const message = describeLoadError(err, "save");
      if (isEditing) setError(message);
      else setSetupFailed({ draft: finalDraft, message });
    } finally {
      setSaving(false);
    }
  };

  const handleContinue = () => {
    setError(null);

    if (step === 0 && !draft.primaryGoal) {
      setError("Pick what fits you best, or click Skip to move ahead.");
      return;
    }

    if (step === 1) {
      if (draft.incomeStatus !== "none") {
        const trimmed = incomeInput.trim();
        if (!trimmed) {
          setError("Enter your monthly income/allowance, choose no regular income, or click Skip.");
          return;
        }
        const val = parseMoney(trimmed);
        if (val === null || val < 0) {
          setError("Please enter a valid non-negative amount.");
          return;
        }
        if (tooMuchMoney(val, MAX_ONBOARDING_MONEY)) {
          setError(tooMuchMoneyMessage("That amount", MAX_ONBOARDING_MONEY));
          return;
        }
      }
    }

    if (step === 2) {
      if (draft.budgetStatus !== "decide-later") {
        const trimmed = budgetInput.trim();
        if (!trimmed) {
          setError("Enter a monthly spending target, choose to decide later, or click Skip.");
          return;
        }
        const val = parseMoney(trimmed);
        if (val === null || val <= 0) {
          setError("Please enter a budget amount above zero, or choose to decide later.");
          return;
        }
        if (tooMuchMoney(val, MAX_ONBOARDING_MONEY)) {
          setError(tooMuchMoneyMessage("That amount", MAX_ONBOARDING_MONEY));
          return;
        }
      }
    }

    if (step === 3 && draft.trackedActivities.length === 0) {
      setError("Select at least one activity to track, or click Skip.");
      return;
    }

    if (step === 4) {
      if (draft.reminderPrefs.length === 0) {
        setError("Choose when you'd like reminders, or click Skip.");
        return;
      }
      void finishSetup({ ...draft, status: "completed", completed: true });
      return;
    }

    goToStep(step + 1);
  };

  const handleSkipQuestion = () => {
    setError(null);
    let updated: OnboardingProfile = { ...draft };

    if (step === 1) {
      setIncomeInput("");
      updated = { ...updated, monthlyIncome: null, incomeStatus: "skipped" };
    } else if (step === 2) {
      setBudgetInput("");
      updated = { ...updated, monthlyBudget: null, budgetStatus: "skipped" };
    } else if (step === 4) {
      const nextFinal: OnboardingProfile = {
        ...updated,
        reminderPrefs: updated.reminderPrefs.length ? updated.reminderPrefs : ["later"],
        status: "completed",
        completed: true,
      };
      void finishSetup(nextFinal);
      return;
    }

    const nextStep = Math.min(TOTAL_STEPS - 1, step + 1);
    updated = { ...updated, currentStep: nextStep };
    setDraft(updated);
    if (!isEditing) saveOnboardingProgress(updated);
  };

  const handleSkipAll = () => {
    void finishSetup({
      ...draft,
      status: "skipped",
      completed: true,
    });
  };

  const progressPct = ((step + 1) / TOTAL_STEPS) * 100;

  const stepMeta = STEP_META;

  const currentMeta = stepMeta[step];

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden px-4 py-8 sm:px-6">
      <Ambient />

      <main className="relative z-10 w-full max-w-[600px]">
        <Sparkle size={18} className="bob pointer-events-none absolute -top-5 -left-3 opacity-80" color="var(--c-secondary)" />
        <Sparkle size={14} className="bob pointer-events-none absolute top-12 -right-4 opacity-75" color="var(--c-primary)" />

        <section className="glass-strong relative overflow-hidden rounded-[var(--r-lg)] p-6 sm:p-8">
          {/* Top greeting & progress bar */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Logo size={42} alt="MyLifeHub" />
              <div>
                <p className="text-sm font-semibold">
                  {isEditing
                    ? "Personalize MyLifeHub ♡"
                    : displayName
                      ? `Welcome, ${displayName}! ♡`
                      : "Welcome to MyLifeHub! ♡"}
                </p>
                <p className="text-soft text-xs">Let&apos;s tailor your space in a few quick steps.</p>
              </div>
            </div>

            {isEditing ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm text-soft"
                onClick={() => nav("/settings")}
                disabled={saving}
              >
                Cancel
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-sm text-soft"
                onClick={handleSkipAll}
                disabled={saving}
              >
                Skip setup
              </button>
            )}
          </div>

          {/* Progress indicator (Step X of 5) */}
          <div className="mb-6">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs">
              <span className="num font-semibold text-primary">
                Question {step + 1} of {TOTAL_STEPS}
              </span>
              <div className="flex items-center gap-1.5" role="tablist" aria-label="Onboarding steps">
                {Array.from({ length: TOTAL_STEPS }).map((_, idx) => {
                  const active = idx === step;
                  const reachable = idx <= step || isEditing;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={!reachable || saving}
                      onClick={() => reachable && goToStep(idx)}
                      aria-label={`Go to question ${idx + 1}`}
                      aria-current={active ? "step" : undefined}
                      className={cx(
                        "h-2 rounded-full transition-all duration-[var(--t-med)]",
                        active
                          ? "w-7 bg-[var(--c-primary)]"
                          : idx < step
                            ? "w-2.5 bg-[color-mix(in_srgb,var(--c-primary)_55%,transparent)] hover:w-3.5"
                            : "w-2 bg-[var(--line-strong)]",
                      )}
                    />
                  );
                })}
              </div>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--c-text)_9%,transparent)]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[var(--c-primary)] to-[var(--c-secondary)] transition-all duration-[var(--t-med)]"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Question Header */}
          <div key={step} className="page-enter">
            <h1 className="font-display text-[1.4rem] leading-snug font-semibold tracking-tight sm:text-[1.6rem]">
              {currentMeta.title}
            </h1>
            <p className="text-soft mt-1.5 mb-5 text-sm leading-relaxed">{currentMeta.subtitle}</p>

            {/* Step 1: Main reason */}
            {step === 0 && (
              <div className="grid gap-2.5">
                {ONBOARDING_REASONS.map((opt) => {
                  const Icon = REASON_ICONS[opt.id];
                  const picked = draft.primaryGoal === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={picked}
                      onClick={() => handleSelectReason(opt.id)}
                      className={cx(
                        "glass-soft flex w-full items-center gap-3.5 !rounded-[var(--r-md)] px-4 py-3.5 text-left transition-all duration-[var(--t-fast)]",
                        picked
                          ? "border-[color-mix(in_srgb,var(--c-primary)_55%,transparent)] bg-[var(--tint)] shadow-sm"
                          : "hover:bg-[color-mix(in_srgb,var(--c-glass)_80%,transparent)]",
                      )}
                    >
                      <span
                        className={cx(
                          "grid size-10 flex-none place-items-center rounded-[var(--r-sm)] transition-colors",
                          picked ? "bg-[var(--c-primary)] text-white" : "bg-[var(--tint)] text-primary",
                        )}
                      >
                        <Icon size={18} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-body font-semibold">{opt.label}</span>
                        <span className="text-soft block text-xs leading-snug">{opt.hint}</span>
                      </span>
                      <span
                        className={cx(
                          "grid size-5 flex-none place-items-center rounded-full border transition-all",
                          picked
                            ? "border-[var(--c-primary)] bg-[var(--c-primary)] text-white"
                            : "border-[var(--line-strong)] bg-transparent",
                        )}
                      >
                        {picked && <Check size={12} strokeWidth={2.75} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Step 2: Monthly income or allowance */}
            {step === 1 && (
              <div className="grid gap-4">
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_185px]">
                  <div>
                    <label className="field-label" htmlFor="onb-income">
                      Estimated monthly income / allowance
                    </label>
                    <div className="relative">
                      <span className="text-soft pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-medium">
                        {symbol}
                      </span>
                      <input
                        id="onb-income"
                        type="text"
                        inputMode="decimal"
                        disabled={draft.incomeStatus === "none"}
                        value={incomeInput}
                        onChange={(e) => handleIncomeChange(e.target.value)}
                        placeholder={draft.incomeStatus === "none" ? "No regular income selected" : "Enter amount"}
                        className="input num !pl-9"
                      />
                    </div>
                  </div>

                  <div>
                    <span className="field-label block">Currency</span>
                    <Select
                      value={activeCurrency}
                      onChange={handleCurrencyChange}
                      options={CURRENCIES.map((c) => ({ value: c.code, label: c.label }))}
                      ariaLabel="Select currency"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  aria-pressed={draft.incomeStatus === "none"}
                  onClick={toggleNoRegularIncome}
                  className={cx(
                    "glass-soft flex w-full items-center gap-3 !rounded-[var(--r-md)] px-4 py-3 text-left transition-all",
                    draft.incomeStatus === "none"
                      ? "border-[color-mix(in_srgb,var(--c-primary)_55%,transparent)] bg-[var(--tint)]"
                      : "hover:bg-[color-mix(in_srgb,var(--c-glass)_80%,transparent)]",
                  )}
                >
                  <span
                    className={cx(
                      "grid size-9 flex-none place-items-center rounded-[var(--r-sm)]",
                      draft.incomeStatus === "none" ? "bg-[var(--c-primary)] text-white" : "bg-[var(--tint)] text-primary",
                    )}
                  >
                    <Coins size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">I don&apos;t have a regular monthly income</span>
                    <span className="text-soft block text-xs">Skip income tracking without assuming any amount.</span>
                  </span>
                  <span
                    className={cx(
                      "grid size-5 flex-none place-items-center rounded-full border",
                      draft.incomeStatus === "none"
                        ? "border-[var(--c-primary)] bg-[var(--c-primary)] text-white"
                        : "border-[var(--line-strong)]",
                    )}
                  >
                    {draft.incomeStatus === "none" && <Check size={12} strokeWidth={2.75} />}
                  </span>
                </button>
              </div>
            )}

            {/* Step 3: Preferred monthly spending budget */}
            {step === 2 && (
              <div className="grid gap-4">
                {draft.incomeStatus === "entered" && draft.monthlyIncome !== null && draft.monthlyIncome > 0 && (
                  <div className="glass-soft flex items-center justify-between gap-2 !rounded-[var(--r-sm)] px-3.5 py-2.5 text-xs">
                    <span className="text-soft">Reference from Step 2 (estimated monthly income)</span>
                    <span className="num font-semibold text-primary">
                      {formatMoneyPreview(draft.monthlyIncome, activeCurrency)}
                    </span>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_185px]">
                  <div>
                    <label className="field-label" htmlFor="onb-budget">
                      Preferred monthly spending budget
                    </label>
                    <div className="relative">
                      <span className="text-soft pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-medium">
                        {symbol}
                      </span>
                      <input
                        id="onb-budget"
                        type="text"
                        inputMode="decimal"
                        disabled={draft.budgetStatus === "decide-later"}
                        value={budgetInput}
                        onChange={(e) => handleBudgetChange(e.target.value)}
                        placeholder={draft.budgetStatus === "decide-later" ? "Decide later selected" : "Enter monthly budget"}
                        className="input num !pl-9"
                      />
                    </div>
                  </div>

                  <div>
                    <span className="field-label block">Currency</span>
                    <Select
                      value={activeCurrency}
                      onChange={handleCurrencyChange}
                      options={CURRENCIES.map((c) => ({ value: c.code, label: c.label }))}
                      ariaLabel="Select budget currency"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  aria-pressed={draft.budgetStatus === "decide-later"}
                  onClick={toggleDecideLaterBudget}
                  className={cx(
                    "glass-soft flex w-full items-center gap-3 !rounded-[var(--r-md)] px-4 py-3 text-left transition-all",
                    draft.budgetStatus === "decide-later"
                      ? "border-[color-mix(in_srgb,var(--c-primary)_55%,transparent)] bg-[var(--tint)]"
                      : "hover:bg-[color-mix(in_srgb,var(--c-glass)_80%,transparent)]",
                  )}
                >
                  <span
                    className={cx(
                      "grid size-9 flex-none place-items-center rounded-[var(--r-sm)]",
                      draft.budgetStatus === "decide-later" ? "bg-[var(--c-primary)] text-white" : "bg-[var(--tint)] text-primary",
                    )}
                  >
                    <Sparkles size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">I&apos;ll determine this later</span>
                    <span className="text-soft block text-xs">Leave monthly budget unset for now and configure it anytime.</span>
                  </span>
                  <span
                    className={cx(
                      "grid size-5 flex-none place-items-center rounded-full border",
                      draft.budgetStatus === "decide-later"
                        ? "border-[var(--c-primary)] bg-[var(--c-primary)] text-white"
                        : "border-[var(--line-strong)]",
                    )}
                  >
                    {draft.budgetStatus === "decide-later" && <Check size={12} strokeWidth={2.75} />}
                  </span>
                </button>
              </div>
            )}

            {/* Step 4: Financial activities to track */}
            {step === 3 && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {ONBOARDING_ACTIVITIES.map((opt) => {
                  const Icon = ACTIVITY_ICONS[opt.id];
                  const picked = draft.trackedActivities.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={picked}
                      onClick={() => toggleActivity(opt.id)}
                      className={cx(
                        "glass-soft flex items-start gap-3 !rounded-[var(--r-md)] p-3.5 text-left transition-all duration-[var(--t-fast)]",
                        picked
                          ? "border-[color-mix(in_srgb,var(--c-primary)_55%,transparent)] bg-[var(--tint)] shadow-sm"
                          : "hover:bg-[color-mix(in_srgb,var(--c-glass)_80%,transparent)]",
                      )}
                    >
                      <span
                        className={cx(
                          "mt-0.5 grid size-8 flex-none place-items-center rounded-[var(--r-sm)]",
                          picked ? "bg-[var(--c-primary)] text-white" : "bg-[var(--tint)] text-primary",
                        )}
                      >
                        <Icon size={16} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-body-sm leading-snug font-semibold">{opt.label}</span>
                        <span className="text-soft mt-0.5 block text-caption leading-snug">{opt.hint}</span>
                      </span>
                      <span
                        className={cx(
                          "mt-0.5 grid size-5 flex-none place-items-center rounded-[var(--r-xs)] border",
                          picked
                            ? "border-[var(--c-primary)] bg-[var(--c-primary)] text-white"
                            : "border-[var(--line-strong)]",
                        )}
                      >
                        {picked && <Check size={12} strokeWidth={2.75} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Step 5: Reminder preferences */}
            {step === 4 && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {ONBOARDING_REMINDERS.map((opt) => {
                  const Icon = REMINDER_ICONS[opt.id];
                  const picked = draft.reminderPrefs.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={picked}
                      onClick={() => toggleReminderPref(opt.id)}
                      className={cx(
                        "glass-soft flex items-start gap-3 !rounded-[var(--r-md)] p-3.5 text-left transition-all duration-[var(--t-fast)]",
                        picked
                          ? "border-[color-mix(in_srgb,var(--c-primary)_55%,transparent)] bg-[var(--tint)] shadow-sm"
                          : "hover:bg-[color-mix(in_srgb,var(--c-glass)_80%,transparent)]",
                      )}
                    >
                      <span
                        className={cx(
                          "mt-0.5 grid size-8 flex-none place-items-center rounded-[var(--r-sm)]",
                          picked ? "bg-[var(--c-primary)] text-white" : "bg-[var(--tint)] text-primary",
                        )}
                      >
                        <Icon size={16} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-body-sm leading-snug font-semibold">{opt.label}</span>
                        <span className="text-soft mt-0.5 block text-caption leading-snug">{opt.hint}</span>
                      </span>
                      <span
                        className={cx(
                          "mt-0.5 grid size-5 flex-none place-items-center rounded-[var(--r-xs)] border",
                          picked
                            ? "border-[var(--c-primary)] bg-[var(--c-primary)] text-white"
                            : "border-[var(--line-strong)]",
                        )}
                      >
                        {picked && <Check size={12} strokeWidth={2.75} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error && (
            <p role="alert" className="mt-4 rounded-[var(--r-sm)] bg-[color-mix(in_srgb,var(--c-danger)_12%,transparent)] px-3.5 py-2.5 text-xs font-medium text-danger-ink">
              {error}
            </p>
          )}

          {/* Footer Navigation */}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-5">
            <div>
              {step > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => goToStep(step - 1)}
                  disabled={saving}
                >
                  <ArrowLeft size={16} /> Back
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn btn-ghost text-soft"
                onClick={handleSkipQuestion}
                disabled={saving}
              >
                Skip
              </button>
              <button
                type="button"
                className="btn btn-primary min-w-[138px]"
                onClick={handleContinue}
                disabled={saving}
              >
                {saving ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Saving...
                  </>
                ) : step === TOTAL_STEPS - 1 ? (
                  <>
                    <Sparkles size={16} /> {isEditing ? "Save preferences" : "Finish setup"}
                  </>
                ) : (
                  <>
                    Continue <ArrowRight size={16} />
                  </>
                )}
              </button>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
