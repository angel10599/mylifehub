import type { Theme, ThemeStyle } from "../data/types";

export const DEFAULT_STYLE: ThemeStyle = {
  glass: 0.55,
  blur: 18,
  radius: 22,
  background: "aurora",
  font: "dreamy",
  ambient: 0.7,
};

export const PRESETS: Theme[] = [
  {
    id: "dreamy-blossom",
    name: "Dreamy Blossom",
    preset: true,
    palette: {
      bg1: "#f4eff9",
      bg2: "#fbeef3",
      primary: "#9a86e6",
      secondary: "#f2a3c4",
      glass: "#fffcff",
      text: "#35284a",
      button: "#8a74df",
      border: "#ffffff",
      glow: "#f6b8d6",
      grad1: "#f9cfe3",
      grad2: "#d8cbfa",
      grad3: "#cfe6fb",
    },
    style: { ...DEFAULT_STYLE },
  },
  {
    id: "mint-garden",
    name: "Mint Garden",
    preset: true,
    palette: {
      bg1: "#eef7f1",
      bg2: "#f7f5e8",
      primary: "#5fb79a",
      secondary: "#a9c98f",
      glass: "#fcfffd",
      text: "#223a33",
      button: "#4ba486",
      border: "#ffffff",
      glow: "#b9ecd6",
      grad1: "#c9f0dd",
      grad2: "#e9f3c8",
      grad3: "#fbf1d6",
    },
    style: { ...DEFAULT_STYLE, background: "mesh" },
  },
  {
    id: "cloudy-sky",
    name: "Cloudy Sky",
    preset: true,
    palette: {
      bg1: "#edf4fd",
      bg2: "#f5f8ff",
      primary: "#6fa3e6",
      secondary: "#a9c8f5",
      glass: "#fdfeff",
      text: "#1f3150",
      button: "#5a8fdb",
      border: "#ffffff",
      glow: "#bcd9fb",
      grad1: "#cfe3fc",
      grad2: "#e3ecff",
      grad3: "#fdf0f6",
    },
    style: { ...DEFAULT_STYLE, background: "sky" },
  },
  {
    id: "peach-sorbet",
    name: "Peach Sorbet",
    preset: true,
    palette: {
      bg1: "#fff3ec",
      bg2: "#fff8e6",
      primary: "#f08e74",
      secondary: "#f5c76b",
      glass: "#fffdfb",
      text: "#47291f",
      button: "#e57a5f",
      border: "#ffffff",
      glow: "#ffc9a8",
      grad1: "#ffd3c2",
      grad2: "#ffe8b0",
      grad3: "#ffd6e0",
    },
    style: { ...DEFAULT_STYLE },
  },
  {
    id: "lavender-haze",
    name: "Lavender Haze",
    preset: true,
    palette: {
      bg1: "#f1effc",
      bg2: "#ecf0fd",
      primary: "#8b7ae8",
      secondary: "#8fa2f0",
      glass: "#fdfcff",
      text: "#2c2650",
      button: "#7867dc",
      border: "#ffffff",
      glow: "#c9bdfb",
      grad1: "#dcd3fd",
      grad2: "#cdd8fb",
      grad3: "#efd7f8",
    },
    style: { ...DEFAULT_STYLE, background: "petals" },
  },
  {
    id: "cozy-latte",
    name: "Cozy Latte",
    preset: true,
    palette: {
      bg1: "#f6efe6",
      bg2: "#f9f4ec",
      primary: "#b0896a",
      secondary: "#d8b694",
      glass: "#fffcf8",
      text: "#3b2a1f",
      button: "#9c7556",
      border: "#fffaf3",
      glow: "#ecd3b8",
      grad1: "#efdcc6",
      grad2: "#f6e9d6",
      grad3: "#e9d8d0",
    },
    style: { ...DEFAULT_STYLE, background: "mesh", glass: 0.62 },
  },
];

export const DEFAULT_THEME_ID = PRESETS[0].id;

export function findTheme(id: string, custom: Theme[]): Theme {
  return custom.find((t) => t.id === id) ?? PRESETS.find((t) => t.id === id) ?? PRESETS[0];
}

export const PALETTE_FIELDS: { key: keyof Theme["palette"]; label: string; hint: string }[] = [
  { key: "bg1", label: "Main background", hint: "The base color behind everything" },
  { key: "bg2", label: "Secondary background", hint: "Blends into the main background" },
  { key: "primary", label: "Primary accent", hint: "Highlights, active states, progress" },
  { key: "secondary", label: "Secondary accent", hint: "Second highlight for charts and tags" },
  { key: "glass", label: "Glass tint", hint: "Color inside the frosted panels" },
  { key: "text", label: "Text", hint: "Main reading color" },
  { key: "button", label: "Buttons", hint: "Main action buttons" },
  { key: "border", label: "Borders", hint: "Panel edges and dividers" },
  { key: "glow", label: "Glow", hint: "Soft light behind focused things" },
  { key: "grad1", label: "Gradient one", hint: "First ambient light" },
  { key: "grad2", label: "Gradient two", hint: "Second ambient light" },
  { key: "grad3", label: "Gradient three", hint: "Third ambient light" },
];

export const FONT_STYLES: Record<
  string,
  { label: string; display: string; body: string; href?: string; sample: string }
> = {
  dreamy: {
    label: "Dreamy",
    display: '"Fraunces", "Iowan Old Style", Georgia, serif',
    body: '"Zen Maru Gothic", "Hiragino Maru Gothic ProN", system-ui, sans-serif',
    sample: "Soft serif headings, rounded body",
  },
  rounded: {
    label: "Rounded",
    display: '"M PLUS Rounded 1c", "Zen Maru Gothic", system-ui, sans-serif',
    body: '"M PLUS Rounded 1c", "Zen Maru Gothic", system-ui, sans-serif',
    href: "https://fonts.googleapis.com/css2?family=M+PLUS+Rounded+1c:wght@400;500;700;800&display=swap",
    sample: "Friendly and round all over",
  },
  storybook: {
    label: "Storybook",
    display: '"Playpen Sans", "Comic Neue", system-ui, sans-serif',
    body: '"Zen Maru Gothic", system-ui, sans-serif',
    href: "https://fonts.googleapis.com/css2?family=Playpen+Sans:wght@400..700&display=swap",
    sample: "Handwritten headings, calm body",
  },
  clean: {
    label: "Clean",
    display: '"Outfit", system-ui, sans-serif',
    body: '"Outfit", system-ui, sans-serif',
    href: "https://fonts.googleapis.com/css2?family=Outfit:wght@300..700&display=swap",
    sample: "Simple geometric sans",
  },
};
