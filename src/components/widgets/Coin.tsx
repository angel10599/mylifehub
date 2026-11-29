import { useId } from "react";

/** A small kawaii coin used on money screens. */
export function Coin({ size = 64 }: { size?: number }) {
  const gid = "coin-g" + useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className="bob flex-none">
      <defs>
        <radialGradient id={gid} cx="38%" cy="32%">
          <stop offset="0" stopColor="#fff3c4" />
          <stop offset="1" stopColor="#f2c25a" />
        </radialGradient>
      </defs>
      <ellipse cx="32" cy="58" rx="16" ry="3" fill="#e9a312" opacity="0.2" />
      <circle cx="32" cy="30" r="24" fill="#e7ac3c" />
      <circle cx="32" cy="28" r="23" fill={`url(#${gid})`} />
      <circle cx="32" cy="28" r="17" fill="none" stroke="#e2a637" strokeOpacity="0.6" strokeWidth="2" strokeDasharray="3 3" />
      <ellipse cx="26" cy="27" rx="2.2" ry="2.8" fill="#6b4a1f" />
      <ellipse cx="38" cy="27" rx="2.2" ry="2.8" fill="#6b4a1f" />
      <path d="M29 33c1.8 1.8 4.2 1.8 6 0" stroke="#6b4a1f" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      <ellipse cx="21" cy="33" rx="3.4" ry="2" fill="#ff9fb0" opacity="0.6" />
      <ellipse cx="43" cy="33" rx="3.4" ry="2" fill="#ff9fb0" opacity="0.6" />
      <path d="M19 17c2-3 5-5 8-6" stroke="white" strokeOpacity="0.8" strokeWidth="3" strokeLinecap="round" fill="none" />
    </svg>
  );
}
