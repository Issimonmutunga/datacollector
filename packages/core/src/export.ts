import type { FormField, FormSchema, RecordValues } from "./form";
import { areaSqM, isGeoKind, lengthM, openVertices, parseOdkGeo, toGeoJsonGeometry, toWkt, type GeoJsonGeometry } from "./geo";

/**
 * Export collected records to standard files the collector can keep on the
 * phone or open in QGIS / ArcGIS / Excel:
 *   - GeoJSON (RFC 7946): one FeatureCollection per geometry question
 *     (GIS layers hold a single geometry type).
 *   - CSV: every question; geopoints split into latitude/longitude/altitude/
 *     accuracy columns (as ODK Central does), lines and areas as WKT.
 */

export interface ExportRecord {
  id: string;
  values: RecordValues;
  createdAt: number;
  status?: string;
}

export interface GeoJsonFeature {
  type: "Feature";
  id: string;
  geometry: GeoJsonGeometry | null;
  properties: Record<string, string | number | null>;
}

export interface GeoJsonFeatureCollection {
  type: "FeatureCollection";
  /** Layer name (a GDAL/QGIS convention; ignored by other readers). */
  name: string;
  features: GeoJsonFeature[];
}

const SKIP_TYPES = new Set(["note"]);

export function geoFieldsOf(form: FormSchema): FormField[] {
  return form.fields.filter((f) => isGeoKind(f.type));
}

function exportedFields(form: FormSchema): FormField[] {
  return form.fields.filter((f) => !SKIP_TYPES.has(f.type));
}

function typedValue(field: FormField, raw: string | undefined): string | number | null {
  if (raw === undefined || raw === "") return null;
  if (field.type === "integer" || field.type === "decimal") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : raw;
  }
  return raw;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Size/quality of a geometry answer, as extra attribute columns. */
function geoMeasures(field: FormField, raw: string | undefined): Record<string, number | null> {
  const kind = field.type;
  if (!isGeoKind(kind)) return {};
  const vs = parseOdkGeo(raw);
  const valid = vs.length > 0 && toGeoJsonGeometry(kind, vs) !== null;
  if (kind === "geopoint") {
    const v = valid ? vs[0]! : undefined;
    return { [`${field.name}_altitude`]: v ? v.alt ?? 0 : null, [`${field.name}_accuracy`]: v ? v.acc ?? 0 : null };
  }
  if (kind === "geotrace") return { [`${field.name}_length_m`]: valid ? r2(lengthM(kind, vs)) : null };
  return {
    [`${field.name}_area_m2`]: valid ? r2(areaSqM(vs)) : null,
    [`${field.name}_perimeter_m`]: valid ? r2(lengthM(kind, vs)) : null,
    [`${field.name}_vertices`]: valid ? openVertices(kind, vs).length : null,
  };
}

/**
 * Records as a GeoJSON FeatureCollection, using `geometryField` (default: the
 * form's first geometry question) as each feature's geometry. Records without
 * a valid geometry keep their attributes with `geometry: null`, so no data is
 * lost. Other geometry answers are included as WKT attributes.
 */
export function recordsToGeoJSON(form: FormSchema, records: ExportRecord[], geometryField?: string): GeoJsonFeatureCollection {
  const geoField = geometryField ? form.fields.find((f) => f.name === geometryField) : geoFieldsOf(form)[0];
  if (!geoField || !isGeoKind(geoField.type)) throw new Error(`Form "${form.id}" has no geometry question${geometryField ? ` named ${geometryField}` : ""}.`);
  const kind = geoField.type;
  const fields = exportedFields(form);

  const features = records.map<GeoJsonFeature>((rec) => {
    const properties: GeoJsonFeature["properties"] = {
      _id: rec.id,
      _submitted_at: new Date(rec.createdAt).toISOString(),
      _status: rec.status ?? null,
    };
    for (const f of fields) {
      const raw = rec.values[f.name];
      if (f.name === geoField.name) {
        Object.assign(properties, geoMeasures(f, raw));
      } else if (isGeoKind(f.type)) {
        properties[f.name] = raw ? toWkt(f.type, parseOdkGeo(raw)) || null : null;
      } else {
        properties[f.name] = typedValue(f, raw);
      }
    }
    return { type: "Feature", id: rec.id, geometry: toGeoJsonGeometry(kind, parseOdkGeo(rec.values[geoField.name])), properties };
  });

  return { type: "FeatureCollection", name: geometryFieldLayerName(form, geoField), features };
}

function geometryFieldLayerName(form: FormSchema, field: FormField): string {
  return geoFieldsOf(form).length > 1 ? `${form.id}_${field.name}` : form.id;
}

function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Records as RFC 4180 CSV (CRLF line endings, no BOM). */
export function recordsToCsv(form: FormSchema, records: ExportRecord[]): string {
  const fields = exportedFields(form);
  const header: string[] = ["_id", "_submitted_at", "_status"];
  for (const f of fields) {
    if (f.type === "geopoint") header.push(`${f.name}_latitude`, `${f.name}_longitude`, `${f.name}_altitude`, `${f.name}_accuracy`);
    else if (f.type === "geotrace") header.push(`${f.name}_wkt`, `${f.name}_length_m`);
    else if (f.type === "geoshape") header.push(`${f.name}_wkt`, `${f.name}_area_m2`, `${f.name}_perimeter_m`);
    else header.push(f.name);
  }
  const rows = records.map((rec) => {
    const row: (string | number | null)[] = [rec.id, new Date(rec.createdAt).toISOString(), rec.status ?? null];
    for (const f of fields) {
      const raw = rec.values[f.name];
      if (f.type === "geopoint") {
        const v = parseOdkGeo(raw)[0];
        row.push(v?.lat ?? null, v?.lon ?? null, v ? v.alt ?? 0 : null, v ? v.acc ?? 0 : null);
      } else if (f.type === "geotrace" || f.type === "geoshape") {
        const vs = parseOdkGeo(raw);
        const m = geoMeasures(f, raw);
        row.push(raw ? toWkt(f.type, vs) || null : null, ...Object.values(m).slice(0, f.type === "geotrace" ? 1 : 2));
      } else {
        row.push(typedValue(f, raw));
      }
    }
    return row;
  });
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
