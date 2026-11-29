import type { Palette, Theme } from "../data/types";
import { contrast, mix, readableOn } from "../lib/color";
import { FONT_STYLES } from "./presets";

/** Builds a dark version of any palette so every theme works in both modes. */
export function deriveDark(p: Palette): Palette {
  const night = "#0f0c19";
  return {
    bg1: mix(p.primary, night, 0.87),
    bg2: mix(p.secondary, night, 0.88),
    primary: mix(p.primary, "#ffffff", 0.12),
    secondary: mix(p.secondary, "#ffffff", 0.06),
    glass: mix(p.primary, "#1c1730", 0.84),
    text: mix(p.bg1, "#ffffff", 0.55),
    button: mix(p.button, "#ffffff", 0.06),
    border: mix(p.primary, "#3a3354", 0.55),
    glow: p.glow,
    grad1: mix(p.grad1, night, 0.7),
    grad2: mix(p.grad2, night, 0.72),
    grad3: mix(p.grad3, night, 0.74),
  };
}

export function resolveMode(mode: "light" | "dark" | "system"): "light" | "dark" {
  if (mode !== "system") return mode;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const loadedFonts = new Set<string>();
function ensureFont(href?: string) {
  if (!href || loadedFonts.has(href)) return;
  loadedFonts.add(href);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.appendChild(link);
}

export function themeVars(theme: Theme, mode: "light" | "dark"): Record<string, string> {
  const p = mode === "dark" ? deriveDark(theme.palette) : theme.palette;
  const s = theme.style;
  const font = FONT_STYLES[s.font] ?? FONT_STYLES.dreamy;
  // Keep muted text readable even on unusual custom palettes
  let muted = mix(p.text, p.bg1, mode === "dark" ? 0.38 : 0.42);
  if (contrast(muted, p.bg1) < 4.2) muted = mix(p.text, p.bg1, 0.28);
  return {
    "--c-bg1": p.bg1,
    "--c-bg2": p.bg2,
    "--c-primary": p.primary,
    "--c-secondary": p.secondary,
    "--c-glass": p.glass,
    "--c-text": p.text,
    "--c-muted": muted,
    "--c-button": p.button,
    "--c-button-ink": readableOn(p.button, mix(p.text, "#000000", 0.2), "#ffffff"),
    "--c-primary-ink": readableOn(p.primary, mix(p.text, "#000000", 0.2), "#ffffff"),
    "--c-border": p.border,
    "--c-glow": p.glow,
    "--c-grad1": p.grad1,
    "--c-grad2": p.grad2,
    "--c-grad3": p.grad3,
    "--glass-a": String(mode === "dark" ? Math.min(0.92, s.glass + 0.12) : s.glass),
    "--blur": `${s.blur}px`,
    "--r": `${s.radius}px`,
    "--ambient": String(s.ambient),
    "--font-display": font.display,
    "--font-body": font.body,
  };
}

export function applyTheme(theme: Theme, mode: "light" | "dark") {
  const root = document.documentElement;
  const vars = themeVars(theme, mode);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.mode = mode;
  root.dataset.bg = theme.style.background;
  root.style.colorScheme = mode;
  ensureFont(FONT_STYLES[theme.style.font]?.href);
  const meta = document.querySelector('meta[name="theme-color"]') ?? document.head.appendChild(Object.assign(document.createElement("meta"), { name: "theme-color" }));
  meta.setAttribute("content", vars["--c-bg1"]);
}

/** Loads every font style so the studio can show real samples. */
export function loadAllFonts() {
  Object.values(FONT_STYLES).forEach((f) => ensureFont(f.href));
}
