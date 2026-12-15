import { Blend, Check, Copy, Eraser, Eye, Moon, Palette, Pencil, Pipette, RotateCcw, Save, Shuffle, Sun, Trash, TriangleAlert, WandSparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Checkbox, Range, Segmented } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { Tag } from "../components/ui/Misc";
import { Popover, Select } from "../components/ui/Overlay";
import { Jar, ProgressBar } from "../components/ui/Progress";
import { DEFAULT_STICKER_DECOR } from "../data/mock";
import { MAX_STICKERS, STICKERS, STICKERS_BY_ID, STICKER_COLLECTIONS, type StickerCollectionId } from "../data/stickers";
import { deleteCustomTheme, saveCustomTheme, setActiveTheme, updateSettings, useAppState } from "../data/store";
import type { BackgroundStyle, FontStyle, Palette as Pal, Theme } from "../data/types";
import { isHex, normalizeHex, randomPastelPalette } from "../lib/color";
import { cx, uid } from "../lib/format";
import { registerUnsavedChanges } from "../lib/unsavedChanges";
import { deriveDark, loadAllFonts, resolveMode } from "../theme/applyTheme";
import { DEFAULT_STYLE, FONT_STYLES, PALETTE_FIELDS, PRESETS, findTheme } from "../theme/presets";
import { setPreviewTheme } from "../theme/runtime";

const clone = (t: Theme): Theme => JSON.parse(JSON.stringify(t));
const same = (a: Theme, b: Theme) => JSON.stringify({ ...a, preset: undefined }) === JSON.stringify({ ...b, preset: undefined });

const BG_STYLES: { value: BackgroundStyle; label: string }[] = [
  { value: "aurora", label: "Aurora" },
  { value: "sky", label: "Open sky" },
  { value: "mesh", label: "Soft mesh" },
  { value: "petals", label: "Petal dots" },
  { value: "solid", label: "Plain" },
];

function StickerDecorSection() {
  const s = useAppState();
  const toast = useToast();
  const confirm = useConfirm();
  const sd = s.settings.stickerDecor;
  const [col, setCol] = useState<StickerCollectionId | "all">("all");
  const selectedSet = useMemo(() => new Set(sd.selected), [sd.selected]);
  const selectedIndex = useMemo(() => new Map(sd.selected.map((id, idx) => [id, idx + 1])), [sd.selected]);
  const remainingSlots = Math.max(0, MAX_STICKERS - sd.selected.length);

  const visible = useMemo(
    () => (col === "all" ? STICKERS : STICKERS.filter((st) => st.collection === col)),
    [col],
  );

  const patchDecor = (next: Partial<typeof sd>) => {
    updateSettings({ stickerDecor: { ...sd, ...next } });
  };

  const toggleSticker = (id: string) => {
    if (selectedSet.has(id)) {
      patchDecor({ selected: sd.selected.filter((x) => x !== id) });
      return;
    }
    if (sd.selected.length >= MAX_STICKERS) {
      toast({
        title: `Maximum ${MAX_STICKERS} stickers`,
        body: "All 6 decoration slots are full. Deselect a sticker first to swap it.",
        tone: "info",
      });
      return;
    }
    patchDecor({ selected: [...sd.selected, id] });
  };

  const surprisePick = () => {
    const picked: string[] = [];
    const nextSeed = sd.seed + 1;
    const perCollection = STICKER_COLLECTIONS.map((c) => STICKERS.filter((st) => st.collection === c.id)).filter((g) => g.length > 0);
    let pass = 0;
    while (picked.length < MAX_STICKERS && pass < 12) {
      for (let gIdx = 0; gIdx < perCollection.length; gIdx++) {
        if (picked.length >= MAX_STICKERS) break;
        const group = perCollection[(gIdx + nextSeed) % perCollection.length];
        const candidate = group[(pass + nextSeed + gIdx) % group.length];
        if (candidate && !picked.includes(candidate.id)) picked.push(candidate.id);
      }
      pass++;
    }
    patchDecor({ selected: picked, seed: nextSeed });
    toast({ title: `Picked ${picked.length} favorite stickers`, body: "Updated your global background decorations." });
  };

  const clearSelection = async () => {
    if (
      !(await confirm({
        title: "Are you sure you want to remove all selected stickers?",
        body: `The ${sd.selected.length} sticker${sd.selected.length === 1 ? "" : "s"} on your background will be removed. You can pick them again anytime.`,
        confirmLabel: "Clear Selection",
        icon: Eraser,
      }))
    ) {
      return;
    }
    patchDecor({ selected: [] });
    toast({ title: "Decorations cleared", body: "Removed all selected stickers from your background.", tone: "info" });
  };

  return (
    <section className="glass panel-pad min-w-0 overflow-hidden">
      <div className="mb-4">
        <h3 className="h-section">Decorations</h3>
        <p className="text-soft mt-1 text-sm leading-relaxed">
          Pick up to {MAX_STICKERS} favorite stickers across your collections to float subtly in the background. Each one
          keeps the same spot on every page.
        </p>
      </div>

      {/* Selected stickers & remaining slots bar */}
      <div className="glass-soft mb-4 !rounded-[var(--r-md)] p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">Selected stickers</span>
            <span className="tag num">
              {sd.selected.length} / {MAX_STICKERS} selected
            </span>
            <span className="text-soft text-xs">
              {remainingSlots === 0
                ? "All slots filled"
                : `${remainingSlots} ${remainingSlots === 1 ? "slot" : "slots"} remaining`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className="btn btn-tint btn-sm" onClick={surprisePick}>
              <Shuffle size={14} /> Surprise me
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={sd.selected.length === 0}
              onClick={clearSelection}
            >
              <Eraser size={14} /> Clear selection
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
          {Array.from({ length: MAX_STICKERS }).map((_, slotIdx) => {
            const id = sd.selected[slotIdx];
            const asset = id ? STICKERS_BY_ID.get(id) : undefined;
            if (!asset) {
              return (
                <div
                  key={`empty-${slotIdx}`}
                  className="flex aspect-square flex-col items-center justify-center rounded-[var(--r-sm)] border border-dashed border-[var(--line-strong)] bg-[color-mix(in_srgb,var(--c-glass)_30%,transparent)] text-center"
                >
                  <span className="num text-soft text-xs font-medium">{slotIdx + 1}</span>
                </div>
              );
            }
            return (
              <div
                key={asset.id}
                className="group relative flex aspect-square items-center justify-center rounded-[var(--r-sm)] border border-[color-mix(in_srgb,var(--c-primary)_35%,transparent)] bg-[var(--tint)] p-2 shadow-sm transition-transform duration-[var(--t-fast)] hover:-translate-y-0.5"
              >
                <img
                  src={asset.src}
                  alt={asset.label}
                  draggable={false}
                  className="pointer-events-none size-full object-contain select-none"
                />
                <button
                  type="button"
                  onClick={() => toggleSticker(asset.id)}
                  aria-label={`Remove ${asset.label}`}
                  title={`Remove ${asset.label}`}
                  className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-[var(--c-glass)] text-[var(--c-text)] shadow-sm ring-1 ring-[var(--line-strong)] transition-transform hover:scale-110 hover:bg-danger hover:text-white"
                >
                  <X size={11} strokeWidth={2.5} />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Collection filter chips with live counts */}
      <div className="scroll-x mb-4 flex min-w-0 max-w-full gap-2 pb-1" role="tablist" aria-label="Sticker collections">
        <button type="button" className="chip" aria-pressed={col === "all"} onClick={() => setCol("all")}>
          All collections <span className="num opacity-65">{STICKERS.length}</span>
        </button>
        {STICKER_COLLECTIONS.map((c) => {
          const total = STICKERS.filter((st) => st.collection === c.id).length;
          const chosen = STICKERS.filter((st) => st.collection === c.id && selectedSet.has(st.id)).length;
          return (
            <button key={c.id} type="button" className="chip" aria-pressed={col === c.id} onClick={() => setCol(c.id)}>
              <span>{c.label}</span>
              <span className="num opacity-65">{chosen > 0 ? `${chosen}/${total}` : total}</span>
            </button>
          );
        })}
      </div>

      {/* Visual sticker preview grid */}
      <div
        className="glass-soft grid max-h-[380px] grid-cols-3 gap-3 overflow-y-auto !rounded-[var(--r-md)] p-3.5 sm:grid-cols-4 md:grid-cols-6"
        role="group"
        aria-label="Sticker collection previews"
      >
        {visible.map((st) => {
          const on = selectedSet.has(st.id);
          const orderNum = selectedIndex.get(st.id);
          return (
            <button
              key={st.id}
              type="button"
              aria-pressed={on}
              aria-label={`${on ? "Deselect" : "Select"} ${st.label}`}
              title={st.label}
              onClick={() => toggleSticker(st.id)}
              className={cx(
                "group relative flex aspect-square flex-col items-center justify-center rounded-[var(--r-md)] p-3 transition-all duration-[var(--t-fast)] hover:-translate-y-0.5",
                on
                  ? "bg-[var(--tint)] shadow-[0_0_0_2px_var(--c-primary),0_10px_20px_-14px_var(--c-primary)]"
                  : "border border-transparent bg-[color-mix(in_srgb,var(--c-glass)_42%,transparent)] opacity-85 hover:border-[var(--line)] hover:bg-[color-mix(in_srgb,var(--c-glass)_78%,transparent)] hover:opacity-100",
              )}
            >
              <img
                src={st.src}
                alt={st.label}
                loading="lazy"
                draggable={false}
                className="pointer-events-none size-full object-contain transition-transform duration-[var(--t-med)] select-none group-hover:scale-108"
              />
              {on && (
                <span className="bg-[var(--c-primary)] text-[var(--c-primary-ink)] absolute top-1.5 right-1.5 inline-flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full px-1 text-micro font-bold shadow-sm">
                  <Check size={10} strokeWidth={3} />
                  <span className="num">{orderNum}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function ThemeSwatch({ t, size = "md" }: { t: Theme; size?: "sm" | "md" }) {
  const p = t.palette;
  return (
    <div className={cx("relative overflow-hidden rounded-[var(--r-sm)]", size === "md" ? "h-[86px]" : "h-12")} style={{ background: `linear-gradient(150deg, ${p.bg1}, ${p.bg2})` }}>
      <div className="absolute -top-6 -left-4 size-20 rounded-full blur-xl" style={{ background: p.grad1 }} />
      <div className="absolute -right-4 -bottom-8 size-24 rounded-full blur-xl" style={{ background: p.grad2 }} />
      <div className="absolute top-1/2 left-1/2 size-14 -translate-x-1/2 -translate-y-1/2 rounded-full blur-xl" style={{ background: p.grad3 }} />
      {size === "md" && (
        <div className="absolute inset-x-3 bottom-3 flex items-end gap-1.5">
          <span className="h-7 flex-1 rounded-[var(--r-sm)] border" style={{ background: `color-mix(in srgb, ${p.glass} 65%, transparent)`, borderColor: p.border }} />
          <span className="size-5 rounded-full" style={{ background: p.primary }} />
          <span className="size-5 rounded-full" style={{ background: p.secondary }} />
          <span className="size-5 rounded-full" style={{ background: p.button }} />
        </div>
      )}
    </div>
  );
}

/** One color control: native picker, hex field, and swatches borrowed from every preset. */
function ColorField({ label, hint, value, onChange, original }: { label: string; hint: string; value: string; onChange: (v: string) => void; original: string }) {
  const [text, setText] = useState(value);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setText(value);
    setErr(false);
  }, [value]);
  const commit = (v: string) => {
    if (isHex(v)) {
      onChange(normalizeHex(v));
      setErr(false);
    } else setErr(true);
  };
  return (
    <div className="glass-soft !rounded-[var(--r-sm)] p-2.5">
      <div className="flex items-center gap-2.5">
        <label className="relative size-10 flex-none cursor-pointer overflow-hidden rounded-[var(--r-sm)] shadow-[inset_0_0_0_1px_rgb(0_0_0/.08)]" style={{ background: value }} title="Pick a color">
          <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label={`${label} color picker`} />
        </label>
        <div className="min-w-0 flex-1">
          <p className="truncate text-body-sm font-medium">{label}</p>
          <p className="text-soft truncate text-caption">{hint}</p>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1.5">
        <label className="hit-44 flex min-w-0 flex-1">
          <input
            className="input num !min-h-[32px] !py-0.5 text-small uppercase"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => commit(text)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), commit(text))}
            aria-label={`${label} hex value`}
            aria-invalid={err || undefined}
            maxLength={7}
            spellCheck={false}
          />
        </label>
        <button ref={ref} type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Borrow a color for ${label}`} data-tip="Borrow from presets" onClick={() => setOpen((o) => !o)}>
          <Pipette size={14} />
        </button>
        <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Reset ${label}`} data-tip="Reset" disabled={value === original} onClick={() => onChange(original)}>
          <RotateCcw size={14} />
        </button>
      </div>
      {err && <p className="field-error !mt-1 text-caption">Use a hex code like #F2A3C4</p>}
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} align="end" width={250} label="Preset colors">
        <div className="grid max-h-[320px] grid-cols-1 gap-2 overflow-y-auto p-3">
          {PRESETS.map((p) => (
            <div key={p.id}>
              <p className="text-soft mb-1 text-micro font-semibold">{p.name}</p>
              <div className="grid grid-cols-6 gap-1">
                {[...new Set(Object.values(p.palette))].slice(0, 12).map((c) => (
                  <button
                    key={c}
                    className="aspect-square rounded-[var(--r-xs)] transition-transform hover:scale-110"
                    style={{ background: c, boxShadow: c === value ? "0 0 0 2px var(--c-glass), 0 0 0 3.5px var(--c-text)" : "inset 0 0 0 1px rgb(0 0 0 / .08)" }}
                    aria-label={c}
                    onClick={() => {
                      onChange(c);
                      setOpen(false);
                    }}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </Popover>
    </div>
  );
}

function LivePreview({ theme, mode }: { theme: Theme; mode: "light" | "dark" }) {
  const p = mode === "dark" ? deriveDark(theme.palette) : theme.palette;
  return (
    <div className="glass overflow-hidden p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="h-card">Live preview</p>
        <Tag color="var(--c-primary)">{theme.name}</Tag>
      </div>
      {/* A picture of the theme: its sample checkboxes and buttons do nothing, so they can't be focused or pressed */}
      <div className="grid grid-cols-1 gap-3" inert>
        <div className="glass-soft flex items-center gap-3 !rounded-[var(--r-md)] p-3">
          <Jar value={62} color={p.secondary} size={64} />
          <div className="min-w-0 flex-1">
            <p className="font-display text-lead font-semibold" style={{ fontVariationSettings: '"SOFT" 100' }}>
              Japan trip
            </p>
            <p className="num text-soft text-sm">62% saved</p>
            <ProgressBar value={62} className="mt-2" label="Sample progress" />
          </div>
        </div>
        <div className="glass-soft grid grid-cols-1 gap-2 !rounded-[var(--r-md)] p-3">
          {["Water the plants", "Pay the internet bill"].map((t, i) => (
            <div key={t} className="flex items-center gap-2.5 text-sm">
              <Checkbox checked={i === 0} onChange={() => {}} label={t} size={22} />
              <span className={cx(i === 0 && "done-text")}>{t}</span>
              <span className="ml-auto">
                <Tag color={i ? "#ee7a4c" : "var(--c-success)"}>{i ? "Due soon" : "Done"}</Tag>
              </span>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary btn-sm">Primary button</button>
          <button className="btn btn-sm">Glass button</button>
          <button className="btn btn-tint btn-sm">Soft</button>
        </div>
        <div className="flex items-center gap-1.5">
          {[p.bg1, p.bg2, p.primary, p.secondary, p.button, p.glow].map((c, i) => (
            <span key={i} className="h-6 flex-1 rounded-[var(--r-xs)]" style={{ background: c, boxShadow: "inset 0 0 0 1px rgb(0 0 0 / .06)" }} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function AppearanceSettings() {
  const s = useAppState();
  const toast = useToast();
  const confirm = useConfirm();
  const active = findTheme(s.themes.activeId, s.themes.custom);
  const [base, setBase] = useState<Theme>(() => clone(active));
  const [draft, setDraft] = useState<Theme>(() => clone(active));
  const [peek, setPeek] = useState<Theme | null>(null);
  const [mixA, setMixA] = useState(PRESETS[2].id);
  const [mixB, setMixB] = useState(PRESETS[0].id);
  const dirty = !same(draft, base);
  const mode = resolveMode(s.settings.mode);
  const all = useMemo(() => [...PRESETS, ...s.themes.custom], [s.themes.custom]);
  const isCustom = s.themes.custom.some((t) => t.id === draft.id);

  useEffect(() => loadAllFonts(), []);
  // Follow theme switches made elsewhere (e.g. the top-bar shortcut) when nothing is being edited
  useEffect(() => {
    if (!dirty && !same(active, base)) {
      setBase(clone(active));
      setDraft(clone(active));
    }
  }, [s.themes.activeId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Unsaved edits and gallery previews show across the whole app instantly
  useEffect(() => {
    setPreviewTheme(peek ?? (dirty ? draft : null));
  }, [peek, draft, dirty]);
  useEffect(() => () => setPreviewTheme(null), []);
  // App-wide actions (e.g. "Reload MyLifeHub" after an update) ask before discarding theme edits.
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => registerUnsavedChanges(() => dirtyRef.current), []);

  const setPal = (k: keyof Pal, v: string) => setDraft((d) => ({ ...d, palette: { ...d.palette, [k]: v } }));
  const setStyle = <K extends keyof Theme["style"]>(k: K, v: Theme["style"][K]) => setDraft((d) => ({ ...d, style: { ...d.style, [k]: v } }));

  const confirmDiscard = () =>
    confirm({
      title: "You have unsaved changes. Are you sure you want to discard them?",
      body: `Your edits to "${draft.name}" haven't been saved.`,
      confirmLabel: "Discard Changes",
      cancelLabel: "Keep Editing",
      icon: TriangleAlert,
    });

  const load = async (t: Theme, apply = true) => {
    if (dirty && !(await confirmDiscard())) return false;
    setPeek(null);
    if (apply) setActiveTheme(t.id);
    setBase(clone(t));
    setDraft(clone(t));
    return true;
  };

  const save = (asNew: boolean) => {
    const typed = draft.name.trim() || "My theme";
    // Editing a preset without renaming it: call the result "My <preset>"
    const name = !isCustom && typed === base.name && base.preset ? `My ${typed}` : typed;
    if (!asNew && isCustom) {
      const t = { ...draft, name };
      saveCustomTheme(t);
      setActiveTheme(t.id);
      setBase(clone(t));
      setDraft(clone(t));
      toast({ title: "Theme saved", body: name });
    } else {
      const taken = new Set(all.map((t) => t.name));
      let n = name;
      if (taken.has(n)) {
        let i = 2;
        while (taken.has(`${name} ${i}`)) i++;
        n = `${name} ${i}`;
      }
      const t: Theme = { ...draft, id: uid("th_"), name: n, preset: undefined };
      saveCustomTheme(t);
      setActiveTheme(t.id);
      setBase(clone(t));
      setDraft(clone(t));
      toast({ title: "Theme created", body: `${n} is now active.`, tone: "celebrate" });
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="h-section">Theme studio</h2>
          <p className="text-soft text-sm">Make this space feel like yours. Changes preview everywhere as you go.</p>
        </div>
        <button
          className="btn btn-ghost"
          onClick={async () => {
            if (
              !(await confirm({
                title: "Are you sure you want to reset your theme?",
                body: "MyLifeHub switches back to the default Dreamy Blossom theme. Your saved custom themes stay.",
                confirmLabel: "Reset Theme",
                icon: RotateCcw,
              }))
            ) {
              return;
            }
            if (await load(PRESETS[0])) toast({ title: "Back to Dreamy Blossom", tone: "info" });
          }}
        >
          <RotateCcw size={16} /> Reset to default
        </button>
      </div>

      {(dirty || peek) && (
        <div className="glass-strong sticky top-[86px] z-10 mb-4 flex flex-wrap items-center gap-3 !rounded-[var(--r-md)] px-4 py-3 max-md:top-[calc(72px+var(--install-notice-top))]">
          <Eye size={18} className="text-primary flex-none" />
          <p className="min-w-0 flex-1 text-sm">
            {peek ? (
              <>
                Previewing <b>{peek.name}</b>. Apply it or go back.
              </>
            ) : (
              <>
                Previewing unsaved changes to <b>{draft.name}</b>. Leaving this page discards them.
              </>
            )}
          </p>
          {peek ? (
            <>
              <button className="btn btn-ghost btn-sm" onClick={() => setPeek(null)}>
                <X size={14} /> Cancel
              </button>
              <button className="btn btn-primary btn-sm" onClick={() => (load(peek), toast({ title: `${peek.name} applied` }))}>
                <Check size={14} /> Apply
              </button>
            </>
          ) : (
            <>
              <button
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  if (await confirmDiscard()) setDraft(clone(base));
                }}
              >
                Discard
              </button>
              {isCustom && (
                <button className="btn btn-sm" onClick={() => save(true)}>
                  Save as new
                </button>
              )}
              <button className="btn btn-primary btn-sm" onClick={() => save(false)}>
                <Save size={14} /> {isCustom ? "Save changes" : "Save as my theme"}
              </button>
            </>
          )}
        </div>
      )}

      {/* Gallery */}
      <section className="glass panel-pad mb-4">
        <h2 className="h-section mb-1">Themes</h2>
        <p className="text-soft mb-4 text-sm">Click to apply. Hover a theme to preview it, duplicate it, or edit your own.</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
          {all.map((t) => {
            const on = s.themes.activeId === t.id;
            const custom = !t.preset;
            return (
              <div key={t.id} className={cx("group relative rounded-[var(--r-md)] p-1.5 transition-all duration-[var(--t-med)]", on ? "bg-[var(--tint)] shadow-[0_0_0_2px_var(--c-primary)]" : "hover:bg-[var(--tint)]")}>
                <button className="block w-full text-left" onClick={() => load(t).then((ok) => ok && toast({ title: `${t.name} applied` }))} aria-pressed={on}>
                  <ThemeSwatch t={t} />
                  <span className="mt-1.5 flex items-center gap-1.5 px-1 text-body-sm font-medium">
                    {on && <Check size={14} className="text-primary" />}
                    <span className="truncate">{t.name}</span>
                  </span>
                  <span className="text-soft block px-1 text-micro">{custom ? "Your theme" : "Preset"}</span>
                </button>
                <div className="absolute top-3 right-3 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100">
                  <button className="btn glass-strong btn-icon btn-sm" aria-label={`Preview ${t.name}`} data-tip="Preview" onClick={() => setPeek(t)}>
                    <Eye size={14} />
                  </button>
                  <button
                    className="btn glass-strong btn-icon btn-sm"
                    aria-label={`Duplicate ${t.name}`}
                    data-tip="Duplicate"
                    onClick={() => {
                      const copy: Theme = { ...clone(t), id: uid("th_"), name: `${t.name} copy`, preset: undefined };
                      saveCustomTheme(copy);
                      toast({ title: "Theme duplicated", body: copy.name });
                    }}
                  >
                    <Copy size={14} />
                  </button>
                  {custom && (
                    <>
                      <button className="btn glass-strong btn-icon btn-sm" aria-label={`Edit ${t.name}`} data-tip="Edit" onClick={() => load(t).then(() => document.getElementById("editor")?.scrollIntoView({ behavior: "smooth" }))}>
                        <Pencil size={14} />
                      </button>
                      <button
                        className="btn glass-strong btn-icon btn-sm"
                        aria-label={`Delete ${t.name}`}
                        data-tip="Delete"
                        onClick={async () => {
                          if (await confirm({ title: "Are you sure you want to delete this theme?", body: on ? `"${t.name}" will be removed. You're using it now, so MyLifeHub will switch back to Dreamy Blossom.` : `"${t.name}" will be removed.`, confirmLabel: "Delete Theme" })) {
                            deleteCustomTheme(t.id);
                            if (draft.id === t.id) {
                              setBase(clone(PRESETS[0]));
                              setDraft(clone(PRESETS[0]));
                            }
                            toast({ title: "Theme deleted", tone: "info" });
                          }
                        }}
                      >
                        <Trash size={14} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div id="editor" className="grid grid-cols-1 scroll-mt-28 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 grid-cols-1 gap-4">
          <section className="glass panel-pad">
            <div className="mb-4 flex flex-wrap items-end gap-3">
              <div className="min-w-[200px] flex-1">
                <label className="field-label" htmlFor="theme-name">
                  Theme name
                </label>
                <input id="theme-name" className="input font-display text-lead" value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} maxLength={32} />
              </div>
              <button
                className="btn"
                onClick={() => {
                  setDraft((d) => ({ ...d, palette: randomPastelPalette(), name: d.preset ? "My palette" : d.name }));
                  toast({ title: "Fresh palette", body: "Keep shuffling or fine-tune it below." });
                }}
              >
                <WandSparkles size={16} /> Random palette
              </button>
            </div>

            <h3 className="h-card mb-2">Colors</h3>
            <p className="text-soft mb-3 text-sm">{mode === "dark" ? "You're in dark mode — edit the light colors and the dark version follows." : "Dark mode is generated from these colors."}</p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 2xl:grid-cols-3">
              {PALETTE_FIELDS.map((f) => (
                <ColorField key={f.key} label={f.label} hint={f.hint} value={draft.palette[f.key]} original={base.palette[f.key]} onChange={(v) => setPal(f.key, v)} />
              ))}
            </div>

            <div className="glass-soft mt-4 grid grid-cols-1 gap-3 !rounded-[var(--r-md)] p-3.5">
              <p className="flex items-center gap-2 text-sm font-medium">
                <Blend size={16} className="text-primary" /> Mix two presets
              </p>
              <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <div>
                  <span className="field-label">Backgrounds & glass from</span>
                  <Select value={mixA} onChange={setMixA} options={PRESETS.map((p) => ({ value: p.id, label: p.name, color: p.palette.bg2 }))} ariaLabel="Backgrounds from" />
                </div>
                <div>
                  <span className="field-label">Accents from</span>
                  <Select value={mixB} onChange={setMixB} options={PRESETS.map((p) => ({ value: p.id, label: p.name, color: p.palette.primary }))} ariaLabel="Accents from" />
                </div>
                <button
                  className="btn btn-tint"
                  onClick={() => {
                    const a = PRESETS.find((p) => p.id === mixA)!.palette;
                    const b = PRESETS.find((p) => p.id === mixB)!.palette;
                    setDraft((d) => ({
                      ...d,
                      name: d.preset ? `${PRESETS.find((p) => p.id === mixA)!.name.split(" ")[0]} ${PRESETS.find((p) => p.id === mixB)!.name.split(" ")[1]}` : d.name,
                      palette: { bg1: a.bg1, bg2: a.bg2, glass: a.glass, border: a.border, text: a.text, primary: b.primary, secondary: b.secondary, button: b.button, glow: b.glow, grad1: b.grad1, grad2: b.grad2, grad3: a.grad3 },
                    }));
                  }}
                >
                  Combine
                </button>
              </div>
            </div>
          </section>

          <section className="glass panel-pad">
            <h3 className="h-section mb-4">Glass & shape</h3>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Range label="Glass opacity" value={Math.round(draft.style.glass * 100)} min={15} max={90} onChange={(v) => setStyle("glass", v / 100)} format={(v) => `${v}%`} />
              <Range label="Blur" value={draft.style.blur} min={0} max={40} onChange={(v) => setStyle("blur", v)} format={(v) => `${v}px`} />
              <Range label="Corner roundness" value={draft.style.radius} min={6} max={34} onChange={(v) => setStyle("radius", v)} format={(v) => `${v}px`} />
              <Range label="Ambient glow" value={Math.round(draft.style.ambient * 100)} min={0} max={100} onChange={(v) => setStyle("ambient", v / 100)} format={(v) => `${v}%`} />
            </div>
          </section>

          <section className="glass panel-pad">
            <h3 className="h-section mb-3">Background</h3>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              {BG_STYLES.map((b) => {
                const p = draft.palette;
                const on = draft.style.background === b.value;
                const bg: CSSProperties =
                  b.value === "solid"
                    ? { background: `linear-gradient(160deg, ${p.bg1}, ${p.bg2})` }
                    : b.value === "sky"
                      ? { background: `linear-gradient(180deg, ${p.grad1}, ${p.bg1} 70%)` }
                      : b.value === "petals"
                        ? { background: `radial-gradient(${p.secondary} 1.5px, transparent 2px) 0 0/12px 12px, radial-gradient(circle at 20% 20%, ${p.grad1}, transparent 60%), linear-gradient(160deg, ${p.bg1}, ${p.bg2})` }
                        : b.value === "mesh"
                          ? { background: `radial-gradient(circle at 0 0, ${p.grad1}, transparent 55%), radial-gradient(circle at 100% 0, ${p.grad2}, transparent 55%), radial-gradient(circle at 70% 100%, ${p.grad3}, transparent 60%), ${p.bg1}` }
                          : { background: `radial-gradient(circle at 20% 30%, ${p.grad1}, transparent 50%), radial-gradient(circle at 80% 40%, ${p.grad2}, transparent 50%), radial-gradient(circle at 50% 90%, ${p.grad3}, transparent 55%), ${p.bg1}` };
                return (
                  <button key={b.value} className={cx("rounded-[var(--r-sm)] p-1 text-left transition-all", on ? "shadow-[0_0_0_2px_var(--c-primary)]" : "hover:bg-[var(--tint)]")} onClick={() => setStyle("background", b.value)} aria-pressed={on}>
                    <span className="block h-16 rounded-[calc(var(--r-sm)-3px)]" style={bg} />
                    <span className="mt-1 block px-1 text-small font-medium">{b.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="glass panel-pad">
            <h3 className="h-section mb-3">Typography</h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {(Object.keys(FONT_STYLES) as FontStyle[]).map((k) => {
                const f = FONT_STYLES[k];
                const on = draft.style.font === k;
                return (
                  <button key={k} className={cx("glass-soft flex items-center gap-3 !rounded-[var(--r-sm)] p-3 text-left transition-all", on && "!bg-[var(--tint)] shadow-[0_0_0_2px_var(--c-primary)]")} onClick={() => setStyle("font", k)} aria-pressed={on}>
                    <span className="w-14 text-center text-[2rem] leading-none" style={{ fontFamily: f.display, fontVariationSettings: '"SOFT" 100' }}>
                      Aa
                    </span>
                    <span className="min-w-0">
                      <span className="block text-lead font-semibold" style={{ fontFamily: f.display, fontVariationSettings: '"SOFT" 100' }}>
                        {f.label}
                      </span>
                      <span className="text-soft block text-small" style={{ fontFamily: f.body }}>
                        {f.sample}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <StickerDecorSection />

          <section className="glass panel-pad">
            <h3 className="h-section mb-3">Mode & motion</h3>
            <p className="text-soft mb-3 text-sm">These apply to every theme.</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Segmented
                value={s.settings.mode}
                onChange={(v) => updateSettings({ mode: v })}
                className="w-full [&>button]:flex-1"
                ariaLabel="Color mode"
                options={[
                  { value: "light", label: <span className="inline-flex items-center gap-1.5"><Sun size={14} /> Light</span> },
                  { value: "dark", label: <span className="inline-flex items-center gap-1.5"><Moon size={14} /> Dark</span> },
                  { value: "system", label: "Auto" },
                ]}
              />
              <Segmented
                value={s.settings.motion}
                onChange={(v) => updateSettings({ motion: v })}
                className="w-full [&>button]:flex-1"
                ariaLabel="Animation"
                options={[
                  { value: "lively", label: "Lively" },
                  { value: "calm", label: "Calm" },
                  { value: "off", label: "Still" },
                  { value: "system", label: "Device" },
                ]}
              />
            </div>
            <button
              className="btn btn-ghost btn-sm mt-4 max-w-full whitespace-normal text-left"
              onClick={async () => {
                if (
                  !(await confirm({
                    title: "Are you sure you want to reset your settings?",
                    body: "Glass, corner shape and sticker decorations go back to their defaults. Your colours and themes stay.",
                    confirmLabel: "Reset Settings",
                    icon: RotateCcw,
                  }))
                ) {
                  return;
                }
                setDraft((d) => ({ ...d, style: { ...DEFAULT_STYLE } }));
                updateSettings({ stickerDecor: { ...DEFAULT_STICKER_DECOR, selected: [...DEFAULT_STICKER_DECOR.selected] } });
              }}
            >
              <RotateCcw size={14} /> Reset glass, shape and decorations
            </button>
          </section>
        </div>

        <aside className="grid grid-cols-1 gap-4 xl:sticky xl:top-24">
          <LivePreview theme={peek ?? draft} mode={mode} />
          <section className="glass panel-pad">
            <p className="h-card mb-2 flex items-center gap-2">
              <Palette size={16} className="text-primary" /> {dirty ? "Unsaved changes" : "All saved"}
            </p>
            <p className="text-soft mb-3 text-sm">{dirty ? (isCustom ? "Save to keep these changes, or save them as a new theme." : "Presets stay as they are — your edits become a new theme.") : "Pick a theme above or start changing colors."}</p>
            <div className="grid grid-cols-1 gap-2">
              <button className="btn btn-primary" disabled={!dirty} onClick={() => save(false)}>
                <Save size={16} /> {isCustom ? "Save changes" : "Save as my theme"}
              </button>
              <button className="btn" disabled={!dirty} onClick={() => setDraft(clone(base))}>
                Discard changes
              </button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
