let currency = "PHP";
let nf: Intl.NumberFormat | null = null;
let nfCompact: Intl.NumberFormat | null = null;

export const CURRENCIES = [
  { code: "PHP", label: "Philippine peso (₱)" },
  { code: "USD", label: "US dollar ($)" },
  { code: "EUR", label: "Euro (€)" },
  { code: "GBP", label: "British pound (£)" },
  { code: "JPY", label: "Japanese yen (¥)" },
  { code: "KRW", label: "Korean won (₩)" },
  { code: "SGD", label: "Singapore dollar (S$)" },
  { code: "AUD", label: "Australian dollar (A$)" },
  { code: "CAD", label: "Canadian dollar (C$)" },
];

export function setCurrency(code: string) {
  if (code === currency && nf) return;
  currency = code;
  nf = null;
  nfCompact = null;
}

export function money(amount: number, opts: { decimals?: boolean } = {}) {
  const showDecimals = opts.decimals ?? !Number.isInteger(amount);
  if (!nf) {
    nf = new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (!showDecimals) {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
  }
  return nf.format(amount);
}

/** Money in or out with its sign: "+₱1,700", "−₱200" (a real minus sign) or "₱0". */
export function signedMoney(amount: number, opts: { decimals?: boolean } = {}) {
  const sign = amount > 0 ? "+" : amount < 0 ? "\u2212" : "";
  return sign + money(Math.abs(amount), { decimals: opts.decimals ?? !Number.isInteger(amount) });
}

export function moneyCompact(amount: number) {
  if (!nfCompact) {
    nfCompact = new Intl.NumberFormat(undefined, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 });
  }
  return nfCompact.format(amount);
}

export function currencySymbol() {
  const parts = new Intl.NumberFormat(undefined, { style: "currency", currency }).formatToParts(0);
  return parts.find((p) => p.type === "currency")?.value ?? currency;
}

export function pct(n: number) {
  return `${Math.round(n)}%`;
}

export function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

export function plural(n: number, one: string, many = one + "s") {
  return `${n} ${n === 1 ? one : many}`;
}

export function uid(prefix = "") {
  return prefix + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
}

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}
