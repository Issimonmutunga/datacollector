import { allLabels, labelOf, type FormField, type FormSchema } from "../form";
import { lexicalSimilarity } from "../similarity";
import { normalize } from "../text";
import { conceptFor } from "./mapper";
import { tierFor, type FieldExtraction, type OcrLine } from "./types";
import { parseDate, parseEmail, parseNumber, parsePhone } from "./validators";

/**
 * Cloud escalation contract — shared by the app (builds requests) and the
 * server (validates them, calls the vision model, returns results).
 */

export interface EscalationFieldSpec {
  name: string;
  type: FormField["type"];
  label: string;
  hint?: string;
  /** Allowed choice names (select fields). */
  choices?: { name: string; label: string }[];
}

export interface EscalationRequest {
  formId: string;
  formTitle: string;
  language: string;
  fields: EscalationFieldSpec[];
  /** OCR text the device already has — lets the model + grounding check line up. */
  ocrText: string[];
  /** Client-generated id; the server meters each id once. */
  idempotencyKey: string;
}

export interface CloudFieldResult {
  value: string | null;
  source_text: string | null;
}

export type CloudResponse = Record<string, CloudFieldResult>;

/** Fields worth sending to the cloud: scannable and not already green. */
export function fieldsToEscalate(form: FormSchema, local: FieldExtraction[]): FormField[] {
  const green = new Set(local.filter((e) => e.tier === "green").map((e) => e.field));
  return form.fields.filter((f) => f.scannable && !green.has(f.name));
}

const MAX_CHOICES_IN_PROMPT = 300;

export function buildEscalationRequest(
  form: FormSchema,
  fields: FormField[],
  ocrLines: OcrLine[],
  opts: { language?: string; idempotencyKey: string },
): EscalationRequest {
  const lang = opts.language ?? form.defaultLanguage;
  return {
    formId: form.id,
    formTitle: form.title,
    language: lang,
    idempotencyKey: opts.idempotencyKey,
    ocrText: ocrLines.map((l) => l.text),
    fields: fields.map((f) => {
      const list = f.listName ? form.choices[f.listName] ?? [] : [];
      return {
        name: f.name,
        type: f.type,
        label: labelOf(f.label, lang, f.name),
        hint: f.hint ? labelOf(f.hint, lang) : undefined,
        choices:
          (f.type === "select_one" || f.type === "select_multiple") && list.length && list.length <= MAX_CHOICES_IN_PROMPT
            ? list.map((c) => ({ name: c.name, label: allLabels(c.label).join(" / ") || c.name }))
            : undefined,
      };
    }),
  };
}

/**
 * JSON Schema for structured output. Every field is required and nullable so
 * the model must explicitly say "not on the image" instead of omitting it.
 * Uses only features supported by structured-output engines (no min/max).
 */
export function buildExtractionJsonSchema(req: EscalationRequest): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const f of req.fields) {
    const valueSchema =
      f.type === "select_one" && f.choices?.length
        ? { anyOf: [{ type: "string", enum: f.choices.map((c) => c.name) }, { type: "null" }] }
        : { anyOf: [{ type: "string" }, { type: "null" }] };
    properties[f.name] = {
      type: "object",
      properties: {
        value: valueSchema,
        source_text: { anyOf: [{ type: "string" }, { type: "null" }] },
      },
      required: ["value", "source_text"],
      additionalProperties: false,
    };
  }
  return {
    type: "object",
    properties,
    required: req.fields.map((f) => f.name),
    additionalProperties: false,
  };
}

export function buildExtractionPrompt(req: EscalationRequest): string {
  const fieldLines = req.fields.map((f) => {
    let line = `- ${f.name} (${f.type}): ${f.label}`;
    if (f.hint) line += ` — ${f.hint}`;
    if (f.choices) line += `\n    choices (answer with the name before "="): ${f.choices.map((c) => `${c.name}=${c.label}`).join("; ")}`;
    if (f.type === "select_multiple") line += `\n    answer with space-separated choice names`;
    if (f.type === "date") line += `\n    answer as YYYY-MM-DD`;
    if (f.type === "integer" || f.type === "decimal") line += `\n    answer digits only, "." as decimal separator`;
    return line;
  });
  return [
    `You are filling a field data-collection form titled "${req.formTitle}" from a photo taken by a field worker.`,
    `Extract ONLY values that are visibly present in the image. If a value is not present or not legible, return null for both value and source_text. Never guess or infer values that are not written on the image.`,
    `For each field, source_text must be the exact text as it appears on the image that you used to derive the value.`,
    `The image may be in English, French, Swahili or another language; field labels below are in "${req.language}".`,
    ``,
    `Fields:`,
    ...fieldLines,
    ``,
    `On-device OCR of the same image (may contain errors, use it to help read the image):`,
    req.ocrText.slice(0, 200).join("\n"),
  ].join("\n");
}

/**
 * Merge cloud answers with local rule-based extractions.
 *
 * Confidence is *computed*, never taken from the model:
 *  - grounded: model's source_text must fuzzy-match OCR text (catches hallucinations)
 *  - typed validation must pass
 *  - agreement with the local rules result boosts to green
 */
export function mergeCloudResults(
  form: FormSchema,
  local: FieldExtraction[],
  cloud: CloudResponse,
  ocrLines: OcrLine[],
  opts: { phoneCountryCode?: string; model?: string } = {},
): FieldExtraction[] {
  const byField = new Map(local.map((e) => [e.field, e]));
  const ocrNorm = ocrLines.map((l) => ({ line: l, n: normalize(l.text) }));

  for (const [fieldName, res] of Object.entries(cloud)) {
    const field = form.fields.find((f) => f.name === fieldName);
    if (!field || !res || res.value === null || res.value === "") continue;

    const prior = byField.get(fieldName);
    if (prior?.tier === "green") continue;

    // Grounding: best match of source_text against OCR lines (or a substring of one).
    const src = normalize(res.source_text ?? "");
    let ground = 0;
    let groundLine: OcrLine | undefined;
    if (src) {
      for (const { line, n } of ocrNorm) {
        const s = n.includes(src) ? 1 : lexicalSimilarity(src, n.length > src.length * 1.5 ? n.slice(0, src.length + 4) : n);
        if (s > ground) {
          ground = s;
          groundLine = line;
        }
      }
    }

    const valid = validateValue(form, field, res.value, opts.phoneCountryCode);
    if (!valid.ok) continue;

    const agrees = prior && normalize(prior.value) === normalize(valid.value);
    // Ungrounded answers are probable hallucinations → red (shown as a hint, never auto-filled).
    let confidence = ground >= 0.6 ? 0.55 + 0.3 * ground : 0.45;
    if (agrees) confidence = Math.max(confidence, 0.92);
    confidence = Math.min(0.97, confidence) * valid.quality;
    const rounded = Math.round(confidence * 1000) / 1000;

    const reasons = [
      `cloud vision${opts.model ? ` (${opts.model})` : ""}`,
      ground >= 0.8 ? "grounded in OCR text" : ground > 0 ? `weakly grounded (${ground.toFixed(2)})` : "not found in OCR text — verify",
    ];
    if (agrees) reasons.push("agrees with on-device rules");
    else if (prior) reasons.push(`differs from on-device guess "${prior.display}"`);

    byField.set(fieldName, {
      field: fieldName,
      value: valid.value,
      display: valid.display,
      confidence: rounded,
      tier: tierFor(rounded),
      source: "cloud",
      evidence: { text: res.source_text ?? "", lineIds: groundLine ? [groundLine.id] : [], box: groundLine?.box },
      reasons,
    });
  }

  const order = new Map(form.fields.map((f, i) => [f.name, i]));
  return [...byField.values()].sort((a, b) => order.get(a.field)! - order.get(b.field)!);
}

function validateValue(
  form: FormSchema,
  field: FormField,
  value: string,
  phoneCountryCode?: string,
): { ok: true; value: string; display: string; quality: number } | { ok: false } {
  const list = field.listName ? form.choices[field.listName] ?? [] : [];
  switch (field.type) {
    case "select_one": {
      const c = list.find((x) => x.name === value);
      return c ? { ok: true, value, display: labelOf(c.label, form.defaultLanguage, c.name), quality: 1 } : { ok: false };
    }
    case "select_multiple": {
      const names = value.split(/\s+/).filter(Boolean);
      const cs = names.map((n) => list.find((x) => x.name === n));
      if (!cs.length || cs.some((c) => !c)) return { ok: false };
      return { ok: true, value: names.join(" "), display: cs.map((c) => labelOf(c!.label, form.defaultLanguage, c!.name)).join(", "), quality: 1 };
    }
    case "date": {
      const p = parseDate(value);
      return p ? { ok: true, value: p.value, display: p.display, quality: p.quality } : { ok: false };
    }
    case "integer":
    case "decimal": {
      const p = parseNumber(value, field.type === "integer");
      return p ? { ok: true, value: p.value, display: p.display, quality: p.quality } : { ok: false };
    }
    default: {
      const kind = conceptFor(field)?.kind;
      if (kind === "phone") {
        const p = parsePhone(value, phoneCountryCode);
        return p ? { ok: true, value: p.value, display: p.display, quality: p.quality } : { ok: false };
      }
      if (kind === "email") {
        const p = parseEmail(value);
        return p ? { ok: true, value: p.value, display: p.display, quality: 1 } : { ok: false };
      }
      return { ok: true, value: value.trim(), display: value.trim(), quality: 0.97 };
    }
  }
}
