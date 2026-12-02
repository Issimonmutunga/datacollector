import { ChoiceIndex } from "../choiceIndex";
import { dot, type Embedder } from "../embeddings";
import { allLabels, choiceMatchesFilter, labelOf, type FormField, type FormSchema, type RecordValues } from "../form";
import { jaroWinkler, trigrams } from "../similarity";
import { compact, normalize } from "../text";
import { CONCEPTS, type Concept } from "./concepts";
import { parseMrz } from "./mrz";
import { tierFor, type Box, type ExtractionSource, type FieldExtraction, type OcrLine, type OcrResult, type ScanResult } from "./types";
import { parseDate, parseEmail, parseNumber, parsePhone, parseText, type Parsed } from "./validators";

export interface MapperOptions {
  language?: string;
  /** Country calling code for local phone formats (default Kenya 254). */
  phoneCountryCode?: string;
  /** Optional neural embedder for cross-lingual label matching (e.g. multilingual-e5-small). */
  embedder?: Embedder;
  minLabelScore?: number;
  /** Assume month-first numeric dates (US). Default false. */
  monthFirst?: boolean;
  now?: Date;
}

interface AliasEntry {
  field: FormField;
  /** 1 for the field's own name/labels/synonyms, lower for built-in concept aliases. */
  weight: number;
  text: string; // normalised
  compact: string;
  grams: Set<string>;
  vec?: Float32Array;
}

interface FieldInfo {
  field: FormField;
  concept?: Concept;
}

interface Candidate {
  field: FormField;
  parsed: Parsed;
  confidence: number;
  source: ExtractionSource;
  evidence: { text: string; lineIds: string[]; box?: Box };
  reasons: string[];
  consumesLines: boolean;
}

const SEX_EXPANSIONS: Record<string, string[]> = {
  M: ["male", "m", "man", "mwanaume", "me", "homme", "masculin", "h"],
  F: ["female", "f", "woman", "mwanamke", "ke", "femme", "feminin"],
};

function dice(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const g of a) if (b.has(g)) inter++;
  return (2 * inter) / (a.size + b.size);
}

function unionBox(boxes: Box[]): Box | undefined {
  if (!boxes.length) return undefined;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const x2 = Math.max(...boxes.map((b) => b.x + b.w));
  const y2 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x, y, w: x2 - x, h: y2 - y };
}

/** Link a form field to a built-in concept (e.g. `dob` → date_of_birth). */
export function conceptFor(field: FormField): Concept | undefined {
  const own = [field.name.replace(/[_-]+/g, " "), ...allLabels(field.label), ...field.synonyms].map(normalize).filter(Boolean);
  let best: { c: Concept; s: number } | undefined;
  for (const c of CONCEPTS) {
    for (const a of c.aliases) {
      const an = normalize(a);
      for (const o of own) {
        let s: number;
        if (o === an || compact(o) === compact(an)) s = 1;
        else if (an.length >= 3 && ` ${o} `.includes(` ${an} `)) s = 0.9 + Math.min(0.05, an.length / 400); // long question containing the alias
        else if (an.length >= 4 && o.length >= 4) s = jaroWinkler(o, an) * 0.95;
        else s = 0;
        if (!best || s > best.s) best = { c, s };
      }
    }
  }
  return best && best.s >= 0.88 ? best.c : undefined;
}

class LabelMatcher {
  private aliases: AliasEntry[] = [];
  private exact = new Map<string, { field: FormField; weight: number }[]>();

  /** Built-in concept aliases rank below a field's own labels, so "Full name" beats "Enumerator name"→name. */
  static CONCEPT_WEIGHT = 0.92;

  constructor(infos: FieldInfo[]) {
    for (const { field, concept } of infos) {
      const own = [normalize(field.name.replace(/[_-]+/g, " ")), ...allLabels(field.label).map(normalize), ...field.synonyms.map(normalize)];
      const entries = new Map<string, number>();
      for (const t of concept?.aliases.map(normalize) ?? []) entries.set(t, LabelMatcher.CONCEPT_WEIGHT);
      for (const t of own) entries.set(t, 1);
      for (const [text, weight] of entries) {
        if (!text || text.length < 2) continue;
        const c = compact(text);
        this.aliases.push({ field, weight, text, compact: c, grams: trigrams(text) });
        const arr = this.exact.get(c) ?? [];
        const existing = arr.find((e) => e.field === field);
        if (existing) existing.weight = Math.max(existing.weight, weight);
        else arr.push({ field, weight });
        this.exact.set(c, arr);
      }
    }
  }

  async attachEmbeddings(embedder: Embedder): Promise<void> {
    const vecs = await embedder.embed(this.aliases.map((a) => a.text));
    this.aliases.forEach((a, i) => (a.vec = vecs[i]));
  }

  /** Best field matches for a candidate label string, best first. */
  match(label: string, vec?: Float32Array): { field: FormField; score: number }[] {
    const n = normalize(label);
    if (!n || n.length > 60) return [];
    const c = compact(n);
    const scores = new Map<FormField, number>();
    const put = (f: FormField, s: number) => scores.set(f, Math.max(scores.get(f) ?? 0, s));
    for (const e of this.exact.get(c) ?? []) put(e.field, e.weight);
    const g = trigrams(n);
    for (const a of this.aliases) {
      // Very short aliases ("id", "tel", "le") must match exactly — fuzzy on them is noise.
      if (a.compact.length <= 3 || c.length <= 3) continue;
      let s = Math.max(jaroWinkler(n, a.text), dice(g, a.grams)) * 0.97;
      if (vec && a.vec) s = Math.max(s, dot(vec, a.vec) * 0.9);
      put(a.field, s * a.weight);
    }
    return [...scores.entries()].map(([field, score]) => ({ field, score })).sort((x, y) => y.score - x.score);
  }
}

export async function mapScanToForm(
  form: FormSchema,
  ocr: OcrResult,
  record: RecordValues = {},
  opts: MapperOptions = {},
): Promise<ScanResult> {
  const minLabel = opts.minLabelScore ?? 0.8;
  const lang = opts.language ?? form.defaultLanguage;
  const scannable = form.fields.filter((f) => f.scannable);
  const infos: FieldInfo[] = scannable.map((field) => ({ field, concept: conceptFor(field) }));
  const conceptOf = new Map(infos.map((i) => [i.field.name, i.concept]));
  const matcher = new LabelMatcher(infos);
  if (opts.embedder) await matcher.attachEmbeddings(opts.embedder);

  const lines = [...ocr.lines].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const choiceIdx = new Map<string, ChoiceIndex>();

  const parseFor = (field: FormField, raw: string): Parsed | null => {
    const kind = conceptOf.get(field.name)?.kind;
    switch (field.type) {
      case "date":
        return parseDate(raw, { monthFirst: opts.monthFirst });
      case "integer":
        return parseNumber(raw, true);
      case "decimal":
        return parseNumber(raw, false);
      case "select_one":
      case "select_multiple": {
        const allowed = (form.choices[field.listName ?? ""] ?? []).filter((c) => choiceMatchesFilter(c, field.choiceFilter, record));
        let idx = choiceIdx.get(field.name);
        if (!idx) choiceIdx.set(field.name, (idx = new ChoiceIndex(allowed)));
        const matchOne = (txt: string): { name: string; label: string; score: number } | null => {
          const queries = [txt];
          const up = txt.trim().toUpperCase();
          if (kind === "sex" && SEX_EXPANSIONS[up[0] ?? ""] && up.length <= 8) queries.push(...SEX_EXPANSIONS[up[0]!]!);
          let best: { name: string; label: string; score: number } | null = null;
          for (const qq of queries) {
            const hit = idx!.search(qq, { limit: 1, minScore: 0.6 })[0];
            if (hit && (!best || hit.score > best.score)) best = { name: hit.choice.name, label: labelOf(hit.choice.label, lang, hit.choice.name), score: hit.score };
          }
          return best;
        };
        if (field.type === "select_one") {
          const m = matchOne(raw);
          return m ? { value: m.name, display: m.label, quality: m.score, notes: m.score < 1 ? ["fuzzy choice match"] : [] } : null;
        }
        const parts = raw.split(/[,;/]|\band\b|\bna\b|\bet\b/).map((p) => p.trim()).filter(Boolean);
        const ms = parts.map(matchOne);
        if (!ms.length || ms.some((m) => !m)) return null;
        const ok = ms as { name: string; label: string; score: number }[];
        return { value: ok.map((m) => m.name).join(" "), display: ok.map((m) => m.label).join(", "), quality: Math.min(...ok.map((m) => m.score)), notes: [] };
      }
      case "barcode":
        return parseText(raw);
      case "time":
      case "datetime": {
        const p = parseText(raw);
        return p && { ...p, quality: 0.7, notes: ["time not validated"] };
      }
      default: {
        if (kind === "phone") return parsePhone(raw, opts.phoneCountryCode);
        if (kind === "email") return parseEmail(raw);
        if (kind === "date") return parseDate(raw, { monthFirst: opts.monthFirst });
        if (kind === "number") return parseNumber(raw);
        const p = parseText(raw);
        // Free text can't be validated → never fully certain from rules alone.
        return p && { ...p, quality: 0.93 };
      }
    }
  };

  const candidates: Candidate[] = [];
  const ocrConf = (ls: OcrLine[]) => Math.min(...ls.map((l) => l.confidence ?? 0.95));

  const addCandidate = (field: FormField, labelScore: number, labelLine: OcrLine, valueText: string, valueLines: OcrLine[], how: string) => {
    const parsed = parseFor(field, valueText);
    if (!parsed) return;
    const conf = labelScore * parsed.quality * ocrConf(valueLines);
    candidates.push({
      field,
      parsed,
      confidence: conf,
      source: "rules",
      evidence: {
        text: `${labelLine.text}${valueLines[0] === labelLine ? "" : ` → ${valueLines.map((l) => l.text).join(" ")}`}`,
        lineIds: [...new Set([labelLine.id, ...valueLines.map((l) => l.id)])],
        box: unionBox(valueLines.map((l) => l.box)),
      },
      reasons: [`label match ${labelScore.toFixed(2)} (${how})`, ...parsed.notes],
      consumesLines: true,
    });
  };

  // Optional neural embeddings of candidate labels.
  const labelVecs = new Map<string, Float32Array>();
  if (opts.embedder) {
    const labels = new Set<string>();
    for (const l of lines) {
      const sep = l.text.match(/^(.{1,40}?)\s*[:：]\s*(.+)$/);
      labels.add(sep ? sep[1]! : l.text);
    }
    const arr = [...labels].filter((s) => s.length <= 60);
    const vecs = await opts.embedder.embed(arr);
    arr.forEach((s, i) => labelVecs.set(s, vecs[i]!));
  }

  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;

    // (a) "Label: value"
    const sep = text.match(/^(.{1,40}?)\s*[:：]\s*(.+)$/);
    if (sep) {
      for (const m of matcher.match(sep[1]!, labelVecs.get(sep[1]!)).slice(0, 3)) {
        if (m.score >= minLabel) addCandidate(m.field, m.score, line, sep[2]!, [line], "label: value");
      }
    }

    // (b) "LABEL value" on one line, no separator — try label lengths of 1..5 tokens.
    const tokens = text.split(/\s+/);
    if (!sep && tokens.length >= 2) {
      for (let k = Math.min(5, tokens.length - 1); k >= 1; k--) {
        const labelPart = tokens.slice(0, k).join(" ");
        const best = matcher.match(labelPart)[0];
        if (best && best.score >= Math.max(minLabel, 0.9)) {
          addCandidate(best.field, best.score * 0.97, line, tokens.slice(k).join(" "), [line], "inline label");
          break;
        }
      }
    }

    // (c) Label-only line → value to the right on the same row, else directly below.
    if (!sep) {
      const matches = matcher.match(text, labelVecs.get(text)).filter((m) => m.score >= minLabel).slice(0, 2);
      if (matches.length) {
        const value = neighbourValue(line, lines);
        if (value) for (const m of matches) addCandidate(m.field, m.score * value.factor, line, value.line.text, [value.line], value.how);
      }
    }
  }

  // MRZ (passports / ID cards): check-digit-verified, highest confidence.
  const mrz = parseMrz(lines.map((l) => l.text), opts.now);
  if (mrz) {
    const mrzLines = lines.filter((l) => {
      const c = l.text.toUpperCase().replace(/\s+/g, "");
      return mrz.lines.some((ml) => ml.startsWith(c.slice(0, 10)));
    });
    const byConcept: Record<string, { raw: string; ok: boolean }> = {
      date_of_birth: { raw: mrz.birthDate, ok: mrz.checks.birthDate },
      date_of_expiry: { raw: mrz.expiryDate, ok: mrz.checks.expiryDate },
      id_number: { raw: mrz.documentNumber, ok: mrz.checks.documentNumber },
      sex: { raw: mrz.sex, ok: mrz.valid },
      nationality: { raw: mrz.nationality, ok: mrz.valid },
      surname: { raw: mrz.surname, ok: mrz.valid },
      given_names: { raw: mrz.givenNames, ok: mrz.valid },
      full_name: { raw: `${mrz.givenNames} ${mrz.surname}`.trim(), ok: mrz.valid },
    };
    for (const { field, concept } of infos) {
      const hit = concept && byConcept[concept.id];
      if (!hit || !hit.raw) continue;
      const parsed = parseFor(field, hit.raw);
      if (!parsed) continue;
      candidates.push({
        field,
        parsed,
        confidence: (hit.ok ? 0.99 : 0.7) * Math.max(parsed.quality, 0.9),
        source: "mrz",
        evidence: { text: mrz.lines.join("\n"), lineIds: mrzLines.map((l) => l.id), box: unionBox(mrzLines.map((l) => l.box)) },
        reasons: [hit.ok ? `MRZ ${mrz.format} check digits valid` : `MRZ ${mrz.format} check digit FAILED`],
        consumesLines: false,
      });
    }
  }

  // Barcodes → barcode fields.
  const barcodeFields = scannable.filter((f) => f.type === "barcode");
  (ocr.barcodes ?? []).forEach((bc, i) => {
    const field = barcodeFields[i];
    if (!field) return;
    candidates.push({
      field,
      parsed: { value: bc.value, display: bc.value, quality: 1, notes: [] },
      confidence: 0.97,
      source: "barcode",
      evidence: { text: `${bc.format}: ${bc.value}`, lineIds: [], box: bc.box },
      reasons: [`decoded ${bc.format}`],
      consumesLines: false,
    });
  });

  // Type-pattern fallback for unlabelled phones / emails: only if unambiguous.
  for (const { field, concept } of infos) {
    if (concept?.kind !== "phone" && concept?.kind !== "email") continue;
    if (candidates.some((c) => c.field === field)) continue;
    const re = concept.kind === "phone" ? /(\+?\d[\d\s-]{8,15}\d)/ : /[\w.+-]+@[\w-]+(\.[\w-]+)+/;
    const hits = lines.map((l) => ({ l, m: l.text.match(re) })).filter((h) => h.m);
    if (hits.length !== 1) continue;
    const parsed = parseFor(field, hits[0]!.m![0]);
    if (!parsed) continue;
    candidates.push({
      field,
      parsed,
      confidence: 0.7 * parsed.quality,
      source: "type-pattern",
      evidence: { text: hits[0]!.l.text, lineIds: [hits[0]!.l.id], box: hits[0]!.l.box },
      reasons: [`only ${concept.kind} on page (no label found)`],
      consumesLines: true,
    });
  }

  // Greedy assignment: each field once; each value line feeds one field.
  candidates.sort((a, b) => b.confidence - a.confidence);
  const usedFields = new Set<string>();
  const usedLines = new Set<string>();
  const extractions: FieldExtraction[] = [];
  for (const c of candidates) {
    if (usedFields.has(c.field.name)) continue;
    const valueLineIds = c.evidence.lineIds.slice(-1);
    if (c.consumesLines && valueLineIds.some((id) => usedLines.has(id))) continue;
    usedFields.add(c.field.name);
    if (c.consumesLines) valueLineIds.forEach((id) => usedLines.add(id));
    const confidence = Math.round(c.confidence * 1000) / 1000;
    extractions.push({
      field: c.field.name,
      value: c.parsed.value,
      display: c.parsed.display,
      confidence,
      tier: tierFor(confidence),
      source: c.source,
      evidence: c.evidence,
      reasons: c.reasons,
    });
  }

  const order = new Map(form.fields.map((f, i) => [f.name, i]));
  extractions.sort((a, b) => order.get(a.field)! - order.get(b.field)!);
  return { extractions, missing: scannable.filter((f) => !usedFields.has(f.name)).map((f) => f.name) };
}

function neighbourValue(label: OcrLine, lines: OcrLine[]): { line: OcrLine; factor: number; how: string } | null {
  const lb = label.box;
  const cy = lb.y + lb.h / 2;
  let right: { line: OcrLine; d: number } | null = null;
  let below: { line: OcrLine; d: number } | null = null;
  for (const l of lines) {
    if (l === label) continue;
    const b = l.box;
    const lcy = b.y + b.h / 2;
    if (Math.abs(lcy - cy) < Math.max(lb.h, b.h) * 0.6 && b.x >= lb.x + lb.w - lb.h * 0.5) {
      const d = b.x - (lb.x + lb.w);
      if (!right || d < right.d) right = { line: l, d };
    }
    const gap = b.y - (lb.y + lb.h);
    const overlapX = Math.min(lb.x + lb.w, b.x + b.w) - Math.max(lb.x, b.x);
    if (gap >= -lb.h * 0.3 && gap < lb.h * 1.8 && (overlapX > 0 || Math.abs(b.x - lb.x) < lb.h * 2)) {
      if (!below || gap < below.d) below = { line: l, d: gap };
    }
  }
  if (right) return { line: right.line, factor: 0.97, how: "value right of label" };
  if (below) return { line: below.line, factor: 0.93, how: "value below label" };
  return null;
}
