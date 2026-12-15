import { ArrowRight, ChevronDown, ImagePlus, Link2, Trash, Upload, type LucideIcon } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  MAX_SINGLE_FILE_BYTES,
  canFitUpload,
  formatFileSize,
  formatQuotaSummary,
  imageBytes,
  isBase64Image,
} from "../../data/storageQuota";
import { linkTooLong, linkTooLongMessage, normalizeLinkScheme } from "../../data/limits";
import { resolveImageSrc, useStorageState } from "../../data/store";
import { cx } from "../../lib/format";
import { BagArt, CalendarArt, Cloud, EnvelopeArt, JarArt, NoteArt, Sparkle, TargetArt } from "../illustrations/Shapes";
import { ProgressBar } from "./Progress";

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

export function PageHeader({ title, subtitle, actions, actionsClassName, art }: { title: string; subtitle?: ReactNode; actions?: ReactNode; actionsClassName?: string; art?: ReactNode }) {
  return (
    <header className="relative mb-6 flex flex-wrap items-end justify-between gap-5 pt-2 sm:mb-7">
      <div className="relative min-w-0">
        {art && <div className="pointer-events-none absolute -top-5 -left-4 opacity-80">{art}</div>}
        <h1 className="h-page relative">{title}</h1>
        {subtitle && <p className="text-soft mt-2 text-body leading-relaxed">{subtitle}</p>}
      </div>
      {actions && <div className={cx("flex flex-wrap items-center gap-2.5", actionsClassName)}>{actions}</div>}
    </header>
  );
}

/** A panel's "See all" link to the full list. `ariaLabel` names what it lists when several are on one page (it should start with the visible label). */
export function SeeAll({ to, label = "See all", ariaLabel, className }: { to: string; label?: string; ariaLabel?: string; className?: string }) {
  return (
    <Link to={to} aria-label={ariaLabel} className={cx("btn btn-ghost btn-sm text-soft group -mr-1.5 flex-none", className)}>
      {label} <ArrowRight size={14} aria-hidden="true" className="transition-transform duration-[var(--t-fast)] group-hover:translate-x-0.5" />
    </Link>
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

/** Downscale an uploaded image so it fits within Firestore's per-file ceiling and user storage budget. */
export function resizeImage(file: File, max = 720, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("decode"));
      img.onload = () => {
        const renderAt = (maxDim: number, q: number): string => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("canvas");
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL("image/jpeg", q);
        };

        try {
          let dataUrl = renderAt(max, quality);
          if (imageBytes(dataUrl) > MAX_SINGLE_FILE_BYTES) {
            dataUrl = renderAt(max, Math.min(quality, 0.65));
          }
          if (imageBytes(dataUrl) > MAX_SINGLE_FILE_BYTES) {
            dataUrl = renderAt(Math.min(max, 560), 0.62);
          }
          if (imageBytes(dataUrl) > MAX_SINGLE_FILE_BYTES) {
            return reject(new Error("too-large"));
          }
          resolve(dataUrl);
        } catch (err) {
          reject(err instanceof Error ? err : new Error("canvas"));
        }
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export function ImagePicker({
  value,
  onChange,
  label = "Image",
  replacedBytes = 0,
}: {
  value?: string;
  onChange: (v: string | undefined) => void;
  label?: string;
  /** Byte size already occupied in cloud storage by the item being edited, if any. */
  replacedBytes?: number;
}) {
  const [mode, setMode] = useState<"upload" | "link">("upload");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { files, quota } = useStorageState();

  const resolvedPreview = resolveImageSrc(value, files);
  const effectiveUsed = quota.usedBytes + quota.legacyOverflowBytes;
  const pendingBytes = isBase64Image(value) ? imageBytes(value) : 0;
  const isStagedUpload = pendingBytes > 0;
  const isExternalLink = Boolean(value && !value.startsWith("file:") && !pendingBytes);
  const projectedUsed = isStagedUpload
    ? Math.max(0, effectiveUsed - replacedBytes) + pendingBytes
    : !value && replacedBytes > 0
      ? Math.max(0, effectiveUsed - replacedBytes)
      : isExternalLink && replacedBytes > 0
        ? Math.max(0, effectiveUsed - replacedBytes)
        : effectiveUsed;
  const quotaPct = Math.min(100, (projectedUsed / quota.limitBytes) * 100);
  const barColor = quotaPct >= 95 ? "var(--c-danger)" : quotaPct >= 80 ? "#e59a3a" : "var(--c-primary)";
  const availableForItem = Math.max(0, quota.limitBytes - Math.max(0, effectiveUsed - replacedBytes));

  const onFile = async (f?: File) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return setError("Choose an image file (JPG, PNG, WebP or GIF).");
    if (f.size > 12 * 1024 * 1024) return setError("That image is over 12 MiB. Choose a smaller one.");
    setBusy(true);
    setError(null);
    try {
      const dataUrl = await resizeImage(f);
      const bytes = imageBytes(dataUrl);
      const fit = canFitUpload(effectiveUsed, bytes, replacedBytes, quota.limitBytes);
      if (!fit.ok) {
        setError(
          `Not enough cloud storage (${formatQuotaSummary(effectiveUsed, quota.limitBytes)}). This image is ${formatFileSize(bytes)}, leaving ${formatFileSize(availableForItem)} free. Delete an existing image in Settings or choose a smaller one.`,
        );
        return;
      }
      onChange(dataUrl);
    } catch (err) {
      if (err instanceof Error && err.message === "too-large") {
        setError(`That image is too detailed to fit under ${formatFileSize(MAX_SINGLE_FILE_BYTES)} per file.`);
      } else {
        setError("That image couldn't be opened. Try a different file.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <span className="field-label !mb-0">{label}</span>
        <span className="text-soft text-caption tabular-nums">
          Cloud storage: {formatQuotaSummary(projectedUsed, quota.limitBytes)}
          {isStagedUpload ? ` (+${formatFileSize(pendingBytes)})` : ""}
        </span>
      </div>
      <div className="mb-2">
        <ProgressBar value={quotaPct} color={barColor} thin label="Cloud storage usage" />
        {isStagedUpload && (
          <p className="text-soft mt-1 text-caption">Image will be uploaded when you save.</p>
        )}
      </div>
      {value ? (
        <div className="relative overflow-hidden rounded-[var(--r-sm)] border border-[var(--line)]">
          <img
            src={resolvedPreview}
            alt=""
            className="h-40 w-full object-cover"
            onError={() => setError("This image link didn't load. Check the address or upload a file.")}
          />
          <button
            type="button"
            className="btn btn-sm glass-strong absolute top-2 right-2"
            onClick={() => {
              onChange(undefined);
              setError(null);
            }}
          >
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
              <span className="text-soft text-xs">
                Counts toward your account's 5 MiB cloud image allowance ({formatFileSize(availableForItem)} left)
              </span>
            </button>
          ) : (
            <div className="flex gap-2">
              <input className="input" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Image link" />
              <button
                type="button"
                className="btn btn-tint"
                disabled={!/^https?:\/\/.+/i.test(url.trim())}
                onClick={() => {
                  const link = normalizeLinkScheme(url.trim());
                  // The cloud refuses longer links; say so instead of saving one it won't keep.
                  if (linkTooLong(link)) {
                    setError(linkTooLongMessage(link));
                    return;
                  }
                  onChange(link);
                  setUrl("");
                  setError(null);
                }}
              >
                Use link
              </button>
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              onFile(e.target.files?.[0] ?? undefined);
              e.target.value = "";
            }}
          />
        </div>
      )}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

/** Image that shows a shimmer while loading and a soft illustrated fallback. */
export function SoftImage({ src, alt, className, fallback }: { src?: string; alt: string; className?: string; fallback: ReactNode }) {
  const { files } = useStorageState();
  const resolved = resolveImageSrc(src, files);
  const [state, setState] = useState<"loading" | "ok" | "error">(resolved ? "loading" : "error");
  useEffect(() => {
    setState(resolved ? "loading" : "error");
  }, [resolved]);
  if (!resolved || state === "error") return <>{fallback}</>;
  return (
    <div className={cx("relative overflow-hidden", className)}>
      {state === "loading" && <div className="skeleton absolute inset-0" />}
      <img src={resolved} alt={alt} className="h-full w-full object-cover" onLoad={() => setState("ok")} onError={() => setState("error")} />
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
 *
 * `firstParagraph`: the collapsed view shows only the text before the first blank line (still
 * capped at `lines`), so a multi-paragraph entry previews its opening paragraph. Expanded, the full
 * text shows with its line breaks and blank lines. `moreLabel` / `lessLabel` / `toggleClassName`
 * restyle the toggle; without them it looks and reads as before.
 */
export function ExpandableText({
  text,
  lines = 2,
  className,
  firstParagraph,
  moreLabel = "Show more",
  lessLabel = "Show less",
  toggleClassName,
}: {
  text: string;
  lines?: 1 | 2 | 3 | 6;
  className?: string;
  firstParagraph?: boolean;
  moreLabel?: string;
  lessLabel?: string;
  toggleClassName?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const trimmed = text.trim();
  const preview = firstParagraph ? trimmed.split(/\n[ \t]*\n/)[0] : text;
  const hiddenParagraphs = firstParagraph && preview.length < trimmed.length;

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
  const showToggle = expanded || overflows || hiddenParagraphs;

  return (
    <div className="min-w-0">
      <p id={id} ref={ref} className={cx("wrap-anywhere whitespace-pre-line", !expanded && CLAMP_CLS[lines], className)}>
        {expanded ? text : preview}
      </p>
      {showToggle && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          aria-expanded={expanded}
          aria-controls={id}
          className={cx("mt-1 inline-flex items-center text-caption font-semibold text-primary hover:underline focus-visible:underline", toggleClassName)}
        >
          {expanded ? lessLabel : moreLabel}
          {toggleClassName && <ChevronDown size={15} aria-hidden="true" className={cx("transition-transform duration-[var(--t-fast)]", expanded && "rotate-180")} />}
        </button>
      )}
    </div>
  );
}
