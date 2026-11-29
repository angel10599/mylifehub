import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { getState, useAppState } from "../data/store";
import type { Theme } from "../data/types";
import { applyTheme, resolveMode } from "./applyTheme";
import { findTheme } from "./presets";

/** Applies saved theme/mode immediately on load to prevent light/dark flash before first paint. */
export function applyInitialTheme() {
  const s = getState();
  const theme = findTheme(s.themes.activeId, s.themes.custom);
  applyTheme(theme, resolveMode(s.settings.mode));
  document.documentElement.dataset.motion = resolveMotion(s.settings.motion);
}

/* Preview: a theme shown temporarily without saving it. */
let preview: Theme | null = null;
const subs = new Set<() => void>();
export function setPreviewTheme(t: Theme | null) {
  preview = t;
  subs.forEach((s) => s());
}
export function usePreviewTheme() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => preview,
  );
}

export function useActiveTheme(): Theme {
  const s = useAppState();
  return findTheme(s.themes.activeId, s.themes.custom);
}

export function resolveMotion(m: "system" | "lively" | "calm" | "off") {
  if (m !== "system") return m;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "off" : "lively";
}

/** Applies the current (or previewed) theme, color mode and motion level to <html>. */
export function ThemeRuntime() {
  const s = useAppState();
  const active = useActiveTheme();
  const pv = usePreviewTheme();
  const theme = pv ?? active;
  const { mode, motion } = s.settings;

  useLayoutEffect(() => {
    const run = () => applyTheme(theme, resolveMode(mode));
    run();
    if (mode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", run);
    return () => mq.removeEventListener("change", run);
  }, [theme, mode]);

  useEffect(() => {
    const run = () => (document.documentElement.dataset.motion = resolveMotion(motion));
    run();
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    mq.addEventListener("change", run);
    return () => mq.removeEventListener("change", run);
  }, [motion]);

  // Gentle parallax: ambient lights lean toward the pointer (lively motion only)
  useEffect(() => {
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      if (document.documentElement.dataset.motion !== "lively" || e.pointerType !== "mouse") return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const x = (e.clientX / window.innerWidth - 0.5) * 2;
        const y = (e.clientY / window.innerHeight - 0.5) * 2;
        document.documentElement.style.setProperty("--mx", x.toFixed(3));
        document.documentElement.style.setProperty("--my", y.toFixed(3));
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(raf);
    };
  }, []);

  return null;
}
