/** Output of any OCR engine (ML Kit, Apple Vision, PP-OCR), normalised. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcrLine {
  id: string;
  text: string;
  box: Box;
  /** 0–1 when the engine provides it. ML Kit availability varies by platform. */
  confidence?: number;
}

export interface OcrResult {
  width: number;
  height: number;
  lines: OcrLine[];
  /** Barcodes / QR codes decoded from the same image. */
  barcodes?: { format: string; value: string; box?: Box }[];
}

export type Tier = "green" | "amber" | "red";

export type ExtractionSource = "rules" | "mrz" | "barcode" | "type-pattern" | "cloud" | "on-device-vlm";

export interface FieldExtraction {
  field: string;
  /** Value in XForm storage format (choice name, ISO date, number string...). */
  value: string;
  /** What to show the collector. */
  display: string;
  confidence: number;
  tier: Tier;
  source: ExtractionSource;
  evidence: {
    text: string;
    lineIds: string[];
    box?: Box;
  };
  /** Human-readable reasons, surfaced in the review screen + audit trail. */
  reasons: string[];
}

export interface ScanResult {
  extractions: FieldExtraction[];
  /** Scannable fields we found nothing for. */
  missing: string[];
}

export const TIER_THRESHOLDS = { green: 0.85, amber: 0.6 } as const;

export function tierFor(confidence: number): Tier {
  if (confidence >= TIER_THRESHOLDS.green) return "green";
  if (confidence >= TIER_THRESHOLDS.amber) return "amber";
  return "red";
}
