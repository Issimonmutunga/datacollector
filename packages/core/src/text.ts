/**
 * Text normalisation shared by autocomplete, choice search and scan mapping.
 * Everything here is locale-light and dependency-free so it runs identically
 * on Hermes (React Native), Node and the browser.
 */

const COMBINING_MARKS = /[̀-ͯ]/g;

/** Lowercase, strip accents, turn punctuation into spaces, collapse whitespace. */
export function normalize(input: string): string {
  return input
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Normalise and remove *all* separators ("D.O.B" → "dob", "ID No." → "idno"). */
export function compact(input: string): string {
  return normalize(input).replace(/ /g, "");
}

export function tokenize(input: string): string[] {
  const n = normalize(input);
  return n.length ? n.split(" ") : [];
}

const HONORIFICS = new Set([
  "mr", "mrs", "ms", "miss", "dr", "prof", "rev", "hon",
  "mama", "baba", "mzee", "bi", "bw", "bwana", "mwalimu",
  "m", "mme", "mlle", // French
]);

/**
 * Phonetic-ish key for personal names, tuned for East-African / Bantu spelling
 * variation as well as English: drops honorifics, r/l merge, ch/sh/j merge,
 * collapses doubled letters and aspirated digraphs.
 *   "Mama Wanjiru"  → "wanjilu"
 *   "Wanjiiru"      → "wanjilu"
 *   "Otieno"/"Otyeno" → "otieno"/"otieno"
 */
export function nameKey(input: string): string {
  return tokenize(input)
    .filter((t) => !HONORIFICS.has(t))
    .map((t) =>
      t
        .replace(/ph/g, "f")
        .replace(/th/g, "t")
        .replace(/dh/g, "d")
        .replace(/(ch|sh|j)/g, "j")
        .replace(/r/g, "l")
        .replace(/y(?=[aeiou])/g, "i")
        .replace(/(.)\1+/g, "$1"),
    )
    .join(" ");
}

/** True if every token of `prefix` is a prefix of some token in `text` (order-free). */
export function tokenPrefixMatch(prefixNorm: string, textNorm: string): boolean {
  if (!prefixNorm) return true;
  const textTokens = textNorm.split(" ");
  return prefixNorm.split(" ").every((p) => textTokens.some((t) => t.startsWith(p)));
}
