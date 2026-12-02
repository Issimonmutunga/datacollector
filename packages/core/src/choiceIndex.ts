import { allLabels, type Choice } from "./form";
import { lexicalSimilarity, trigrams } from "./similarity";
import { normalize, tokenPrefixMatch } from "./text";

export interface ChoiceHit {
  choice: Choice;
  score: number;
  matchedText: string;
  kind: "exact" | "prefix" | "token-prefix" | "fuzzy";
}

interface Entry {
  choice: Choice;
  /** Normalised searchable strings: every label language + name + synonyms column. */
  texts: string[];
}

/**
 * Fast typo-tolerant search over large choice lists (100k+ rows).
 * Addresses the ODK / Kobo pain point where select_one_from_file lists of
 * 15k–180k rows lag or crash low-end phones.
 *
 * Strategy: inverted trigram index → candidate set by trigram overlap →
 * exact/prefix/token-prefix tiers → Jaro-Winkler/Dice re-scoring on the
 * short candidate list only.
 */
export class ChoiceIndex {
  private entries: Entry[] = [];
  private postings = new Map<string, number[]>();

  constructor(choices: Choice[]) {
    choices.forEach((choice, i) => {
      const texts = new Set<string>();
      for (const l of allLabels(choice.label)) texts.add(normalize(l));
      texts.add(normalize(choice.name.replace(/_/g, " ")));
      const syn = choice.extra["synonyms"] ?? choice.extra["fastmapper::synonyms"];
      if (syn) syn.split(";").forEach((s) => texts.add(normalize(s)));
      const list = [...texts].filter(Boolean);
      this.entries.push({ choice, texts: list });
      const grams = new Set<string>();
      for (const t of list) for (const g of trigrams(t)) grams.add(g);
      for (const g of grams) {
        let p = this.postings.get(g);
        if (!p) this.postings.set(g, (p = []));
        p.push(i);
      }
    });
  }

  get size(): number {
    return this.entries.length;
  }

  search(query: string, opts: { limit?: number; allow?: (c: Choice) => boolean; minScore?: number } = {}): ChoiceHit[] {
    const limit = opts.limit ?? 10;
    const minScore = opts.minScore ?? 0.55;
    const q = normalize(query);
    if (!q) return [];

    // 1) Candidate generation via trigram overlap counts.
    const counts = new Map<number, number>();
    const qGrams = trigrams(q);
    for (const g of qGrams) {
      const p = this.postings.get(g);
      if (!p) continue;
      for (const idx of p) counts.set(idx, (counts.get(idx) ?? 0) + 1);
    }
    const minOverlap = q.length <= 3 ? 1 : Math.max(1, Math.floor(qGrams.size * 0.3));
    const candidates: number[] = [];
    for (const [idx, c] of counts) if (c >= minOverlap) candidates.push(idx);
    // Keep the strongest few hundred by overlap before detailed scoring.
    candidates.sort((a, b) => counts.get(b)! - counts.get(a)!);
    const shortlist = candidates.slice(0, 400);

    // 2) Detailed scoring.
    const hits: ChoiceHit[] = [];
    for (const idx of shortlist) {
      const e = this.entries[idx]!;
      if (opts.allow && !opts.allow(e.choice)) continue;
      let best: ChoiceHit | undefined;
      for (const t of e.texts) {
        let score: number;
        let kind: ChoiceHit["kind"];
        if (t === q) { score = 1; kind = "exact"; }
        else if (t.startsWith(q)) { score = 0.95 - Math.min(0.1, (t.length - q.length) * 0.002); kind = "prefix"; }
        else if (tokenPrefixMatch(q, t)) { score = 0.88; kind = "token-prefix"; }
        else {
          // Compare against the same-length prefix as well, so partial typing still fuzzy-matches.
          const head = t.slice(0, q.length + 1);
          score = Math.max(lexicalSimilarity(q, t), lexicalSimilarity(q, head) * 0.92) * 0.85;
          kind = "fuzzy";
        }
        if (!best || score > best.score) best = { choice: e.choice, score, matchedText: t, kind };
      }
      if (best && best.score >= minScore) hits.push(best);
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, limit);
  }
}
