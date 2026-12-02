import type { CloudResponse, EscalationRequest } from "@fastmapper/core";

export interface ScanImage {
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  /** base64, no data: prefix */
  data: string;
}

export interface VisionResult {
  result: CloudResponse;
  model: string;
}

/**
 * A cloud vision model that fills form fields from a photo. Pluggable so the
 * provider can be chosen on a labelled eval set (docs/RESEARCH.md §3).
 */
export interface VisionProvider {
  readonly name: string;
  extract(req: EscalationRequest, image: ScanImage): Promise<VisionResult>;
}

export class VisionRefusalError extends Error {}
