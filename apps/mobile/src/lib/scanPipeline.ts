import {
  buildEscalationRequest,
  fieldsToEscalate,
  mapScanToForm,
  mergeCloudResults,
  scanAccess,
  type FieldExtraction,
  type FormSchema,
  type RecordValues,
} from "@fastmapper/core";
import NetInfo from "@react-native-community/netinfo";
import { randomUUID } from "expo-crypto";
import { escalate, getToken, ScanApiError } from "./api";
import { prepareImage, runOcr, type PreparedImage } from "./ocr";

export interface ScanOutcome {
  image: PreparedImage;
  extractions: FieldExtraction[];
  cloud: "used" | "offline" | "not-needed" | "failed" | "quota" | "not-entitled";
  model?: string;
}

/**
 * The paid "scan to autocomplete" pipeline (docs/RESEARCH.md §3):
 *   photo → resize → on-device OCR → rules/MRZ mapper → (cloud VLM for the
 *   non-green fields, if online) → grounded merge → tiered review.
 */
export async function runScan(form: FormSchema, photoUri: string, record: RecordValues, language?: string): Promise<ScanOutcome> {
  const image = await prepareImage(photoUri);
  const ocr = await runOcr(image);
  const local = await mapScanToForm(form, ocr, record, { language });

  const pending = fieldsToEscalate(form, local.extractions).filter((f) => !record[f.name]);
  if (!pending.length) return { image, extractions: local.extractions, cloud: "not-needed" };

  const access = scanAccess(await getToken());
  if (!access.allowed) return { image, extractions: local.extractions, cloud: "not-entitled" };

  const net = await NetInfo.fetch();
  if (!net.isConnected) return { image, extractions: local.extractions, cloud: "offline" };

  try {
    const req = buildEscalationRequest(form, pending, ocr.lines, { language, idempotencyKey: randomUUID() });
    const { result, model } = await escalate(req, image.base64);
    return { image, extractions: mergeCloudResults(form, local.extractions, result, ocr.lines, { model }), cloud: "used", model };
  } catch (e) {
    const cloud = e instanceof ScanApiError ? (e.status === 429 ? "quota" : e.status === 402 ? "not-entitled" : "failed") : "failed";
    return { image, extractions: local.extractions, cloud };
  }
}
