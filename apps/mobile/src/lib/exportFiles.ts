import { recordsToCsv, recordsToGeoJSON, type FormSchema } from "@fastmapper/core";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import type { Submission } from "./db";

/**
 * Turn collected records into standard files on the phone:
 *   GeoJSON (RFC 7946) per geometry question → QGIS, ArcGIS, geojson.io, Google Earth Pro
 *   CSV (UTF-8 with BOM so Excel opens accents/Swahili correctly) → Excel, Sheets, QGIS
 * Every export is also kept in the app's own Documents/exports folder.
 */

export type ExportFormat = { kind: "geojson"; field: string } | { kind: "csv" };

export interface ExportFile {
  name: string;
  mimeType: string;
  uti: string;
  contents: string;
}

const stamp = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

const safe = (s: string) => s.replace(/[^\w.-]+/g, "_");

export function buildExport(form: FormSchema, subs: Submission[], format: ExportFormat): ExportFile {
  const records = subs.map((s) => ({ id: s.id, values: s.values, createdAt: s.createdAt, status: s.status }));
  if (format.kind === "geojson") {
    return {
      name: `${safe(form.id)}_${safe(format.field)}_${stamp()}.geojson`,
      mimeType: "application/geo+json",
      uti: "public.json",
      contents: JSON.stringify(recordsToGeoJSON(form, records, format.field), null, 1),
    };
  }
  return {
    name: `${safe(form.id)}_${stamp()}.csv`,
    mimeType: "text/csv",
    uti: "public.comma-separated-values-text",
    contents: "﻿" + recordsToCsv(form, records),
  };
}

/** Write to the app's Documents/exports folder (always done, so nothing is lost). */
export function writeAppCopy(file: ExportFile): File {
  const dir = new Directory(Paths.document, "exports");
  dir.create({ intermediates: true, idempotent: true });
  const f = new File(dir, file.name);
  f.write(file.contents);
  return f;
}

/** Android: the collector picks a folder (e.g. Download) and the file is written there. */
export const canSaveToFolder = Platform.OS === "android";

export async function saveToFolder(file: ExportFile): Promise<string | null> {
  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch {
    return null; // picker dismissed
  }
  const out = dir.createFile(file.name, file.mimeType);
  out.write(file.contents);
  return dir.name || "the chosen folder";
}

/** Share sheet: email, WhatsApp, Drive, or iOS "Save to Files". */
export async function shareExport(file: ExportFile): Promise<void> {
  const local = writeAppCopy(file);
  if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn't available on this device.");
  await Sharing.shareAsync(local.uri, { mimeType: file.mimeType, UTI: file.uti, dialogTitle: file.name });
}
