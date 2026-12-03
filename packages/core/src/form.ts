/**
 * fastmapper form model + XLSForm (subset) parser.
 *
 * XLSForm is the lingua franca of ODK / KoboToolbox / SurveyCTO, so fastmapper
 * reads it natively. The app reads the .xlsx with SheetJS and hands the sheet
 * rows to `parseXlsForm`. This covers the field types and columns that matter
 * for collection + autocomplete + scanning; full XPath (relevant / constraint /
 * calculate) is planned via @getodk/xforms-engine (see docs/RESEARCH.md §7).
 */

export type FieldType =
  | "text"
  | "integer"
  | "decimal"
  | "date"
  | "time"
  | "datetime"
  | "select_one"
  | "select_multiple"
  | "geopoint"
  | "geotrace"
  | "geoshape"
  | "image"
  | "audio"
  | "barcode"
  | "note"
  | "calculate"
  | "acknowledge"
  | "hidden";

export type Labels = Record<string, string>;

export interface FormField {
  name: string;
  type: FieldType;
  label: Labels;
  hint?: Labels;
  required: boolean;
  /** Group/repeat names enclosing this field, outermost first. */
  path: string[];
  listName?: string;
  /** External list file for select_one_from_file etc. */
  listFile?: string;
  choiceFilter?: string;
  appearance?: string;
  constraint?: string;
  relevant?: string;
  calculation?: string;
  defaultValue?: string;
  /** XLSForm `parameters` column, e.g. `capture-accuracy=5 min-distance=3`. */
  parameters?: Record<string, string>;
  /** Extra aliases used by the scan mapper ("fastmapper::synonyms" column, `;`-separated). */
  synonyms: string[];
  /** false when "fastmapper::scan" = no. Defaults to true for scannable types. */
  scannable: boolean;
}

export interface Choice {
  listName: string;
  name: string;
  label: Labels;
  /** Other columns, used by choice_filter (e.g. county=${county}). */
  extra: Record<string, string>;
}

export interface FormSchema {
  id: string;
  version: string;
  title: string;
  /** XML root element name (XLSForm settings `name`, default "data"). */
  rootName: string;
  defaultLanguage: string;
  languages: string[];
  fields: FormField[];
  choices: Record<string, Choice[]>;
}

export type Row = Record<string, string | number | boolean | null | undefined>;

export interface XlsFormSheets {
  survey: Row[];
  choices?: Row[];
  settings?: Row[];
}

const DEFAULT_LANG = "default";
const SCANNABLE_TYPES: ReadonlySet<FieldType> = new Set([
  "text", "integer", "decimal", "date", "time", "datetime", "select_one", "select_multiple", "barcode",
]);

function cell(row: Row, key: string): string {
  const v = row[key];
  return v === undefined || v === null ? "" : String(v).trim();
}

/** Collect `label`, `label::English (en)`, `label::Kiswahili (sw)` → { default, "English (en)", ... }. */
function collectLangColumns(row: Row, base: string): Labels {
  const out: Labels = {};
  for (const [rawKey, rawVal] of Object.entries(row)) {
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === "") continue;
    const key = rawKey.trim();
    const lower = key.toLowerCase();
    if (lower === base) out[DEFAULT_LANG] = String(rawVal).trim();
    else if (lower.startsWith(`${base}::`)) out[key.slice(base.length + 2).trim()] = String(rawVal).trim();
  }
  return out;
}

function normalizeHeaders(rows: Row[] | undefined): Row[] {
  if (!rows) return [];
  return rows.map((r) => {
    const out: Row = {};
    for (const [k, v] of Object.entries(r)) {
      const key = k.trim();
      // Keep language suffix case, lowercase the column name itself.
      const idx = key.indexOf("::");
      out[idx >= 0 ? key.slice(0, idx).toLowerCase() + key.slice(idx) : key.toLowerCase()] = v;
    }
    return out;
  });
}

/** `capture-accuracy=5 min-distance=3` → { "capture-accuracy": "5", "min-distance": "3" } */
function parseParameters(raw: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(/([\w-]+)\s*=\s*(\S+)/g)) out[m[1]!.toLowerCase()] = m[2]!;
  return Object.keys(out).length ? out : undefined;
}

function isTruthy(v: string): boolean {
  return ["yes", "true", "true()", "1", "y"].includes(v.toLowerCase());
}

function parseType(raw: string): { type: FieldType | "begin_group" | "end_group" | "begin_repeat" | "end_repeat" | "unknown"; listName?: string; listFile?: string } {
  const t = raw.trim().replace(/\s+/g, " ");
  const lower = t.toLowerCase();
  if (/^begin[ _]group$/.test(lower)) return { type: "begin_group" };
  if (/^end[ _]group$/.test(lower)) return { type: "end_group" };
  if (/^begin[ _]repeat$/.test(lower)) return { type: "begin_repeat" };
  if (/^end[ _]repeat$/.test(lower)) return { type: "end_repeat" };

  const fromFile = lower.match(/^(select_one|select_multiple)_from_file (.+)$/);
  if (fromFile) return { type: fromFile[1] as FieldType, listFile: t.split(" ")[1] };

  const sel = lower.match(/^(select_one|select_multiple|select one|select multiple|rank) (\S+)/);
  if (sel) {
    const kind = sel[1]!.replace(" ", "_");
    return { type: (kind === "rank" ? "select_multiple" : kind) as FieldType, listName: t.split(" ").slice(-1)[0]! };
  }
  const simple: Record<string, FieldType> = {
    text: "text", string: "text", integer: "integer", int: "integer", decimal: "decimal",
    date: "date", time: "time", datetime: "datetime", geopoint: "geopoint", geotrace: "geotrace", geoshape: "geoshape", image: "image",
    photo: "image", audio: "audio", barcode: "barcode", note: "note", calculate: "calculate",
    acknowledge: "acknowledge", hidden: "hidden", start: "hidden", end: "hidden", today: "hidden",
    deviceid: "hidden", username: "hidden", phonenumber: "hidden", audit: "hidden",
  };
  const mapped = simple[lower];
  return mapped ? { type: mapped } : { type: "unknown" };
}

export function parseXlsForm(sheets: XlsFormSheets): FormSchema {
  const survey = normalizeHeaders(sheets.survey);
  const choicesRows = normalizeHeaders(sheets.choices);
  const settings = normalizeHeaders(sheets.settings)[0] ?? {};

  const fields: FormField[] = [];
  const stack: string[] = [];
  const langs = new Set<string>();

  for (const row of survey) {
    const rawType = cell(row, "type");
    if (!rawType) continue;
    const parsed = parseType(rawType);
    const name = cell(row, "name");

    if (parsed.type === "begin_group" || parsed.type === "begin_repeat") {
      stack.push(name || `group_${stack.length}`);
      continue;
    }
    if (parsed.type === "end_group" || parsed.type === "end_repeat") {
      stack.pop();
      continue;
    }
    if (parsed.type === "unknown" || !name) continue;

    const label = collectLangColumns(row, "label");
    Object.keys(label).forEach((l) => langs.add(l));
    const hint = collectLangColumns(row, "hint");
    const synonyms = cell(row, "fastmapper::synonyms")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    const scanFlag = cell(row, "fastmapper::scan");

    fields.push({
      name,
      type: parsed.type,
      label,
      hint: Object.keys(hint).length ? hint : undefined,
      required: isTruthy(cell(row, "required")),
      path: [...stack],
      listName: parsed.listName,
      listFile: parsed.listFile,
      choiceFilter: cell(row, "choice_filter") || undefined,
      appearance: cell(row, "appearance") || undefined,
      constraint: cell(row, "constraint") || undefined,
      relevant: cell(row, "relevant") || undefined,
      calculation: cell(row, "calculation") || undefined,
      defaultValue: cell(row, "default") || undefined,
      parameters: parseParameters(cell(row, "parameters")),
      synonyms,
      scannable: scanFlag ? isTruthy(scanFlag) : SCANNABLE_TYPES.has(parsed.type),
    });
  }

  const choices: Record<string, Choice[]> = {};
  for (const row of choicesRows) {
    const listName = cell(row, "list_name") || cell(row, "list name");
    const name = cell(row, "name");
    if (!listName || !name) continue;
    const label = collectLangColumns(row, "label");
    const extra: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      if (["list_name", "list name", "name"].includes(k) || k === "label" || k.startsWith("label::")) continue;
      if (v !== undefined && v !== null && String(v).trim() !== "") extra[k] = String(v).trim();
    }
    (choices[listName] ??= []).push({ listName, name, label, extra });
  }

  const id = cell(settings, "form_id") || "fastmapper_form";
  const defaultLanguage = cell(settings, "default_language") || (langs.has(DEFAULT_LANG) ? DEFAULT_LANG : [...langs][0] ?? DEFAULT_LANG);

  return {
    id,
    version: cell(settings, "version") || "1",
    title: cell(settings, "form_title") || id,
    rootName: cell(settings, "name") || "data",
    defaultLanguage,
    languages: [...langs],
    fields,
    choices,
  };
}

/** Label in the requested language, falling back to default / first available / name. */
export function labelOf(labels: Labels | undefined, lang: string, fallback = ""): string {
  if (!labels) return fallback;
  return labels[lang] ?? labels[DEFAULT_LANG] ?? Object.values(labels)[0] ?? fallback;
}

/** All label strings in every language, for multilingual search/matching. */
export function allLabels(labels: Labels | undefined): string[] {
  return labels ? [...new Set(Object.values(labels))] : [];
}

export type RecordValues = Record<string, string | undefined>;

/**
 * Evaluate the common XLSForm choice_filter shapes:
 *   county=${county}   county = ${county} and type='urban'   ${x} = col
 * Unsupported expressions return `true` (no filtering) rather than hiding choices.
 */
export function choiceMatchesFilter(choice: Choice, filter: string | undefined, record: RecordValues): boolean {
  if (!filter) return true;
  const clauses = filter.split(/\s+and\s+/i);
  for (const clause of clauses) {
    const m = clause.trim().match(/^(\$\{[\w.-]+\}|[\w.-]+|'[^']*'|"[^"]*")\s*(=|!=)\s*(\$\{[\w.-]+\}|[\w.-]+|'[^']*'|"[^"]*")$/);
    if (!m) return true;
    const resolve = (tok: string): string | undefined => {
      const ref = tok.match(/^\$\{([\w.-]+)\}$/);
      if (ref) return record[ref[1]!];
      if (/^['"].*['"]$/.test(tok)) return tok.slice(1, -1);
      if (tok === "name") return choice.name;
      return choice.extra[tok];
    };
    const left = resolve(m[1]!);
    const right = resolve(m[3]!);
    if (left === undefined || right === undefined) continue; // parent not answered yet → don't filter on it
    const eq = left === right;
    if ((m[2] === "=" && !eq) || (m[2] === "!=" && eq)) return false;
  }
  return true;
}

export function choicesFor(form: FormSchema, field: FormField, record: RecordValues = {}): Choice[] {
  const list = field.listName ? form.choices[field.listName] ?? [] : [];
  return field.choiceFilter ? list.filter((c) => choiceMatchesFilter(c, field.choiceFilter, record)) : list;
}
