import { ImagePlus, Link2, Trash, Upload, type LucideIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "../../lib/format";
import { BagArt, CalendarArt, Cloud, EnvelopeArt, Flower, JarArt, NoteArt, Sparkle, TargetArt } from "../illustrations/Shapes";

const ART = {
  jar: JarArt,
  envelope: EnvelopeArt,
  bag: BagArt,
  note: NoteArt,
  calendar: CalendarArt,
  target: TargetArt,
  cloud: ({ size = 96 }: { size?: number }) => <Cloud size={size * 1.2} face color="var(--c-glass)" />,
};
export type ArtName = keyof typeof ART;

export function EmptyState({ art = "cloud", title, body, action, compact }: { art?: ArtName; title: string; body?: string; action?: ReactNode; compact?: boolean }) {
  const A = ART[art];
  return (
    <div className={cx("empty", compact && "!py-5")}>
      <div className="bob relative">
        <A size={compact ? 64 : 92} />
        <Sparkle size={12} className="absolute -top-1 -right-2" color="var(--c-secondary)" />
      </div>
      <p className="h-card mt-1">{title}</p>
      {body && <p className="text-soft max-w-[34ch] text-sm">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, art }: { title: string; subtitle?: ReactNode; actions?: ReactNode; art?: ReactNode }) {
  return (
    <header className="relative mb-5 flex flex-wrap items-end justify-between gap-4 pt-2">
      <div className="relative min-w-0">
        {art && <div className="pointer-events-none absolute -top-5 -left-4 opacity-80">{art}</div>}
        <h1 className="h-page relative">{title}</h1>
        {subtitle && <p className="text-soft mt-1.5 text-[0.95rem]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function IconBadge({ icon: Icon, color, size = 38, iconSize, className, style }: { icon: LucideIcon; color: string; size?: number; iconSize?: number; className?: string; style?: CSSProperties }) {
  return (
    <span
      className={cx("grid flex-none place-items-center rounded-[var(--r-sm)]", className)}
      style={{
        width: size,
        height: size,
        background: `linear-gradient(140deg, color-mix(in srgb, ${color} 26%, var(--c-glass)), color-mix(in srgb, ${color} 14%, transparent))`,
        color: `color-mix(in srgb, ${color} 70%, var(--c-text))`,
        boxShadow: `inset 0 1px 0 var(--hi)`,
        ...style,
      }}
    >
      <Icon size={iconSize ?? Math.round(size * 0.47)} />
    </span>
  );
}

export function Tag({ color, children, icon: Icon }: { color?: string; children: ReactNode; icon?: LucideIcon }) {
  return (
    <span className="tag" style={color ? ({ ["--tag" as string]: color } as CSSProperties) : undefined}>
      {Icon && <Icon size={12} />}
      {children}
    </span>
  );
}

/** Themed loading animation: a slowly blooming flower. */
export function LoadingBloom({ label = "Loading" }: { label?: string }) {
  return (
    <div className="grid min-h-[50vh] place-items-center" role="status" aria-label={label}>
      <div className="flex flex-col items-center gap-3">
        <div style={{ animation: "bloom 2.2s ease-in-out infinite" }}>
          <Flower size={56} />
        </div>
        <span className="text-soft text-sm">{label}…</span>
      </div>
    </div>
  );
}

/** Downscale an uploaded image so it fits comfortably in local storage. */
export function resizeImage(file: File, max = 720, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("decode"));
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("canvas"));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export function ImagePicker({ value, onChange, label = "Image" }: { value?: string; onChange: (v: string | undefined) => void; label?: string }) {
  const [mode, setMode] = useState<"upload" | "link">("upload");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = async (f?: File) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return setError("Choose an image file (JPG, PNG, WebP or GIF).");
    if (f.size > 12 * 1024 * 1024) return setError("That image is over 12 MB. Choose a smaller one.");
    setBusy(true);
    setError(null);
    try {
      onChange(await resizeImage(f));
    } catch {
      setError("That image couldn't be opened. Try a different file.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <span className="field-label">{label}</span>
      {value ? (
        <div className="relative overflow-hidden rounded-[var(--r-sm)] border border-[var(--line)]">
          <img src={value} alt="" className="h-40 w-full object-cover" onError={() => setError("This image link didn't load. Check the address or upload a file.")} />
          <button type="button" className="btn btn-sm glass-strong absolute top-2 right-2" onClick={() => onChange(undefined)}>
            <Trash size={14} /> Remove
          </button>
        </div>
      ) : (
        <div className="rounded-[var(--r-sm)] border border-dashed border-[var(--line-strong)] p-3">
          <div className="mb-2 flex gap-1.5">
            <button type="button" className="chip" aria-pressed={mode === "upload"} onClick={() => setMode("upload")}>
              <Upload size={14} /> Upload
            </button>
            <button type="button" className="chip" aria-pressed={mode === "link"} onClick={() => setMode("link")}>
              <Link2 size={14} /> Paste a link
            </button>
          </div>
          {mode === "upload" ? (
            <button
              type="button"
              className="flex w-full flex-col items-center gap-1 rounded-[var(--r-xs)] py-4 text-sm transition-colors hover:bg-[var(--tint)]"
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                onFile(e.dataTransfer.files[0]);
              }}
              disabled={busy}
            >
              <ImagePlus size={22} className="text-primary" />
              <span className="font-medium">{busy ? "Preparing image…" : "Choose or drop an image"}</span>
              <span className="text-soft text-xs">It's resized and kept on this device</span>
            </button>
          ) : (
            <div className="flex gap-2">
              <input className="input" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Image link" />
              <button
                type="button"
                className="btn btn-tint"
                disabled={!/^https?:\/\/.+/i.test(url.trim())}
                onClick={() => {
                  onChange(url.trim());
                  setUrl("");
                  setError(null);
                }}
              >
                Use link
              </button>
            </div>
          )}
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => onFile(e.target.files?.[0] ?? undefined)} />
        </div>
      )}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

/** Image that shows a shimmer while loading and a soft illustrated fallback. */
export function SoftImage({ src, alt, className, fallback }: { src?: string; alt: string; className?: string; fallback: ReactNode }) {
  const [state, setState] = useState<"loading" | "ok" | "error">(src ? "loading" : "error");
  if (!src || state === "error") return <>{fallback}</>;
  return (
    <div className={cx("relative overflow-hidden", className)}>
      {state === "loading" && <div className="skeleton absolute inset-0" />}
      <img src={src} alt={alt} className="h-full w-full object-cover" onLoad={() => setState("ok")} onError={() => setState("error")} />
    </div>
  );
}

const CLAMP_CLS: Record<1 | 2 | 3 | 6, string> = {
  1: "line-clamp-1",
  2: "line-clamp-2",
  3: "line-clamp-3",
  6: "line-clamp-6",
};

/**
 * Displays complete short text or collapses long notes with an inline
 * "Show more / Show less" toggle without altering stored content.
 */
export function ExpandableText({ text, lines = 2, className }: { text: string; lines?: 1 | 2 | 3 | 6; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 2);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, lines, expanded]);

  if (!text) return null;
  const showToggle = expanded || overflows;

  return (
    <div className="min-w-0">
      <p ref={ref} className={cx("break-words whitespace-pre-line", !expanded && CLAMP_CLS[lines], className)}>
        {text}
      </p>
      {showToggle && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          aria-expanded={expanded}
          className="mt-1 inline-flex items-center text-[0.76rem] font-semibold text-primary hover:underline focus-visible:underline"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
