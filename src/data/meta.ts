import {
  BookOpen,
  Briefcase,
  Bus,
  Cake,
  Camera,
  Car,
  Circle,
  CircleDot,
  CreditCard,
  Droplet,
  Flag,
  Flower2,
  Gift,
  GraduationCap,
  Hammer,
  Headphones,
  Heart,
  HeartPulse,
  Hourglass,
  House,
  Lamp,
  Laptop,
  Palette,
  Pencil,
  PiggyBank,
  Plane,
  Popcorn,
  Receipt,
  Shield,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  Smartphone,
  Sofa,
  Sparkles,
  Sprout,
  Star,
  Stethoscope,
  Tag,
  Tv,
  Utensils,
  Wifi,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type {
  BillCategory,
  EventCategory,
  ExpenseCategory,
  GoalCategory,
  GoalStatus,
  Mood,
  Note,
  Priority,
  ReminderCategory,
  TaskCategory,
  WishCategory,
} from "./types";

export interface Meta {
  label: string;
  color: string;
  icon: LucideIcon;
}

/**
 * Category hues follow a validated categorical order (checked for colour-blind
 * separation). Tags tint them down to pastel; labels/icons always accompany them.
 */
export const HUE = {
  blue: "#3d85dc",
  orange: "#ee7a4c",
  aqua: "#22a876",
  yellow: "#e9a312",
  magenta: "#e0699c",
  green: "#4a9c2f",
  violet: "#7a68e0",
  red: "#d9574f",
  mist: "#9a93b0",
};

export const EVENT_CATS: Record<EventCategory, Meta> = {
  school: { label: "School", color: HUE.blue, icon: BookOpen },
  work: { label: "Work", color: HUE.orange, icon: Briefcase },
  appointment: { label: "Appointments", color: HUE.aqua, icon: Stethoscope },
  shopping: { label: "Shopping", color: HUE.yellow, icon: ShoppingBag },
  family: { label: "Family", color: HUE.magenta, icon: House },
  financial: { label: "Financial", color: HUE.green, icon: PiggyBank },
  personal: { label: "Personal", color: HUE.violet, icon: Heart },
  other: { label: "Other", color: HUE.mist, icon: CircleDot },
};

export const TASK_CATS: Record<TaskCategory, Meta> = {
  personal: { label: "Personal", color: HUE.violet, icon: Heart },
  school: { label: "School", color: HUE.blue, icon: BookOpen },
  work: { label: "Work", color: HUE.orange, icon: Briefcase },
  home: { label: "Home", color: HUE.magenta, icon: House },
  errands: { label: "Errands", color: HUE.yellow, icon: ShoppingBasket },
  health: { label: "Health", color: HUE.green, icon: HeartPulse },
  other: { label: "Other", color: HUE.mist, icon: Circle },
};

export const REMINDER_CATS: Record<ReminderCategory, Meta> = {
  bill: { label: "Bill", color: HUE.red, icon: Receipt },
  sale: { label: "Sale", color: HUE.yellow, icon: Tag },
  birthday: { label: "Birthday", color: HUE.magenta, icon: Cake },
  appointment: { label: "Appointment", color: HUE.aqua, icon: Stethoscope },
  deadline: { label: "Deadline", color: HUE.orange, icon: Hourglass },
  important: { label: "Important date", color: HUE.violet, icon: Star },
  purchase: { label: "Planned purchase", color: HUE.blue, icon: ShoppingBag },
  personal: { label: "Personal", color: HUE.mist, icon: Heart },
  savings: { label: "Savings", color: HUE.green, icon: PiggyBank },
};

export const BILL_CATS: Record<BillCategory, Meta> = {
  electricity: { label: "Electricity", color: HUE.yellow, icon: Zap },
  water: { label: "Water", color: HUE.blue, icon: Droplet },
  internet: { label: "Internet", color: HUE.violet, icon: Wifi },
  phone: { label: "Phone", color: HUE.aqua, icon: Smartphone },
  rent: { label: "Rent", color: HUE.magenta, icon: House },
  tuition: { label: "Tuition", color: HUE.orange, icon: GraduationCap },
  subscription: { label: "Subscriptions", color: HUE.red, icon: Tv },
  installment: { label: "Installments", color: HUE.green, icon: CreditCard },
  other: { label: "Other", color: HUE.mist, icon: Receipt },
};

export const EXPENSE_CATS: Record<ExpenseCategory | "bills", Meta> = {
  food: { label: "Food", color: HUE.orange, icon: Utensils },
  transport: { label: "Transport", color: HUE.blue, icon: Bus },
  shopping: { label: "Shopping", color: HUE.yellow, icon: ShoppingBag },
  health: { label: "Health", color: HUE.green, icon: HeartPulse },
  fun: { label: "Fun", color: HUE.magenta, icon: Popcorn },
  home: { label: "Home", color: HUE.violet, icon: Sofa },
  school: { label: "School", color: HUE.aqua, icon: BookOpen },
  other: { label: "Other", color: HUE.mist, icon: CircleDot },
  bills: { label: "Bills", color: HUE.red, icon: Receipt },
};

export const WISH_CATS: Record<WishCategory, Meta> = {
  electronics: { label: "Electronics", color: HUE.blue, icon: Headphones },
  clothing: { label: "Clothing", color: HUE.magenta, icon: Shirt },
  beauty: { label: "Beauty", color: HUE.orange, icon: Flower2 },
  home: { label: "Home", color: HUE.yellow, icon: Lamp },
  school: { label: "School", color: HUE.aqua, icon: Pencil },
  hobbies: { label: "Hobbies", color: HUE.violet, icon: Palette },
  gifts: { label: "Gifts", color: HUE.red, icon: Gift },
  other: { label: "Other", color: HUE.mist, icon: Star },
};

export const GOAL_CATS: Record<GoalCategory, Meta> = {
  personal: { label: "Personal growth", color: HUE.violet, icon: Sprout },
  education: { label: "Education", color: HUE.blue, icon: GraduationCap },
  career: { label: "Career", color: HUE.orange, icon: Briefcase },
  financial: { label: "Financial", color: HUE.green, icon: PiggyBank },
  health: { label: "Health & lifestyle", color: HUE.magenta, icon: HeartPulse },
  travel: { label: "Travel", color: HUE.aqua, icon: Plane },
  project: { label: "Projects", color: HUE.yellow, icon: Hammer },
};

export const GOAL_STATUS: Record<GoalStatus, { label: string; color: string }> = {
  planned: { label: "Planned", color: HUE.mist },
  active: { label: "In progress", color: HUE.blue },
  paused: { label: "Paused", color: HUE.yellow },
  archived: { label: "Archived", color: HUE.mist },
  done: { label: "Achieved", color: HUE.green },
};

export const PRIORITY: Record<Priority, { label: string; color: string; rank: number }> = {
  high: { label: "High", color: HUE.red, rank: 0 },
  medium: { label: "Medium", color: HUE.yellow, rank: 1 },
  low: { label: "Low", color: HUE.green, rank: 2 },
};

export const SAVINGS_ICONS: Record<string, LucideIcon> = {
  plane: Plane,
  shield: Shield,
  laptop: Laptop,
  gift: Gift,
  house: House,
  car: Car,
  heart: Heart,
  star: Star,
  school: GraduationCap,
  camera: Camera,
  piggy: PiggyBank,
  sparkles: Sparkles,
  flag: Flag,
};

export const SAVINGS_COLORS = ["#f2a3c4", "#b49cf2", "#9fb8f2", "#7fcfb0", "#f5c76b", "#f3a77a", "#6cc5cf", "#f08a8a"];

export const MOODS: Record<Mood, { label: string; color: string }> = {
  radiant: { label: "Radiant", color: HUE.yellow },
  happy: { label: "Happy", color: HUE.orange },
  calm: { label: "Calm", color: HUE.green },
  tired: { label: "Tired", color: HUE.blue },
  low: { label: "Low", color: HUE.mist },
  stressed: { label: "Stressed", color: HUE.red },
};

/**
 * Journal entries only: the card's background follows the entry's mood (soft versions of the mood
 * faces' colors). Notes keep their own paper colors (NOTE_COLORS).
 */
export const MOOD_PAPER: Record<Mood, string> = {
  radiant: "#fbedbf",
  happy: "#fde0cf",
  calm: "#d3f1e3",
  tired: "#d8e7fb",
  low: "#e6e1ef",
  stressed: "#fbd9d9",
};

export const NOTE_COLORS: Record<Note["color"], string> = {
  lilac: "#e6dcfb",
  mint: "#d4f1e4",
  peach: "#fde0d2",
  sky: "#d9e8fb",
  butter: "#fbefc8",
  rose: "#fbdbe6",
};
