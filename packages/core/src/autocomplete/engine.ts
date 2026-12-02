import { ChoiceIndex } from "../choiceIndex";
import { HashingNgramEmbedder, VectorIndex } from "../embeddings";
import { allLabels, choiceMatchesFilter, labelOf, type Choice, type FormField, type FormSchema, type RecordValues } from "../form";
import { lexicalSimilarity } from "../similarity";
import { nameKey, normalize, tokenPrefixMatch } from "../text";
import type { HistoryStore } from "./history";

export type SuggestionSource = "history" | "conditional" | "choices" | "semantic" | "next-word" | "last";

export interface Suggestion {
  /** What gets stored (choice `name` for selects, the text otherwise). */
  value: string;
  /** What the collector sees. */
  label: string;
  score: number;
  sources: SuggestionSource[];
}

export interface SuggestRequest {
  form: FormSchema;
  field: FormField;
  /** What the collector has typed so far (may be empty → zero-typing suggestions). */
  input: string;
  record: RecordValues;
  language?: string;
  limit?: number;
  now?: number;
}

export interface EngineOptions {
  /** RRF constant (Cormack et al. 2009). */
  rrfK?: number;
  weights?: Partial<Record<SuggestionSource, number>>;
  /** Skip brute-force semantic search on lists larger than this. */
  semanticMaxList?: number;
}

type Ranked = { value: string; label: string }[];

const DEFAULT_WEIGHTS: Record<SuggestionSource, number> = {
  history: 1.0,
  conditional: 1.3,
  choices: 1.0,
  semantic: 0.6,
  "next-word": 0.9,
  last: 0.5,
};

/**
 * FastMapper's autocomplete: several cheap generators, fused with weighted
 * Reciprocal Rank Fusion. See docs/RESEARCH.md §2 for why this beats a single
 * neural model on low-end phones.
 */
export class AutocompleteEngine {
  private readonly rrfK: number;
  private readonly weights: Record<SuggestionSource, number>;
  private readonly semanticMaxList: number;
  private readonly embedder = new HashingNgramEmbedder(256);
  private choiceIndexes = new Map<string, ChoiceIndex>();
  private semanticIndexes = new Map<string, VectorIndex<Choice>>();

  constructor(private readonly history: HistoryStore, opts: EngineOptions = {}) {
    this.rrfK = opts.rrfK ?? 60;
    this.weights = { ...DEFAULT_WEIGHTS, ...opts.weights };
    this.semanticMaxList = opts.semanticMaxList ?? 20_000;
  }

  /** Build/cached search indexes for a form's choice lists (call once after form download). */
  prepare(form: FormSchema): void {
    for (const [listName, choices] of Object.entries(form.choices)) {
      const key = `${form.id}|${listName}`;
      if (this.choiceIndexes.has(key)) continue;
      this.choiceIndexes.set(key, new ChoiceIndex(choices));
      if (choices.length <= this.semanticMaxList) {
        const vi = new VectorIndex<Choice>(this.embedder.dim, choices.length + 1);
        for (const c of choices) {
          const text = [...allLabels(c.label), c.extra["synonyms"] ?? ""].join(" ; ");
          vi.add(c.name, this.embedder.embedSync(text), c);
        }
        this.semanticIndexes.set(key, vi);
      }
    }
  }

  suggest(req: SuggestRequest): Suggestion[] {
    const { form, field, record } = req;
    const lang = req.language ?? form.defaultLanguage;
    const limit = req.limit ?? 6;
    const now = req.now ?? Date.now();
    const input = req.input ?? "";
    const q = normalize(input);

    const isSelect = field.type === "select_one" || field.type === "select_multiple";
    const allowedChoices = isSelect ? this.allowedChoiceMap(form, field, record) : undefined;
    const labelFor = (value: string) => {
      const c = allowedChoices?.get(value);
      return c ? labelOf(c.label, lang, c.name) : value;
    };
    const valueOk = (value: string) => !allowedChoices || allowedChoices.has(value);
    const matchesInput = (value: string) => {
      if (!q) return true;
      const texts = [normalize(value)];
      const c = allowedChoices?.get(value);
      if (c) texts.push(...allLabels(c.label).map(normalize));
      return texts.some((t) => t.startsWith(q) || tokenPrefixMatch(q, t) || (q.length >= 3 && fuzzyName(q, t) >= 0.85));
    };

    const lists: [SuggestionSource, Ranked][] = [];

    // 1) History: frequency × recency, filtered by what's typed.
    lists.push([
      "history",
      this.history
        .topValues(form.id, field.name, now)
        .filter((h) => valueOk(h.value) && matchesInput(h.value))
        .slice(0, 20)
        .map((h) => ({ value: h.value, label: labelFor(h.value) })),
    ]);

    // 2) Conditional on other answers in this record.
    const conditional = this.history
      .conditionalValues(form, field.name, record)
      .filter((h) => valueOk(h.value) && matchesInput(h.value))
      .slice(0, 20)
      .map((h) => ({ value: h.value, label: labelFor(h.value) }));
    lists.push(["conditional", conditional]);

    // 3) Sticky last value (enumerator name, date, village...) when nothing typed —
    //    only without record context; when other answers exist, conditional evidence wins.
    if (!q && !conditional.length) {
      const last = this.history.lastValue(form.id, field.name);
      if (last !== undefined && valueOk(last)) lists.push(["last", [{ value: last, label: labelFor(last) }]]);
    }

    if (isSelect && field.listName) {
      const key = `${form.id}|${field.listName}`;
      const allow = (c: Choice) => allowedChoices!.has(c.name);
      // 4) Lexical/fuzzy choice search.
      if (q) {
        const idx = this.choiceIndexes.get(key) ?? this.indexFor(form, field.listName);
        lists.push([
          "choices",
          idx.search(input, { limit: 20, allow }).map((h) => ({ value: h.choice.name, label: labelOf(h.choice.label, lang, h.choice.name) })),
        ]);
        // 5) Semantic (embedding) search — cross-lingual / synonyms.
        const vi = this.semanticIndexes.get(key);
        if (vi && q.length >= 3) {
          const hits = vi.search(this.embedder.embedSync(input), 10, allow).filter((h) => h.score >= 0.35);
          lists.push(["semantic", hits.map((h) => ({ value: h.payload.name, label: labelOf(h.payload.label, lang, h.payload.name) }))]);
        }
      } else if (allowedChoices && allowedChoices.size <= 12) {
        // Short filtered list (e.g. after a cascade): offer them all in form order.
        lists.push(["choices", [...allowedChoices.values()].map((c) => ({ value: c.name, label: labelOf(c.label, lang, c.name) }))]);
      }
    }

    // 6) Free text: complete the current word from per-field bigrams.
    if (field.type === "text" && input) {
      const words = normalize(input).split(" ");
      const endsWithSpace = /\s$/.test(input);
      const partial = endsWithSpace ? "" : words[words.length - 1] ?? "";
      const prev = endsWithSpace ? words[words.length - 1] ?? "" : words[words.length - 2] ?? "";
      const head = endsWithSpace ? input : input.slice(0, input.length - partial.length);
      const next = this.history
        .nextWords(form.id, field.name, prev)
        .filter((w) => w.word.startsWith(partial) && w.word !== partial)
        .slice(0, 10)
        .map((w) => ({ value: head + w.word, label: head + w.word }));
      lists.push(["next-word", next]);
    }

    return this.fuse(lists, q, limit);
  }

  private fuse(lists: [SuggestionSource, Ranked][], q: string, limit: number): Suggestion[] {
    const acc = new Map<string, Suggestion>();
    for (const [source, ranked] of lists) {
      const w = this.weights[source];
      ranked.forEach((item, rank) => {
        const s = acc.get(item.value) ?? { value: item.value, label: item.label, score: 0, sources: [] };
        s.score += w / (this.rrfK + rank + 1);
        if (!s.sources.includes(source)) s.sources.push(source);
        acc.set(item.value, s);
      });
    }
    const out = [...acc.values()];
    // Exact matches of what was typed always come first.
    const exact = (s: Suggestion) => (q && (normalize(s.label) === q || normalize(s.value) === q) ? 1 : 0);
    out.sort((a, b) => exact(b) - exact(a) || b.score - a.score);
    return out.slice(0, limit);
  }

  private indexFor(form: FormSchema, listName: string): ChoiceIndex {
    const key = `${form.id}|${listName}`;
    let idx = this.choiceIndexes.get(key);
    if (!idx) {
      idx = new ChoiceIndex(form.choices[listName] ?? []);
      this.choiceIndexes.set(key, idx);
    }
    return idx;
  }

  private allowedChoiceMap(form: FormSchema, field: FormField, record: RecordValues): Map<string, Choice> {
    const list = field.listName ? form.choices[field.listName] ?? [] : [];
    const m = new Map<string, Choice>();
    for (const c of list) if (choiceMatchesFilter(c, field.choiceFilter, record)) m.set(c.name, c);
    return m;
  }
}

/** Name-aware fuzzy similarity: compares phonetic keys as well as raw strings. */
function fuzzyName(a: string, b: string): number {
  return Math.max(lexicalSimilarity(a, b.slice(0, a.length + 2)), lexicalSimilarity(nameKey(a), nameKey(b).slice(0, nameKey(a).length + 2)));
}
