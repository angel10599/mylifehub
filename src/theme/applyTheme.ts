import type { Palette, Theme } from "../data/types";
import { contrast, luminance, mix, readableOn } from "../lib/color";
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

/** Text on filled buttons must reach this contrast with every part of the button (WCAG AA is 4.5; the extra
 *  0.1 is a small margin). */
export const BUTTON_CONTRAST = 4.6;
/** How far (as a share of black or white) a button's colour may move before the other ink is preferred. */
const MAX_SHADE = 0.2;

/** How far `button` has to move towards black (light ink) or white (dark ink) for `ink` to reach the target. */
function shadeFor(button: string, ink: string) {
  // Light ink (or ink the same as the button, e.g. white on white) needs a darker face; dark ink a lighter one
  const towards = luminance(ink) >= luminance(button) ? "#000000" : "#ffffff";
  for (let step = 0; step <= 200; step++) {
    const face = mix(button, towards, step / 200);
    if (contrast(ink, face) >= BUTTON_CONTRAST) return { ink, face, towards, shade: step / 200 };
  }
  return { ink, face: towards, towards, shade: Infinity };
}

/**
 * Colours for filled buttons (.btn-primary, the navbar's New button, a picked time).
 * Each theme keeps the ink it had (`preferred`), and the button's colour moves only as far as needed for
 * that ink to be readable on every part of the gradient, in every state. Only when that would change the
 * colour by more than MAX_SHADE does a button use the theme's other ink (white, or the theme's own dark text),
 * if that one needs less.
 *  - Light ink: the gradient starts at the face and only gets darker; hovering darkens it a little more.
 *  - Dark ink: the gradient ends at the face and only gets lighter; hovering lightens it a little more.
 */
export function buttonColors(button: string, preferred: string, darkText: string) {
  const options = [...new Set([preferred, "#ffffff", darkText])].map((ink) => shadeFor(button, ink));
  const kept = options[0];
  const best = kept.shade <= MAX_SHADE ? kept : options.reduce((a, b) => (b.shade < a.shade ? b : a));
  const { ink, face, towards } = best;
  const light = towards === "#000000"; // light ink on a darkened face
  const away = (t: number) => mix(face, light ? "#000000" : "#ffffff", t);
  return {
    ink,
    face,
    gradA: light ? face : away(0.12),
    gradB: light ? away(0.12) : face,
    hoverA: light ? away(0.06) : away(0.2),
    hoverB: light ? away(0.18) : face,
    faceHover: light ? away(0.12) : away(0.14),
  };
}

export function themeVars(theme: Theme, mode: "light" | "dark"): Record<string, string> {
  const p = mode === "dark" ? deriveDark(theme.palette) : theme.palette;
  const s = theme.style;
  const font = FONT_STYLES[s.font] ?? FONT_STYLES.dreamy;
  // Keep muted text readable even on unusual custom palettes
  let muted = mix(p.text, p.bg1, mode === "dark" ? 0.38 : 0.42);
  if (contrast(muted, p.bg1) < 4.2) muted = mix(p.text, p.bg1, 0.28);
  // The ink buttons have always had, and the theme's own dark text (from its light palette, also in dark mode)
  const btn = buttonColors(p.button, readableOn(p.button, mix(p.text, "#000000", 0.2), "#ffffff"), mix(theme.palette.text, "#000000", 0.2));
  return {
    "--c-bg1": p.bg1,
    "--c-bg2": p.bg2,
    "--c-primary": p.primary,
    "--c-secondary": p.secondary,
    "--c-glass": p.glass,
    "--c-text": p.text,
    "--c-muted": muted,
    "--c-button": p.button,
    "--c-button-ink": btn.ink,
    "--c-button-face": btn.face,
    "--c-button-face-hover": btn.faceHover,
    "--btn-grad-a": btn.gradA,
    "--btn-grad-b": btn.gradB,
    "--btn-hover-a": btn.hoverA,
    "--btn-hover-b": btn.hoverB,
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
