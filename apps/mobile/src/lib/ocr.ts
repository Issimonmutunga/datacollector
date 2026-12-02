import { recognizeText } from "@infinitered/react-native-mlkit-text-recognition";
import type { OcrResult } from "@fastmapper/core";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

/**
 * On-device OCR (Google ML Kit on Android, ML Kit iOS build) → fastmapper's
 * engine-agnostic OcrResult. Runs fully offline.
 *
 * ML Kit does not expose per-line confidence through this module, so lines
 * get the mapper's default; validators + label scores carry the calibration.
 */

export interface PreparedImage {
  uri: string;
  width: number;
  height: number;
  base64: string;
}

/** Normalise the photo to ~1600px long edge: good OCR accuracy, small cloud upload. */
export async function prepareImage(uri: string, maxEdge = 1600): Promise<PreparedImage> {
  const ctx = ImageManipulator.manipulate(uri);
  const probe = await ctx.renderAsync();
  const scale = Math.min(1, maxEdge / Math.max(probe.width, probe.height));
  if (scale < 1) ctx.resize({ width: Math.round(probe.width * scale) });
  const img = await ctx.renderAsync();
  const saved = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
  return { uri: saved.uri, width: saved.width, height: saved.height, base64: saved.base64 ?? "" };
}

export async function runOcr(img: PreparedImage): Promise<OcrResult> {
  const text = await recognizeText(img.uri);
  let n = 0;
  const lines = text.blocks.flatMap((block) =>
    block.lines.map((line) => ({
      id: `l${n++}`,
      text: line.text,
      box: { x: line.frame.left, y: line.frame.top, w: line.frame.right - line.frame.left, h: line.frame.bottom - line.frame.top },
    })),
  );
  return { width: img.width, height: img.height, lines };
}

/** Crop the evidence region for the review screen (padding around the OCR box). */
export async function cropEvidence(uri: string, box: { x: number; y: number; w: number; h: number }, imgW: number, imgH: number): Promise<string> {
  const pad = Math.max(8, box.h * 0.6);
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  const w = Math.min(imgW - x, box.w + pad * 2);
  const h = Math.min(imgH - y, box.h + pad * 2);
  const out = await (await ImageManipulator.manipulate(uri).crop({ originX: x, originY: y, width: w, height: h }).renderAsync()).saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.7,
  });
  return out.uri;
}
