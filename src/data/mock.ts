import { addDays, addMonths, fromISO, toISO, todayISO } from "../lib/date";
import { uid } from "../lib/format";
import { DEFAULT_THEME_ID } from "../theme/presets";
import { defaultAnnouncements } from "./announcements";
import { DEFAULT_STARTER_STICKERS } from "./stickers";
import type { AlarmSettings, AppState, Settings, StickerDecorConfig, WidgetId } from "./types";

export const DEFAULT_WIDGETS: WidgetId[] = ["greeting", "tasks", "money", "savings", "week", "goals", "wishlist", "mood"];

export const DEFAULT_ALARM_SETTINGS: AlarmSettings = {
  enabled: true,
  soundEnabled: true,
  defaultTone: "musicbox",
  volume: 0.45,
  defaultPreset: "standard",
  defaultSnoozeMinutes: 5,
  maxSnoozes: 0,
  autoDismissSeconds: 0,
  browserNotifications: false,
};

export const DEFAULT_STICKER_DECOR: StickerDecorConfig = {
  selected: [...DEFAULT_STARTER_STICKERS],
  seed: 7,
};

export const DEFAULT_SETTINGS: Settings = {
  name: "",
  currency: "PHP",
  monthlyBudget: 25000,
  weekStart: 0,
  dueSoonDays: 3,
  motion: "system",
  mode: "light",
  sidebarCompact: false,
  dashboard: { order: [...DEFAULT_WIDGETS], hidden: [] },
  quoteOffset: 0,
  showCalendarExtras: true,
  notifPrefs: { reminder: true, bill: true, task: true, event: true, savings: true, wishlist: true },
  budgetAlerts: true,
  arrivalToasts: true,
  alarms: { ...DEFAULT_ALARM_SETTINGS },
  stickerDecor: { ...DEFAULT_STICKER_DECOR, selected: [...DEFAULT_STICKER_DECOR.selected] },
};

const now = () => new Date().toISOString();

/** Next occurrence of a month/day (e.g. 12.12) on or after today. */
function nextMonthDay(month: number, day: number, today: string) {
  const y = fromISO(today).getFullYear();
  let d = toISO(new Date(y, month - 1, day));
  if (d < today) d = toISO(new Date(y + 1, month - 1, day));
  return d;
}

export function emptyState(): AppState {
  return {
    version: 1,
    tasks: [],
    events: [],
    reminders: [],
    savings: [],
    bills: [],
    expenses: [],
    wishlist: [],
    goals: [],
    notes: [],
    captures: [],
    storedNotifs: [],
    notifRead: {},
    notifCleared: {},
    notifToasted: {},
    announcements: [],
    announcementRead: {},
    alarmStates: {},
    alarmHistory: [],
    settings: {
      ...DEFAULT_SETTINGS,
      dashboard: { order: [...DEFAULT_WIDGETS], hidden: [] },
      alarms: { ...DEFAULT_ALARM_SETTINGS },
      stickerDecor: { ...DEFAULT_STICKER_DECOR, selected: [...DEFAULT_STICKER_DECOR.selected] },
    },
    themes: { activeId: DEFAULT_THEME_ID, custom: [] },
    lastOpened: todayISO(),
  };
}

export function seedState(): AppState {
  const t = todayISO();
  const d = (n: number) => addDays(t, n);
  const m = (n: number, day?: number) => {
    const x = addMonths(t, n);
    return day ? x.slice(0, 8) + String(day).padStart(2, "0") : x;
  };
  const stamp = now();

  const savingsHistory = (amounts: [number, number][]) =>
    amounts.map(([daysAgo, amount]) => ({ id: uid("se_"), date: d(-daysAgo), amount }));

  const japanId = uid("sg_");
  const laptopId = uid("sg_");
  const giftsId = uid("sg_");

  const state: AppState = {
    ...emptyState(),
    tasks: [
      {
        id: uid("t_"),
        title: "Submit research outline",
        description: "Upload the PDF to the class portal before 11:59 PM.",
        priority: "high",
        dueDate: t,
        dueTime: "22:00",
        category: "school",
        recurring: "none",
        completed: false,
        createdAt: stamp,
        reminder: {
          enabled: true,
          minutesBefore: [60, 2],
          alarmEnabled: true,
          alarmLeadMinutes: 2,
          preset: "standard",
          soundEnabled: true,
          sound: "musicbox",
          volume: 0.45,
          snoozeMinutes: 5,
          repeatAlarm: false,
        },
      },
      { id: uid("t_"), title: "Buy groceries for the week", description: "Check the staples list in Notes first.", priority: "medium", dueDate: t, category: "errands", recurring: "none", completed: false, createdAt: stamp },
      { id: uid("t_"), title: "Water the plants", priority: "low", dueDate: t, category: "home", recurring: "daily", completed: true, completedAt: stamp, createdAt: stamp },
      { id: uid("t_"), title: "30-minute evening walk", priority: "medium", dueDate: t, dueTime: "19:30", category: "health", recurring: "daily", completed: false, createdAt: stamp },
      { id: uid("t_"), title: "Reply to Ate Joy about the reunion", priority: "low", dueDate: t, category: "personal", recurring: "none", completed: false, createdAt: stamp },
      { id: uid("t_"), title: "Book a dentist appointment", priority: "medium", dueDate: d(-1), category: "health", recurring: "none", completed: false, createdAt: stamp },
      { id: uid("t_"), title: "Prepare slides for Thursday's report", description: "Keep it to 8 slides. Add the survey chart.", priority: "high", dueDate: d(2), category: "work", recurring: "none", completed: false, createdAt: stamp },
      { id: uid("t_"), title: "Clean out phone photos", priority: "low", dueDate: d(4), category: "personal", recurring: "none", completed: false, createdAt: stamp },
      { id: uid("t_"), title: "Renew driver's license", description: "Bring the medical certificate and old license.", priority: "medium", dueDate: d(6), category: "errands", recurring: "none", completed: false, createdAt: stamp },
      { id: uid("t_"), title: "Deep-clean the kitchen", priority: "low", dueDate: d(5), category: "home", recurring: "weekly", completed: false, createdAt: stamp },
      { id: uid("t_"), title: "Laundry", priority: "low", dueDate: d(-1), category: "home", recurring: "none", completed: true, completedAt: stamp, createdAt: stamp },
      { id: uid("t_"), title: "Read two chapters of the novel", priority: "low", dueDate: d(-2), category: "personal", recurring: "none", completed: true, completedAt: stamp, createdAt: stamp },
    ],
    events: [
      { id: uid("e_"), title: "Team check-in", date: t, allDay: false, startTime: "10:00", endTime: "10:30", category: "work", location: "Online" },
      { id: uid("e_"), title: "Group study session", date: d(1), allDay: false, startTime: "15:00", endTime: "17:00", category: "school", location: "Library, 3rd floor" },
      { id: uid("e_"), title: "Morning yoga class", date: d(2), allDay: false, startTime: "07:00", endTime: "08:00", category: "personal", location: "Studio Lumen" },
      { id: uid("e_"), title: "Dentist check-up", date: d(3), allDay: false, startTime: "10:00", endTime: "11:00", category: "appointment", location: "SmileCare Clinic", notes: "Ask about the sensitive tooth." },
      { id: uid("e_"), title: "Family dinner", date: d(5), allDay: false, startTime: "18:30", endTime: "21:00", category: "family", location: "Tita Mel's house" },
      { id: uid("e_"), title: "Payday", date: d(8), allDay: true, category: "financial", notes: "Move ₱3,000 to the Japan trip fund." },
      { id: uid("e_"), title: "Weekend mall sale", date: d(12), allDay: true, category: "shopping", notes: "Only buy what's on the wishlist." },
      { id: uid("e_"), title: "Lola's birthday lunch", date: d(16), allDay: false, startTime: "12:00", endTime: "15:00", category: "family" },
      { id: uid("e_"), title: "Concert night", date: d(21), allDay: false, startTime: "19:00", endTime: "23:00", category: "personal", location: "Arena" },
      { id: uid("e_"), title: "Movie with friends", date: d(-4), allDay: false, startTime: "19:30", endTime: "22:00", category: "personal" },
      { id: uid("e_"), title: "Thesis consultation", date: d(9), allDay: false, startTime: "13:00", endTime: "14:00", category: "school", location: "Faculty room" },
    ],
    reminders: [
      { id: uid("r_"), title: "Mama's birthday", date: d(9), category: "birthday", offsets: [7, 1, 0], customDates: [], repeat: "yearly", notes: "She mentioned wanting a silk scarf.", done: false },
      { id: uid("r_"), title: "Scholarship requirements due", date: d(4), time: "17:00", category: "deadline", offsets: [2, 1], customDates: [], repeat: "none", notes: "Grades, ID photocopy, essay.", done: false },
      { id: uid("r_"), title: "Transfer to emergency fund", date: d(7), category: "savings", offsets: [1, 0], customDates: [], repeat: "monthly", done: false },
      { id: uid("r_"), title: "Dermatologist follow-up", date: d(11), time: "14:30", category: "appointment", offsets: [1], customDates: [], repeat: "none", done: false },
      { id: uid("r_"), title: "Buy a gift for Secret Santa", date: d(14), category: "purchase", offsets: [5, 1], customDates: [], repeat: "none", notes: "Budget is ₱500.", done: false },
      {
        id: uid("r_"),
        title: "12.12 sale",
        date: nextMonthDay(12, 12, t),
        time: "00:00",
        category: "sale",
        offsets: [5, 1, 0],
        customDates: [],
        repeat: "yearly",
        notes: "Earbuds and the desk lamp are on the wishlist.",
        done: false,
        reminder: {
          enabled: true,
          minutesBefore: [7200, 1440, 60, 2],
          alarmEnabled: true,
          alarmLeadMinutes: 2,
          preset: "standard",
          soundEnabled: true,
          sound: "chime",
          volume: 0.45,
          snoozeMinutes: 5,
          repeatAlarm: false,
        },
      },
      { id: uid("r_"), title: "Passport renewal deadline", date: d(30), category: "important", offsets: [7, 2], customDates: [d(2)], repeat: "none", notes: "Book the appointment online first.", done: false },
      { id: uid("r_"), title: "Call Kuya about the trip budget", date: d(1), category: "personal", offsets: [0], customDates: [], repeat: "none", done: false },
    ],
    savings: [
      {
        id: japanId,
        name: "Japan trip",
        target: 85000,
        targetDate: m(7),
        description: "Spring trip — Osaka, Kyoto and a day in Nara.",
        color: "#f2a3c4",
        icon: "plane",
        achieved: false,
        createdAt: stamp,
        history: savingsHistory([[170, 12000], [140, 8000], [110, 9500], [80, 6000], [52, 5000], [24, 4000], [3, 3000]]),
      },
      {
        id: uid("sg_"),
        name: "Emergency fund",
        target: 60000,
        description: "Three months of essentials, just in case.",
        color: "#7fcfb0",
        icon: "shield",
        achieved: false,
        createdAt: stamp,
        history: savingsHistory([[160, 15000], [128, 6000], [96, 5000], [66, 5200], [35, 4000], [6, 3000]]),
      },
      {
        id: laptopId,
        name: "New laptop",
        target: 55000,
        targetDate: m(4),
        description: "Something light enough for the commute.",
        color: "#9fb8f2",
        icon: "laptop",
        achieved: false,
        createdAt: stamp,
        history: savingsHistory([[90, 10000], [60, 5000], [30, 4300], [9, 2500]]),
      },
      {
        id: giftsId,
        name: "Christmas gifts",
        target: 8000,
        targetDate: nextMonthDay(12, 20, t),
        description: "Family, inaanak, and Secret Santa.",
        color: "#f5c76b",
        icon: "gift",
        achieved: false,
        createdAt: stamp,
        history: savingsHistory([[45, 2500], [28, 2000], [12, 1200], [2, 700]]),
      },
    ],
    bills: [
      { id: uid("b_"), name: "Electricity", amount: 2850, dueDate: d(3), category: "electricity", frequency: "monthly", offsets: [3, 1], history: [{ id: uid("bp_"), paidOn: d(-28), amount: 2640, forDue: d(-27) }] },
      { id: uid("b_"), name: "Home internet", amount: 1699, dueDate: d(1), category: "internet", frequency: "monthly", offsets: [2, 0], history: [{ id: uid("bp_"), paidOn: d(-30), amount: 1699, forDue: d(-29) }] },
      { id: uid("b_"), name: "Mobile plan", amount: 999, dueDate: d(-2), category: "phone", frequency: "monthly", offsets: [3, 1], notes: "Auto-debit failed last month — pay at the app.", history: [] },
      { id: uid("b_"), name: "Water", amount: 620, dueDate: d(9), category: "water", frequency: "monthly", offsets: [2], history: [{ id: uid("bp_"), paidOn: d(-21), amount: 585, forDue: d(-21) }] },
      { id: uid("b_"), name: "Apartment rent", amount: 9500, dueDate: d(8), category: "rent", frequency: "monthly", offsets: [5, 1], notes: "Send the screenshot to the landlord after paying.", history: [{ id: uid("bp_"), paidOn: d(-23), amount: 9500, forDue: d(-22) }] },
      { id: uid("b_"), name: "Video streaming", amount: 549, dueDate: d(2), category: "subscription", frequency: "monthly", offsets: [1], paidAt: d(-1), history: [{ id: uid("bp_"), paidOn: d(-1), amount: 549, forDue: d(2) }] },
      { id: uid("b_"), name: "Music streaming", amount: 149, dueDate: d(12), category: "subscription", frequency: "monthly", offsets: [1], history: [] },
      { id: uid("b_"), name: "Phone installment (7 of 12)", amount: 2083, dueDate: d(15), category: "installment", frequency: "monthly", offsets: [3], history: [] },
      { id: uid("b_"), name: "Tuition — 2nd term", amount: 12000, dueDate: d(18), category: "tuition", frequency: "quarterly", offsets: [7, 2], history: [] },
    ],
    expenses: [
      { id: uid("x_"), title: "Groceries", amount: 2140, category: "food", date: d(-1) },
      { id: uid("x_"), title: "Commute load", amount: 500, category: "transport", date: d(-2) },
      { id: uid("x_"), title: "Milk tea with friends", amount: 180, category: "fun", date: d(-2) },
      { id: uid("x_"), title: "Printing for class", amount: 95, category: "school", date: d(-3) },
      { id: uid("x_"), title: "Vitamins", amount: 640, category: "health", date: d(-5) },
      { id: uid("x_"), title: "Lunch out", amount: 320, category: "food", date: d(-6) },
      { id: uid("x_"), title: "Grab ride home", amount: 265, category: "transport", date: d(-8) },
      { id: uid("x_"), title: "Laundry detergent & soap", amount: 410, category: "home", date: d(-9) },
      { id: uid("x_"), title: "Movie tickets", amount: 700, category: "fun", date: d(-4) },
      { id: uid("x_"), title: "Market run", amount: 1260, category: "food", date: d(-11) },
    ],
    wishlist: [
      { id: uid("w_"), name: "Wireless earbuds", price: 3499, previousPrice: 3999, category: "electronics", priority: "high", plannedDate: nextMonthDay(12, 12, t), savingsGoalId: laptopId, notes: "Wait for the 12.12 sale.", purchased: false, createdAt: stamp },
      { id: uid("w_"), name: "Silk scarf for Mama", price: 1600, category: "gifts", priority: "high", plannedDate: d(7), savingsGoalId: giftsId, notes: "Lavender or dusty rose.", purchased: false, createdAt: stamp },
      { id: uid("w_"), name: "2027 planner", price: 650, category: "school", priority: "medium", plannedDate: d(5), purchased: false, createdAt: stamp },
      { id: uid("w_"), name: "Warm desk lamp", price: 1150, category: "home", priority: "medium", plannedDate: d(25), purchased: false, createdAt: stamp },
      { id: uid("w_"), name: "Linen midi dress", price: 1250, category: "clothing", priority: "low", purchased: false, createdAt: stamp },
      { id: uid("w_"), name: "Gentle skincare set", price: 1890, previousPrice: 2200, category: "beauty", priority: "low", purchased: false, createdAt: stamp },
      { id: uid("w_"), name: "Watercolor starter kit", price: 980, category: "hobbies", priority: "low", notes: "The 24-color pan set.", purchased: false, createdAt: stamp },
      { id: uid("w_"), name: "Insulated tumbler", price: 899, category: "home", priority: "medium", purchased: true, purchasedOn: d(-10), createdAt: stamp },
    ],
    goals: [
      {
        id: uid("g_"),
        title: "Finish my thesis",
        description: "Complete the study on commuter habits and defend it before the term ends.",
        category: "education",
        startDate: d(-75),
        targetDate: d(95),
        status: "active",
        manualProgress: 0,
        createdAt: stamp,
        notes: "Adviser prefers drafts sent on Mondays.",
        milestones: [
          { id: uid("m_"), title: "Topic approved", done: true, doneOn: d(-60) },
          { id: uid("m_"), title: "Chapters 1 and 2 drafted", done: true, doneOn: d(-21) },
          { id: uid("m_"), title: "Survey data gathered", done: false, due: d(20) },
          { id: uid("m_"), title: "Analysis chapter", done: false, due: d(55) },
          { id: uid("m_"), title: "Final defense", done: false, due: d(95) },
        ],
      },
      {
        id: uid("g_"),
        title: "Run a 10K",
        description: "Build up slowly, three runs a week.",
        category: "health",
        startDate: d(-50),
        targetDate: d(70),
        status: "active",
        manualProgress: 0,
        createdAt: stamp,
        milestones: [
          { id: uid("m_"), title: "3K without stopping", done: true, doneOn: d(-35) },
          { id: uid("m_"), title: "First 5K", done: true, doneOn: d(-8) },
          { id: uid("m_"), title: "7K long run", done: false, due: d(30) },
          { id: uid("m_"), title: "Race day", done: false, due: d(70) },
        ],
      },
      {
        id: uid("g_"),
        title: "Learn basic Japanese",
        description: "Enough to order food and ask for directions on the trip.",
        category: "travel",
        startDate: d(-40),
        targetDate: m(7),
        status: "active",
        manualProgress: 0,
        createdAt: stamp,
        milestones: [
          { id: uid("m_"), title: "Hiragana", done: true, doneOn: d(-20) },
          { id: uid("m_"), title: "Katakana", done: false, due: d(25) },
          { id: uid("m_"), title: "100 everyday phrases", done: false },
          { id: uid("m_"), title: "N5 practice test", done: false },
        ],
      },
      {
        id: uid("g_"),
        title: "Read 24 books this year",
        category: "personal",
        startDate: d(-320),
        targetDate: nextMonthDay(12, 31, t),
        status: "active",
        manualProgress: 75,
        createdAt: stamp,
        milestones: [],
        notes: "18 done. Currently reading a cozy mystery.",
      },
      {
        id: uid("g_"),
        title: "Build a portfolio website",
        description: "A small site to show school projects and design work.",
        category: "career",
        startDate: d(10),
        targetDate: m(3),
        status: "planned",
        manualProgress: 0,
        createdAt: stamp,
        milestones: [
          { id: uid("m_"), title: "Pick three best projects", done: false },
          { id: uid("m_"), title: "Write short case studies", done: false },
          { id: uid("m_"), title: "Publish", done: false },
        ],
      },
    ],
    notes: [
      { id: uid("n_"), kind: "note", title: "Grocery staples", body: "Rice, eggs, garlic, onions, soy sauce, vinegar, oats, bananas, milk, coffee, dish soap.", tags: ["home", "lists"], pinned: true, color: "mint", date: d(-3), createdAt: stamp, updatedAt: stamp },
      { id: uid("n_"), kind: "note", title: "Gift ideas", body: "Mama — silk scarf (lavender).\nKuya — running socks.\nLola — framed family photo.\nSecret Santa — scented candle, under ₱500.", tags: ["gifts"], pinned: true, color: "rose", date: d(-6), createdAt: stamp, updatedAt: stamp },
      { id: uid("n_"), kind: "note", title: "Lola's adobo, the way she makes it", body: "Brown the garlic first. Equal parts vinegar and soy sauce, don't stir until it boils. Bay leaves and whole peppercorns. Let it dry out a little at the end.", tags: ["recipes"], pinned: false, color: "butter", date: d(-14), createdAt: stamp, updatedAt: stamp },
      { id: uid("n_"), kind: "note", title: "Thesis questions for adviser", body: "Is 120 respondents enough?\nShould the survey be bilingual?\nDeadline for chapter 3 draft?", tags: ["school"], pinned: false, color: "sky", date: d(-2), createdAt: stamp, updatedAt: stamp },
      { id: uid("n_"), kind: "journal", title: "A slow, good Saturday", body: "Slept in, cleaned my desk, and finally framed the postcard from Baguio. Felt like I had room to breathe.", tags: [], pinned: false, color: "lilac", mood: "calm", date: d(-1), createdAt: stamp, updatedAt: stamp },
      { id: uid("n_"), kind: "journal", title: "Finished the 5K!", body: "Legs are sore but I ran the whole thing. Next stop: 7K.", tags: ["running"], pinned: false, color: "peach", mood: "radiant", date: d(-8), createdAt: stamp, updatedAt: stamp },
      { id: uid("n_"), kind: "journal", title: "Too many deadlines", body: "Three things due on the same week. Wrote them all down here so I can stop holding them in my head.", tags: [], pinned: false, color: "sky", mood: "stressed", date: d(-5), createdAt: stamp, updatedAt: stamp },
    ],
    captures: [
      { id: uid("c_"), text: "Buy batteries for the aircon remote", createdAt: stamp },
      { id: uid("c_"), text: "Cancel the gym trial before the 30th", createdAt: stamp },
      { id: uid("c_"), text: "Idea: one no-spend weekend every month", createdAt: stamp },
      { id: uid("c_"), text: "Ask the adviser about the consultation schedule", createdAt: stamp },
    ],
    storedNotifs: [
      { id: "seed-savings-gifts", kind: "savings", title: "Christmas gifts is 75% there", body: "Only a little more to reach your goal.", at: new Date(Date.now() - 2 * 86400000).toISOString(), link: "/plans?tab=savings" },
    ],
    announcements: defaultAnnouncements(t),
  };
  return state;
}
