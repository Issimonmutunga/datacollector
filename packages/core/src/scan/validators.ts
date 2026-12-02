/**
 * Typed value parsers used by the scan mapper. Each returns a storage value
 * plus a quality factor: 1 = clean parse, <1 = parsed after OCR corrections,
 * null = not parseable as this type.
 */

export interface Parsed {
  value: string;
  display: string;
  quality: number;
  notes: string[];
}

const MONTHS: Record<string, number> = {};
const monthNames: [number, string[]][] = [
  [1, ["jan", "january", "janvier", "janv", "januari"]],
  [2, ["feb", "february", "fevrier", "fev", "fevr", "februari"]],
  [3, ["mar", "march", "mars", "machi"]],
  [4, ["apr", "april", "avril", "avr", "aprili"]],
  [5, ["may", "mai", "mei"]],
  [6, ["jun", "june", "juin", "juni"]],
  [7, ["jul", "july", "juillet", "juil", "julai"]],
  [8, ["aug", "august", "aout", "agosti"]],
  [9, ["sep", "sept", "september", "septembre", "septemba"]],
  [10, ["oct", "october", "octobre", "oktoba"]],
  [11, ["nov", "november", "novembre", "novemba"]],
  [12, ["dec", "december", "decembre", "desemba"]],
];
for (const [n, names] of monthNames) for (const name of names) MONTHS[name] = n;

const pad = (n: number) => String(n).padStart(2, "0");

function validYmd(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= dim;
}

/** Fix common OCR digit confusions inside numeric-looking tokens. */
export function fixDigits(s: string): { text: string; changed: boolean } {
  const map: Record<string, string> = { O: "0", o: "0", D: "0", Q: "0", I: "1", l: "1", i: "1", "|": "1", Z: "2", S: "5", s: "5", B: "8", G: "6", g: "9" };
  let changed = false;
  const text = s.replace(/[OoDQIli|ZSsBGg]/g, (c) => {
    changed = true;
    return map[c]!;
  });
  return { text, changed };
}

/**
 * Dates: dd/mm/yyyy, dd.mm.yyyy, dd-mm-yy, yyyy-mm-dd, "12 Mar 1990",
 * "12 Machi 1990", "March 12, 1990". Day-first is assumed for ambiguous
 * numeric dates (Africa / Europe convention) unless `monthFirst`.
 */
export function parseDate(raw: string, opts: { monthFirst?: boolean; pivotYear?: number } = {}): Parsed | null {
  const notes: string[] = [];
  let quality = 1;
  let s = raw.trim().replace(/\s+/g, " ");

  // Numeric with OCR fixes.
  const numericish = s.replace(/[^0-9A-Za-z|]/g, "");
  if (/^[0-9OoDQIli|ZSsBGg]{6,8}$/.test(numericish) && /\d/.test(numericish) && /[\/.\-\s]/.test(s)) {
    const fixed = fixDigits(s);
    if (fixed.changed) { s = fixed.text; quality *= 0.85; notes.push("corrected OCR digits"); }
  }

  const year4 = (y: number) => {
    if (y >= 100) return y;
    const pivot = opts.pivotYear ?? (new Date().getUTCFullYear() % 100);
    return y > pivot ? 1900 + y : 2000 + y;
  };

  let m = s.match(/^(\d{4})[\/.\- ](\d{1,2})[\/.\- ](\d{1,2})$/);
  if (m) {
    const [y, mo, d] = [+m[1]!, +m[2]!, +m[3]!];
    if (validYmd(y, mo, d)) return { value: `${y}-${pad(mo)}-${pad(d)}`, display: `${y}-${pad(mo)}-${pad(d)}`, quality, notes };
  }

  m = s.match(/^(\d{1,2})[\/.\- ](\d{1,2})[\/.\- ](\d{2}|\d{4})$/);
  if (m) {
    let [a, b] = [+m[1]!, +m[2]!];
    const y = year4(+m[3]!);
    if (m[3]!.length === 2) { quality *= 0.9; notes.push("2-digit year"); }
    let d = opts.monthFirst ? b : a;
    let mo = opts.monthFirst ? a : b;
    if (!validYmd(y, mo, d) && validYmd(y, d, mo)) {
      [d, mo] = [mo, d];
      notes.push("swapped day/month");
    } else if (a <= 12 && b <= 12 && a !== b) {
      quality *= 0.85;
      notes.push("ambiguous day/month order");
    }
    if (validYmd(y, mo, d)) return { value: `${y}-${pad(mo)}-${pad(d)}`, display: `${pad(d)}/${pad(mo)}/${y}`, quality, notes };
  }

  const words = s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[,.]/g, " ").split(/\s+/).filter(Boolean);
  // "12 mar 1990"
  if (words.length === 3) {
    const tries: [string, string, string][] = [
      [words[0]!, words[1]!, words[2]!],
      [words[1]!, words[0]!, words[2]!], // "march 12 1990"
    ];
    for (const [dd, mon, yy] of tries) {
      const mo = MONTHS[mon];
      if (mo && /^\d{1,2}$/.test(dd) && /^\d{2,4}$/.test(yy)) {
        const y = year4(+yy);
        if (validYmd(y, mo, +dd)) return { value: `${y}-${pad(mo)}-${pad(+dd)}`, display: `${pad(+dd)} ${mon} ${y}`, quality, notes };
      }
    }
  }
  return null;
}

export function parseNumber(raw: string, integer = false): Parsed | null {
  const notes: string[] = [];
  let quality = 1;
  // Strip currency / units around the number: keep the first run of tokens that
  // contain at least one real digit ("KSh 1,250" → "1,250", "6 Sons" → "6").
  const tokens = raw.trim().split(/\s+/);
  const start = tokens.findIndex((t) => /\d/.test(t));
  if (start < 0) return null;
  const kept: string[] = [];
  for (let i = start; i < tokens.length && /\d/.test(tokens[i]!); i++) kept.push(tokens[i]!);
  const core = kept.join(" ").match(/[-+]?[0-9OoIlSB][0-9OoIlSB.,']*(\s[0-9]{3}(?![0-9]))*/);
  if (!core) return null;
  let s = core[0].trim();
  const fixed = fixDigits(s);
  if (fixed.changed) {
    s = fixed.text;
    quality *= 0.8;
    notes.push("corrected OCR digits");
  }
  s = s.replace(/[\s']/g, "");
  // 1.234,56 or 1,234.56 or 12,5
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) {
    const decimals = s.length - lastComma - 1;
    // "1,250" is a thousands separator; "12,5" / "1.234,56" use comma decimals.
    s = decimals === 3 && lastDot === -1 ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
  } else {
    s = s.replace(/,/g, "");
  }
  if (!/^[-+]?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (integer) {
    if (!Number.isInteger(n)) {
      quality *= 0.7;
      notes.push("rounded to integer");
    }
    const v = String(Math.round(n));
    return { value: v, display: v, quality, notes };
  }
  return { value: String(n), display: String(n), quality, notes };
}

/**
 * Phone numbers. Defaults to Kenya (+254) for local formats; pass another
 * country calling code for other deployments.
 */
export function parsePhone(raw: string, countryCode = "254"): Parsed | null {
  const digits = raw.replace(/[^\d+]/g, "");
  const notes: string[] = [];
  let e164: string | null = null;
  if (/^\+\d{9,15}$/.test(digits)) e164 = digits;
  else if (/^00\d{9,15}$/.test(digits)) e164 = `+${digits.slice(2)}`;
  else if (new RegExp(`^${countryCode}\\d{8,10}$`).test(digits)) e164 = `+${digits}`;
  else if (/^0\d{9}$/.test(digits)) {
    e164 = `+${countryCode}${digits.slice(1)}`;
    notes.push(`assumed +${countryCode}`);
  } else if (/^[17]\d{8}$/.test(digits) && countryCode === "254") {
    e164 = `+254${digits}`;
    notes.push("assumed +254");
  }
  if (!e164) return null;
  // Local formats rely on the deployment's configured country — a mild discount only.
  return { value: e164, display: e164, quality: notes.length ? 0.98 : 1, notes };
}

export function parseEmail(raw: string): Parsed | null {
  const m = raw.trim().match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
  return m ? { value: m[0].toLowerCase(), display: m[0], quality: 1, notes: [] } : null;
}

export function parseText(raw: string): Parsed | null {
  const v = raw.trim().replace(/\s+/g, " ").replace(/^[:\-–—.\s]+/, "");
  return v ? { value: v, display: v, quality: 1, notes: [] } : null;
}
