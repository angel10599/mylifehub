/** Small color toolkit: hex ↔ rgb ↔ hsl, mixing, contrast and palette generation. */

export type RGB = { r: number; g: number; b: number };
export type HSL = { h: number; s: number; l: number };

export function isHex(v: string) {
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim());
}

export function normalizeHex(v: string): string {
  let h = v.trim().replace(/^#?/, "#").toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(h)) h = "#" + [...h.slice(1)].map((c) => c + c).join("");
  return h;
}

export function hexToRgb(hex: string): RGB {
  const h = normalizeHex(hex).slice(1);
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }: RGB) {
  const c = (x: number) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function rgbToHsl({ r, g, b }: RGB): HSL {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
    }
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

export function hslToHex({ h, s, l }: HSL) {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return rgbToHex({ r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 });
}

export function hexToHsl(hex: string) {
  return rgbToHsl(hexToRgb(hex));
}

/** Mix `a` toward `b` by `t` (0 → a, 1 → b). */
export function mix(a: string, b: string, t: number) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t });
}

export function luminance(hex: string) {
  const { r, g, b } = hexToRgb(hex);
  const ch = (v: number) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

export function contrast(a: string, b: string) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Picks readable ink (dark plum or white) for text on top of `bg`. */
export function readableOn(bg: string, dark = "#2d2340", light = "#ffffff") {
  return contrast(bg, dark) >= contrast(bg, light) ? dark : light;
}

export function rgba(hex: string, alpha: number) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function rgbTriplet(hex: string) {
  const { r, g, b } = hexToRgb(hex);
  return `${r} ${g} ${b}`;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);

/**
 * Generates a soft, harmonious pastel palette around a random base hue.
 * Uses an analogous + complementary split so accents feel related but distinct.
 */
export function randomPastelPalette() {
  const base = rand(0, 360);
  const scheme = Math.random();
  const hueA = base;
  const hueB = scheme < 0.5 ? base + rand(35, 70) : base + rand(150, 200);
  const hueC = base - rand(25, 60);
  const h = (x: number) => ((x % 360) + 360) % 360;
  return {
    bg1: hslToHex({ h: h(hueA), s: rand(40, 65), l: rand(94, 97) }),
    bg2: hslToHex({ h: h(hueB), s: rand(45, 70), l: rand(92, 96) }),
    primary: hslToHex({ h: h(hueA), s: rand(55, 72), l: rand(66, 74) }),
    secondary: hslToHex({ h: h(hueB), s: rand(60, 80), l: rand(74, 82) }),
    glass: hslToHex({ h: h(hueA), s: 60, l: 99 }),
    text: hslToHex({ h: h(hueA), s: rand(25, 35), l: rand(20, 26) }),
    button: hslToHex({ h: h(hueA), s: rand(50, 62), l: rand(58, 64) }),
    border: hslToHex({ h: h(hueA), s: 70, l: 98 }),
    glow: hslToHex({ h: h(hueB), s: rand(70, 90), l: rand(78, 85) }),
    grad1: hslToHex({ h: h(hueA), s: rand(70, 85), l: rand(85, 90) }),
    grad2: hslToHex({ h: h(hueB), s: rand(65, 80), l: rand(84, 90) }),
    grad3: hslToHex({ h: h(hueC), s: rand(60, 80), l: rand(86, 92) }),
  };
}
