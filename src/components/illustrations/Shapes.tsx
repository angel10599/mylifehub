import { useId, type CSSProperties } from "react";
import appLogo from "../../../IMAGE/STICKER BACKGROUND/MyLifeHub-logo-refined.png";
import type { Mood } from "../../data/types";

/**
 * Hand-drawn style decorative shapes. They read colors from the theme so
 * every illustration recolors itself when the theme changes.
 */

type P = { size?: number; className?: string; style?: CSSProperties; color?: string; color2?: string };

export function Flower({ size = 28, className, style, color = "var(--c-secondary)", color2 = "#fff4cf" }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" className={className} style={style} aria-hidden>
      <g transform="translate(20 20)">
        {[0, 72, 144, 216, 288].map((r) => (
          <ellipse key={r} rx="7.2" ry="10.5" cy="-9" fill={color} opacity="0.92" transform={`rotate(${r})`} />
        ))}
        <circle r="5.4" fill={color2} />
        <circle r="2" cx="-1.5" cy="-1.5" fill="white" opacity="0.7" />
      </g>
    </svg>
  );
}

export function Star({ size = 24, className, style, color = "var(--c-primary)" }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" className={className} style={style} aria-hidden>
      <path
        d="M20 4.5c1.1 0 2 .7 2.4 1.7l3 7.5 8 .6c2.2.2 3.1 2.9 1.4 4.3l-6.1 5.2 1.9 7.8c.5 2.1-1.8 3.8-3.7 2.6L20 30l-6.9 4.2c-1.9 1.2-4.2-.5-3.7-2.6l1.9-7.8-6.1-5.2c-1.7-1.4-.8-4.1 1.4-4.3l8-.6 3-7.5c.4-1 1.3-1.7 2.4-1.7Z"
        fill={color}
        stroke="white"
        strokeOpacity="0.6"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Sparkle({ size = 18, className, style, color = "var(--c-primary)" }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} style={style} aria-hidden>
      <path d="M12 1.5c.5 4.6 2.3 7.9 10.5 10.5-8.2 2.6-10 5.9-10.5 10.5C11.5 17.9 9.7 14.6 1.5 12c8.2-2.6 10-5.9 10.5-10.5Z" fill={color} />
    </svg>
  );
}

export function Heart({ size = 22, className, style, color = "var(--c-secondary)" }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" className={className} style={style} aria-hidden>
      <path d="M20 34s-13-7.6-13-17a7 7 0 0 1 13-3.6A7 7 0 0 1 33 17c0 9.4-13 17-13 17Z" fill={color} />
      <ellipse cx="13.5" cy="14.5" rx="2.6" ry="1.6" fill="white" opacity="0.55" transform="rotate(-30 13.5 14.5)" />
    </svg>
  );
}

export function Bow({ size = 30, className, style, color = "var(--c-secondary)" }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 32" className={className} style={style} aria-hidden>
      <path d="M22 15C15 5 4 3 4 11s9 12 18 6Z" fill={color} />
      <path d="M26 15c7-10 18-12 18-4s-9 12-18 6Z" fill={color} />
      <path d="M21 17c-3 5-6 10-8 13l5-1 4-8Z M27 17c3 5 6 10 8 13l-5-1-4-8Z" fill={color} opacity="0.85" />
      <rect x="19.5" y="11.5" width="9" height="8" rx="3.5" fill={color} stroke="white" strokeOpacity="0.5" />
    </svg>
  );
}

export function Cloud({ size = 64, className, style, color = "white", face = false }: P & { face?: boolean }) {
  return (
    <svg width={size} height={size * 0.62} viewBox="0 0 100 62" className={className} style={style} aria-hidden>
      <path
        d="M24 58C11 58 4 50 4 41c0-9 7-16 16-16 1-12 11-21 24-21 10 0 19 6 22 15 2-1 4-1 6-1 12 0 21 9 21 20 0 11-9 20-21 20Z"
        fill={color}
        opacity="0.92"
      />
      {face && (
        <g>
          <ellipse cx="40" cy="38" rx="2.6" ry="3.2" fill="var(--c-text)" opacity="0.8" />
          <ellipse cx="60" cy="38" rx="2.6" ry="3.2" fill="var(--c-text)" opacity="0.8" />
          <path d="M46 44c2.2 2.4 5.8 2.4 8 0" stroke="var(--c-text)" strokeOpacity="0.75" strokeWidth="2" fill="none" strokeLinecap="round" />
          <ellipse cx="33" cy="45" rx="4.5" ry="2.6" fill="var(--c-secondary)" opacity="0.55" />
          <ellipse cx="67" cy="45" rx="4.5" ry="2.6" fill="var(--c-secondary)" opacity="0.55" />
        </g>
      )}
    </svg>
  );
}

export function Sun({ size = 70, className, style }: P) {
  const gid = "sun-g" + useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" className={className} style={style} aria-hidden>
      <defs>
        <radialGradient id={gid} cx="40%" cy="35%">
          <stop offset="0" stopColor="#fff6c9" />
          <stop offset="1" stopColor="#ffc97a" />
        </radialGradient>
      </defs>
      <g stroke="#ffd58f" strokeWidth="4" strokeLinecap="round" opacity="0.8">
        {Array.from({ length: 8 }).map((_, i) => (
          <line key={i} x1="40" y1="6" x2="40" y2="14" transform={`rotate(${i * 45} 40 40)`} />
        ))}
      </g>
      <circle cx="40" cy="40" r="20" fill={`url(#${gid})`} />
      <ellipse cx="33" cy="40" rx="2" ry="2.6" fill="#7a4b2a" opacity="0.7" />
      <ellipse cx="47" cy="40" rx="2" ry="2.6" fill="#7a4b2a" opacity="0.7" />
      <path d="M37 46c1.7 1.6 4.3 1.6 6 0" stroke="#7a4b2a" strokeOpacity="0.7" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      <ellipse cx="29" cy="46" rx="3.4" ry="2" fill="#ff9fb0" opacity="0.6" />
      <ellipse cx="51" cy="46" rx="3.4" ry="2" fill="#ff9fb0" opacity="0.6" />
    </svg>
  );
}

export function Moon({ size = 64, className, style }: P) {
  const gid = "moon-g" + useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" className={className} style={style} aria-hidden>
      <defs>
        <radialGradient id={gid} cx="35%" cy="30%">
          <stop offset="0" stopColor="#fffbe8" />
          <stop offset="1" stopColor="#f4dca0" />
        </radialGradient>
      </defs>
      <path d="M52 10a28 28 0 1 0 18 40A24 24 0 0 1 52 10Z" fill={`url(#${gid})`} />
      <path d="M33 44c0-1.5 1.2-2.4 2.4-2.4M45 44c0-1.5 1.2-2.4 2.4-2.4" stroke="#6b5a3a" strokeOpacity="0.6" strokeWidth="2" fill="none" strokeLinecap="round" />
      <ellipse cx="31" cy="50" rx="3.6" ry="2" fill="#ffaabd" opacity="0.6" />
      <ellipse cx="50" cy="50" rx="3.6" ry="2" fill="#ffaabd" opacity="0.6" />
    </svg>
  );
}

/** A small glass jar mascot used for empty savings states. */
export function JarArt({ size = 96 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <rect x="30" y="14" width="40" height="10" rx="4" fill="var(--c-secondary)" opacity="0.85" />
      <path d="M28 28c0-2 2-4 4-4h36c2 0 4 2 4 4v4c6 4 10 11 10 19v28c0 7-5 12-12 12H30c-7 0-12-5-12-12V51c0-8 4-15 10-19Z" fill="var(--c-glass)" fillOpacity="0.7" stroke="var(--c-primary)" strokeOpacity="0.5" strokeWidth="2" />
      <path d="M20 66c10-4 20 4 30 0s20-4 30 0v13c0 7-5 12-12 12H32c-7 0-12-5-12-12Z" fill="var(--c-primary)" opacity="0.35" />
      <ellipse cx="41" cy="56" rx="2.6" ry="3.2" fill="var(--c-text)" opacity="0.75" />
      <ellipse cx="59" cy="56" rx="2.6" ry="3.2" fill="var(--c-text)" opacity="0.75" />
      <path d="M46 62c2.2 2.2 5.8 2.2 8 0" stroke="var(--c-text)" strokeOpacity="0.7" strokeWidth="2" fill="none" strokeLinecap="round" />
      <ellipse cx="35" cy="63" rx="4" ry="2.3" fill="var(--c-secondary)" opacity="0.6" />
      <ellipse cx="65" cy="63" rx="4" ry="2.3" fill="var(--c-secondary)" opacity="0.6" />
      <path d="M27 42c0-5 3-8 6-9" stroke="white" strokeOpacity="0.8" strokeWidth="3" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export function EnvelopeArt({ size = 96 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <rect x="14" y="28" width="72" height="50" rx="10" fill="var(--c-glass)" fillOpacity="0.85" stroke="var(--c-primary)" strokeOpacity="0.45" strokeWidth="2" />
      <path d="M16 32l34 24 34-24" stroke="var(--c-primary)" strokeOpacity="0.45" strokeWidth="2" fill="none" strokeLinejoin="round" />
      <g transform="translate(50 52)">
        <path d="M0 10s-9-5-9-11a5 5 0 0 1 9-2.5A5 5 0 0 1 9-1c0 6-9 11-9 11Z" fill="var(--c-secondary)" />
      </g>
      <g transform="translate(78 22)">
        <path d="M0-8c.4 3.6 1.8 6 8 8-6.2 2-7.6 4.4-8 8-.4-3.6-1.8-6-8-8 6.2-2 7.6-4.4 8-8Z" fill="var(--c-primary)" opacity="0.8" />
      </g>
    </svg>
  );
}

export function BagArt({ size = 96 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <path d="M36 34v-6a14 14 0 0 1 28 0v6" stroke="var(--c-primary)" strokeOpacity="0.6" strokeWidth="4" fill="none" strokeLinecap="round" />
      <path d="M22 34h56l-4 48c-.4 4-3.7 7-7.7 7H33.7c-4 0-7.3-3-7.7-7Z" fill="var(--c-secondary)" opacity="0.55" />
      <path d="M22 34h56l-1 10H23Z" fill="var(--c-secondary)" opacity="0.5" />
      <ellipse cx="41" cy="60" rx="2.6" ry="3.2" fill="var(--c-text)" opacity="0.75" />
      <ellipse cx="59" cy="60" rx="2.6" ry="3.2" fill="var(--c-text)" opacity="0.75" />
      <path d="M46 66c2.2 2.2 5.8 2.2 8 0" stroke="var(--c-text)" strokeOpacity="0.7" strokeWidth="2" fill="none" strokeLinecap="round" />
      <ellipse cx="35" cy="67" rx="4" ry="2.3" fill="white" opacity="0.5" />
      <ellipse cx="65" cy="67" rx="4" ry="2.3" fill="white" opacity="0.5" />
    </svg>
  );
}

export function NoteArt({ size = 96 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <rect x="24" y="18" width="52" height="66" rx="8" fill="var(--c-glass)" fillOpacity="0.9" stroke="var(--c-primary)" strokeOpacity="0.4" strokeWidth="2" transform="rotate(-4 50 50)" />
      <rect x="38" y="12" width="26" height="10" rx="2" fill="var(--c-secondary)" opacity="0.7" transform="rotate(-8 50 17)" />
      <g stroke="var(--c-primary)" strokeOpacity="0.35" strokeWidth="3" strokeLinecap="round" transform="rotate(-4 50 50)">
        <line x1="34" y1="38" x2="66" y2="38" />
        <line x1="34" y1="49" x2="62" y2="49" />
        <line x1="34" y1="60" x2="54" y2="60" />
      </g>
      <g transform="translate(70 70) rotate(20)">
        <path d="M0-9c.5 4 2 7 9 9-7 2-8.5 5-9 9-.5-4-2-7-9-9 7-2 8.5-5 9-9Z" fill="var(--c-primary)" opacity="0.75" />
      </g>
    </svg>
  );
}

export function CalendarArt({ size = 96 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <rect x="18" y="24" width="64" height="58" rx="12" fill="var(--c-glass)" fillOpacity="0.9" stroke="var(--c-primary)" strokeOpacity="0.4" strokeWidth="2" />
      <path d="M18 36a12 12 0 0 1 12-12h40a12 12 0 0 1 12 12v4H18Z" fill="var(--c-primary)" opacity="0.4" />
      <rect x="33" y="16" width="6" height="14" rx="3" fill="var(--c-secondary)" />
      <rect x="61" y="16" width="6" height="14" rx="3" fill="var(--c-secondary)" />
      <ellipse cx="42" cy="58" rx="2.6" ry="3.2" fill="var(--c-text)" opacity="0.75" />
      <ellipse cx="58" cy="58" rx="2.6" ry="3.2" fill="var(--c-text)" opacity="0.75" />
      <path d="M46 64c2.2 2.2 5.8 2.2 8 0" stroke="var(--c-text)" strokeOpacity="0.7" strokeWidth="2" fill="none" strokeLinecap="round" />
      <ellipse cx="35" cy="65" rx="4" ry="2.3" fill="var(--c-secondary)" opacity="0.55" />
      <ellipse cx="65" cy="65" rx="4" ry="2.3" fill="var(--c-secondary)" opacity="0.55" />
    </svg>
  );
}

export function TargetArt({ size = 96 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <path d="M50 14 C 50 14, 64 30, 64 50 S 50 86, 50 86" stroke="var(--c-primary)" strokeOpacity="0.25" strokeWidth="2" strokeDasharray="4 5" fill="none" />
      <path d="M20 80c10-20 22-28 30-30s18-8 24-24" stroke="var(--c-secondary)" strokeWidth="4" strokeLinecap="round" fill="none" />
      <circle cx="20" cy="80" r="6" fill="var(--c-primary)" opacity="0.6" />
      <circle cx="50" cy="50" r="6" fill="var(--c-primary)" opacity="0.8" />
      <g transform="translate(76 22)">
        <path d="M0-14c1 6 3 10 14 14-11 4-13 8-14 14-1-6-3-10-14-14 11-4 13-8 14-14Z" fill="#f5c76b" />
      </g>
    </svg>
  );
}

/** Kawaii mood faces used in the journal. */
export function MoodFace({ mood, size = 32 }: { mood: Mood; size?: number }) {
  const colors: Record<Mood, string> = {
    radiant: "#ffd76e",
    happy: "#ffb994",
    calm: "#9fe0c4",
    tired: "#a9cbf5",
    low: "#c8c0d8",
    stressed: "#f6a0a0",
  };
  const ink = "#4a3a4f";
  const mouth: Record<Mood, string> = {
    radiant: "M13 21c2.6 3.4 7.4 3.4 10 0",
    happy: "M14 21.5c2.2 2.2 5.8 2.2 8 0",
    calm: "M14.5 22h7",
    tired: "M15 23c1.8-1.4 4.2-1.4 6 0",
    low: "M14 24c2.2-2.2 5.8-2.2 8 0",
    stressed: "M13.5 23.5l2-1.5 2 1.5 2-1.5 2 1.5",
  };
  const eyes =
    mood === "radiant" ? (
      <>
        <path d="M11 16.5c1-1.6 3-1.6 4 0M21 16.5c1-1.6 3-1.6 4 0" stroke={ink} strokeWidth="1.8" fill="none" strokeLinecap="round" />
      </>
    ) : mood === "tired" || mood === "calm" ? (
      <>
        <path d="M11 16.5c1 1.2 3 1.2 4 0M21 16.5c1 1.2 3 1.2 4 0" stroke={ink} strokeWidth="1.8" fill="none" strokeLinecap="round" />
      </>
    ) : (
      <>
        <ellipse cx="13" cy="16" rx="1.6" ry="2" fill={ink} />
        <ellipse cx="23" cy="16" rx="1.6" ry="2" fill={ink} />
      </>
    );
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden>
      <circle cx="18" cy="18" r="16" fill={colors[mood]} />
      <ellipse cx="12" cy="10" rx="4" ry="2.4" fill="white" opacity="0.45" transform="rotate(-25 12 10)" />
      {eyes}
      <path d={mouth[mood]} stroke={ink} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      {mood !== "low" && <ellipse cx="9.5" cy="21" rx="2.6" ry="1.5" fill="#ff8fab" opacity="0.5" />}
      {mood !== "low" && <ellipse cx="26.5" cy="21" rx="2.6" ry="1.5" fill="#ff8fab" opacity="0.5" />}
      {mood === "tired" && <text x="26" y="10" fontSize="7" fill={ink} opacity="0.6" fontFamily="sans-serif">z</text>}
    </svg>
  );
}

/** The official MyLifeHub logo mark (1320x1204 PNG). */
export function Logo({ size = 40, alt = "", className, style, onLoad }: { size?: number; alt?: string; className?: string; style?: CSSProperties; onLoad?: () => void }) {
  const width = Math.round(size * (1320 / 1204));
  return (
    <img
      src={appLogo}
      alt={alt}
      width={width}
      height={size}
      draggable={false}
      className={className}
      onLoad={onLoad}
      style={{
        height: size,
        width: "auto",
        aspectRatio: "1320 / 1204",
        objectFit: "contain",
        display: "block",
        flexShrink: 0,
        ...style,
      }}
    />
  );
}
