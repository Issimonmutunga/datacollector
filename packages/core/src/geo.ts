/**
 * Geometry capture and conversion for geopoint / geotrace / geoshape questions.
 *
 * Values are stored exactly as ODK stores them, so submissions to ODK Central
 * and KoboToolbox need no conversion:
 *   geopoint  "lat lon alt acc"
 *   geotrace  "lat lon alt acc;lat lon alt acc;…"        (≥ 2 points)
 *   geoshape  same as geotrace, first point repeated last (≥ 3 distinct points)
 * Exports convert to GeoJSON (RFC 7946, [lon, lat] order) and WKT.
 */

export type GeoKind = "geopoint" | "geotrace" | "geoshape";

export const GEO_KINDS: ReadonlySet<string> = new Set<GeoKind>(["geopoint", "geotrace", "geoshape"]);

export function isGeoKind(type: string): type is GeoKind {
  return GEO_KINDS.has(type);
}

export interface GeoVertex {
  lat: number;
  lon: number;
  /** Metres above the WGS84 ellipsoid (0 when unknown, as ODK does). */
  alt?: number;
  /** Horizontal accuracy radius in metres (0 when unknown). */
  acc?: number;
}

/** A reading from the phone's location provider. */
export interface GeoFix extends GeoVertex {
  /** Epoch ms. */
  time: number;
  /** Android reports mock (fake GPS app) locations. */
  mocked?: boolean;
}

const EARTH_RADIUS_M = 6_378_137; // WGS84 semi-major axis, as used by Turf / most web GIS

const round = (n: number, dp: number) => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

function fmtNum(n: number, dp: number): string {
  const r = round(n, dp);
  return Object.is(r, -0) ? "0" : String(r);
}

/* ------------------------------------------------------------------ */
/* ODK string format                                                   */
/* ------------------------------------------------------------------ */

function fmtVertex(v: GeoVertex): string {
  return `${fmtNum(v.lat, 7)} ${fmtNum(v.lon, 7)} ${fmtNum(v.alt ?? 0, 1)} ${fmtNum(v.acc ?? 0, 1)}`;
}

function sameLatLon(a: GeoVertex, b: GeoVertex): boolean {
  return round(a.lat, 7) === round(b.lat, 7) && round(a.lon, 7) === round(b.lon, 7);
}

/** Format vertices as an ODK value. geoshape rings are closed automatically. */
export function formatOdkGeo(kind: GeoKind, vertices: GeoVertex[]): string {
  if (!vertices.length) return "";
  if (kind === "geopoint") return fmtVertex(vertices[0]!);
  const pts = [...vertices];
  if (kind === "geoshape" && pts.length > 1 && !sameLatLon(pts[0]!, pts[pts.length - 1]!)) pts.push(pts[0]!);
  return pts.map(fmtVertex).join(";");
}

/** Parse an ODK geopoint / geotrace / geoshape value. Malformed points are skipped. */
export function parseOdkGeo(value: string | undefined): GeoVertex[] {
  if (!value) return [];
  const out: GeoVertex[] = [];
  for (const part of value.split(";")) {
    const nums = part.trim().split(/\s+/).map(Number);
    if (nums.length < 2 || nums.slice(0, 2).some((n) => !Number.isFinite(n))) continue;
    const [lat, lon, alt, acc] = nums as [number, number, number?, number?];
    out.push({ lat, lon, alt: Number.isFinite(alt) ? alt : 0, acc: Number.isFinite(acc) ? acc : 0 });
  }
  return out;
}

/** Distinct vertices of a ring/line (drops the closing duplicate of a geoshape). */
export function openVertices(kind: GeoKind, vertices: GeoVertex[]): GeoVertex[] {
  if (kind === "geoshape" && vertices.length > 1 && sameLatLon(vertices[0]!, vertices[vertices.length - 1]!)) return vertices.slice(0, -1);
  return vertices;
}

export function validateGeo(kind: GeoKind, vertices: GeoVertex[]): string | null {
  for (const v of vertices) {
    if (v.lat < -90 || v.lat > 90 || v.lon < -180 || v.lon > 180) return "A point is outside valid latitude/longitude ranges.";
  }
  const pts = openVertices(kind, vertices);
  if (kind === "geopoint") return pts.length === 1 ? null : "Record one location.";
  if (kind === "geotrace") return pts.length >= 2 ? null : "A line needs at least 2 points.";
  const distinct = pts.filter((p, i) => pts.findIndex((q) => sameLatLon(p, q)) === i);
  if (distinct.length < 3) return "An area needs at least 3 different points.";
  if (Math.abs(ringAreaSqM(distinct)) < 0.01) return "The points of this area are in a straight line.";
  return null;
}

/* ------------------------------------------------------------------ */
/* Measurement                                                         */
/* ------------------------------------------------------------------ */

const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceM(a: GeoVertex, b: GeoVertex): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Length of a line in metres (for a geoshape: its perimeter). */
export function lengthM(kind: GeoKind, vertices: GeoVertex[]): number {
  const pts = kind === "geoshape" ? closeRing(openVertices(kind, vertices)) : vertices;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += distanceM(pts[i - 1]!, pts[i]!);
  return total;
}

/**
 * Signed spherical area of a ring in m² (Chamberlain & Duquette 2007, as in
 * Turf). Positive = counter-clockwise when looking at a map with north up.
 */
function ringAreaSqM(ring: GeoVertex[]): number {
  const n = ring.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p1 = ring[i]!;
    const p2 = ring[(i + 1) % n]!;
    const p3 = ring[(i + 2) % n]!;
    sum += (rad(p3.lon) - rad(p1.lon)) * Math.sin(rad(p2.lat));
  }
  return (-sum * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2;
}

/** Area of a geoshape in m². */
export function areaSqM(vertices: GeoVertex[]): number {
  return Math.abs(ringAreaSqM(openVertices("geoshape", vertices)));
}

function closeRing(pts: GeoVertex[]): GeoVertex[] {
  return pts.length && !sameLatLon(pts[0]!, pts[pts.length - 1]!) ? [...pts, pts[0]!] : pts;
}

export function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(m < 10 ? 1 : 0)} m`;
}

export function formatArea(m2: number): string {
  if (m2 >= 10_000) return `${(m2 / 10_000).toFixed(2)} ha (${(m2 / 4046.8564224).toFixed(2)} acres)`;
  return `${m2.toFixed(0)} m²`;
}

/* ------------------------------------------------------------------ */
/* GeoJSON / WKT                                                       */
/* ------------------------------------------------------------------ */

export type Position = [number, number] | [number, number, number];

export type GeoJsonGeometry =
  | { type: "Point"; coordinates: Position }
  | { type: "LineString"; coordinates: Position[] }
  | { type: "Polygon"; coordinates: Position[][] };

function hasAltitude(vs: GeoVertex[]): boolean {
  return vs.some((v) => (v.alt ?? 0) !== 0);
}

function position(v: GeoVertex, withAlt: boolean): Position {
  // RFC 7946 §11.2: 6–7 decimals is plenty (≈1–10 cm).
  const lon = round(v.lon, 7);
  const lat = round(v.lat, 7);
  return withAlt ? [lon, lat, round(v.alt ?? 0, 1)] : [lon, lat];
}

/** RFC 7946 geometry. Polygon exterior rings are wound counter-clockwise (right-hand rule). */
export function toGeoJsonGeometry(kind: GeoKind, vertices: GeoVertex[]): GeoJsonGeometry | null {
  if (validateGeo(kind, vertices)) return null;
  const withAlt = hasAltitude(vertices);
  if (kind === "geopoint") return { type: "Point", coordinates: position(vertices[0]!, withAlt) };
  if (kind === "geotrace") return { type: "LineString", coordinates: vertices.map((v) => position(v, withAlt)) };
  let ring = openVertices(kind, vertices);
  if (ringAreaSqM(ring) < 0) ring = [...ring].reverse();
  return { type: "Polygon", coordinates: [closeRing(ring).map((v) => position(v, withAlt))] };
}

/** OGC Well-Known Text (lon lat order), e.g. for CSV exports. */
export function toWkt(kind: GeoKind, vertices: GeoVertex[]): string {
  const g = toGeoJsonGeometry(kind, vertices);
  if (!g) return "";
  const z = hasAltitude(vertices) ? " Z" : "";
  const p = (c: Position) => c.join(" ");
  if (g.type === "Point") return `POINT${z} (${p(g.coordinates)})`;
  if (g.type === "LineString") return `LINESTRING${z} (${g.coordinates.map(p).join(", ")})`;
  return `POLYGON${z} ((${g.coordinates[0]!.map(p).join(", ")}))`;
}

/* ------------------------------------------------------------------ */
/* Capture                                                             */
/* ------------------------------------------------------------------ */

export interface CaptureSettings {
  /** Readings worse than this (metres) are never used. */
  maxAccuracyM: number;
  /** geopoint: auto-accept as soon as a reading is this good. */
  autoAcceptAccuracyM: number;
  /** Walking mode: minimum metres between recorded vertices. */
  minDistanceM: number;
  /** Accept locations from fake-GPS apps (Android "mock location"). */
  allowMock: boolean;
}

export const DEFAULT_CAPTURE: CaptureSettings = {
  maxAccuracyM: 20,
  autoAcceptAccuracyM: 5,
  minDistanceM: 5,
  allowMock: false,
};

/**
 * Capture settings from XLSForm `parameters`, using ODK's names where they exist:
 *   capture-accuracy=3   (geopoint auto-accept threshold)
 *   warning-accuracy=10  (readings worse than this are refused)
 *   allow-mock-accuracy=true
 * plus fastmapper's `min-distance=5` for walking mode.
 */
export function captureSettings(parameters: Record<string, string> | undefined): CaptureSettings {
  const p = parameters ?? {};
  const num = (k: string, fallback: number) => {
    const n = Number(p[k]);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const autoAccept = num("capture-accuracy", DEFAULT_CAPTURE.autoAcceptAccuracyM);
  return {
    autoAcceptAccuracyM: autoAccept,
    maxAccuracyM: Math.max(autoAccept, num("warning-accuracy", DEFAULT_CAPTURE.maxAccuracyM)),
    minDistanceM: num("min-distance", DEFAULT_CAPTURE.minDistanceM),
    allowMock: ["true", "yes", "1"].includes((p["allow-mock-accuracy"] ?? "").toLowerCase()),
  };
}

export type FixVerdict = { ok: true } | { ok: false; reason: "mock" | "accuracy" | "too-close" };

/**
 * Decides which GPS readings become vertices. Pure logic so it is unit-tested
 * and shared by every platform; the app feeds it location updates.
 */
export class GeoRecorder {
  private pts: GeoFix[];

  constructor(
    readonly kind: GeoKind,
    readonly settings: CaptureSettings = DEFAULT_CAPTURE,
    initial: GeoVertex[] = [],
  ) {
    this.pts = openVertices(kind, initial).map((v) => ({ ...v, time: 0 }));
  }

  get vertices(): readonly GeoFix[] {
    return this.pts;
  }

  /** Is this reading usable at all? */
  check(fix: GeoFix): FixVerdict {
    if (fix.mocked && !this.settings.allowMock) return { ok: false, reason: "mock" };
    if ((fix.acc ?? Infinity) > this.settings.maxAccuracyM) return { ok: false, reason: "accuracy" };
    return { ok: true };
  }

  /** Walking mode: add the reading if it is accurate and far enough from the last vertex. */
  offer(fix: GeoFix): FixVerdict {
    const v = this.check(fix);
    if (!v.ok) return v;
    const last = this.pts[this.pts.length - 1];
    if (last) {
      // Require the move to exceed both the spacing and the reading's own error, so GPS jitter while standing still adds nothing.
      const needed = Math.max(this.settings.minDistanceM, fix.acc ?? 0);
      if (distanceM(last, fix) < needed) return { ok: false, reason: "too-close" };
    }
    this.pts.push(fix);
    return { ok: true };
  }

  /** Tap mode: add the reading where the collector is standing. */
  add(fix: GeoFix): FixVerdict {
    const v = this.check(fix);
    if (!v.ok) return v;
    if (this.kind === "geopoint") this.pts = [fix];
    else this.pts.push(fix);
    return { ok: true };
  }

  undo(): void {
    this.pts.pop();
  }

  clear(): void {
    this.pts = [];
  }

  error(): string | null {
    return validateGeo(this.kind, this.pts);
  }

  value(): string {
    return formatOdkGeo(this.kind, this.pts);
  }
}

/** For geopoint capture: the most accurate usable reading seen so far. */
export function betterFix(current: GeoFix | undefined, next: GeoFix): GeoFix {
  if (!current) return next;
  return (next.acc ?? Infinity) <= (current.acc ?? Infinity) ? next : current;
}
