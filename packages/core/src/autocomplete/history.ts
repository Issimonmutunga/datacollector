import type { FormField, FormSchema, RecordValues } from "../form";
import { normalize } from "../text";

/**
 * Per-collector usage memory, learned from their own submissions on-device.
 * Serialisable to JSON so the app can persist it in SQLite / MMKV.
 */

export interface UsageStat {
  value: string;
  count: number;
  /** Exponentially-decayed use score as of `lastUsed`. */
  decayed: number;
  lastUsed: number; // epoch ms
}

export interface HistorySnapshot {
  version: 1;
  halfLifeDays: number;
  values: Record<string, UsageStat[]>;
  conditional: Record<string, Record<string, number>>;
  bigrams: Record<string, Record<string, number>>;
  last: Record<string, string>;
}

const MAX_VALUE_LEN = 80;
const PARENT_TYPES = new Set(["select_one", "text", "integer"]);
/** Answers that are never worth suggesting again (coordinates, media paths). */
const NO_HISTORY_TYPES = new Set(["geopoint", "geotrace", "geoshape", "image", "audio"]);

export class HistoryStore {
  private values = new Map<string, Map<string, UsageStat>>();
  /** key `${form}|${field}|${parent}=${parentValue}` → value → count */
  private conditional = new Map<string, Map<string, number>>();
  /** key `${form}|${field}|${prevWord}` → nextWord → count */
  private bigrams = new Map<string, Map<string, number>>();
  private last = new Map<string, string>();
  private readonly lambda: number;

  constructor(readonly halfLifeDays = 14) {
    this.lambda = Math.LN2 / (halfLifeDays * 86_400_000);
  }

  private static fk(formId: string, field: string) {
    return `${formId}|${field}`;
  }

  /** Learn from a finalised record. */
  recordSubmission(form: FormSchema, record: RecordValues, now = Date.now()): void {
    const answered = form.fields.filter((f) => {
      const v = record[f.name];
      return v !== undefined && v !== "" && v.length <= MAX_VALUE_LEN && !NO_HISTORY_TYPES.has(f.type);
    });
    for (const f of answered) {
      const v = record[f.name]!;
      this.bump(form.id, f, v, now);
      if (f.type === "text") this.learnBigrams(form.id, f.name, v);
    }
    // Conditional co-occurrence against "categorical-ish" parents.
    const parents = answered.filter((f) => PARENT_TYPES.has(f.type));
    for (const f of answered) {
      for (const p of parents) {
        if (p.name === f.name) continue;
        const key = `${form.id}|${f.name}|${p.name}=${record[p.name]}`;
        let m = this.conditional.get(key);
        if (!m) this.conditional.set(key, (m = new Map()));
        const v = record[f.name]!;
        m.set(v, (m.get(v) ?? 0) + 1);
      }
    }
  }

  private bump(formId: string, f: FormField, value: string, now: number) {
    const key = HistoryStore.fk(formId, f.name);
    let m = this.values.get(key);
    if (!m) this.values.set(key, (m = new Map()));
    const s = m.get(value);
    if (s) {
      s.decayed = s.decayed * Math.exp(-this.lambda * Math.max(0, now - s.lastUsed)) + 1;
      s.count++;
      s.lastUsed = now;
    } else {
      m.set(value, { value, count: 1, decayed: 1, lastUsed: now });
    }
    this.last.set(key, value);
  }

  private learnBigrams(formId: string, field: string, text: string) {
    const words = ["<s>", ...normalize(text).split(" ").filter(Boolean)];
    for (let i = 1; i < words.length; i++) {
      const key = `${formId}|${field}|${words[i - 1]}`;
      let m = this.bigrams.get(key);
      if (!m) this.bigrams.set(key, (m = new Map()));
      m.set(words[i]!, (m.get(words[i]!) ?? 0) + 1);
    }
  }

  /** Values for a field ranked by recency-weighted frequency. */
  topValues(formId: string, field: string, now = Date.now()): { value: string; score: number; count: number }[] {
    const m = this.values.get(HistoryStore.fk(formId, field));
    if (!m) return [];
    return [...m.values()]
      .map((s) => ({ value: s.value, count: s.count, score: s.decayed * Math.exp(-this.lambda * Math.max(0, now - s.lastUsed)) }))
      .sort((a, b) => b.score - a.score);
  }

  lastValue(formId: string, field: string): string | undefined {
    return this.last.get(HistoryStore.fk(formId, field));
  }

  /**
   * P(value | answered parents), naive-Bayes style sum of per-parent
   * conditional frequencies. Returns values ranked by evidence.
   */
  conditionalValues(form: FormSchema, field: string, record: RecordValues): { value: string; score: number }[] {
    const acc = new Map<string, number>();
    for (const p of form.fields) {
      if (p.name === field || !PARENT_TYPES.has(p.type)) continue;
      const pv = record[p.name];
      if (pv === undefined || pv === "") continue;
      const m = this.conditional.get(`${form.id}|${field}|${p.name}=${pv}`);
      if (!m) continue;
      let total = 0;
      for (const c of m.values()) total += c;
      for (const [v, c] of m) acc.set(v, (acc.get(v) ?? 0) + c / total);
    }
    return [...acc.entries()].map(([value, score]) => ({ value, score })).sort((a, b) => b.score - a.score);
  }

  nextWords(formId: string, field: string, prevWord: string): { word: string; count: number }[] {
    const m = this.bigrams.get(`${formId}|${field}|${prevWord || "<s>"}`);
    if (!m) return [];
    return [...m.entries()].map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count);
  }

  toJSON(): HistorySnapshot {
    const mapOfMaps = (src: Map<string, Map<string, number>>) =>
      Object.fromEntries([...src].map(([k, m]) => [k, Object.fromEntries(m)]));
    return {
      version: 1,
      halfLifeDays: this.halfLifeDays,
      values: Object.fromEntries([...this.values].map(([k, m]) => [k, [...m.values()]])),
      conditional: mapOfMaps(this.conditional),
      bigrams: mapOfMaps(this.bigrams),
      last: Object.fromEntries(this.last),
    };
  }

  static fromJSON(s: HistorySnapshot): HistoryStore {
    const h = new HistoryStore(s.halfLifeDays);
    for (const [k, stats] of Object.entries(s.values)) h.values.set(k, new Map(stats.map((st) => [st.value, { ...st }])));
    for (const [k, m] of Object.entries(s.conditional)) h.conditional.set(k, new Map(Object.entries(m)));
    for (const [k, m] of Object.entries(s.bigrams)) h.bigrams.set(k, new Map(Object.entries(m)));
    for (const [k, v] of Object.entries(s.last)) h.last.set(k, v);
    return h;
  }
}
