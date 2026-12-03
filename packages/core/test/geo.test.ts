import { describe, expect, it } from "vitest";
import {
  areaSqM,
  buildSubmissionXml,
  captureSettings,
  distanceM,
  formatOdkGeo,
  GeoRecorder,
  HistoryStore,
  lengthM,
  parseOdkGeo,
  parseXlsForm,
  recordsToCsv,
  recordsToGeoJSON,
  toGeoJsonGeometry,
  toWkt,
  validateGeo,
  type GeoFix,
  type GeoVertex,
} from "../src";

// ~100 m in degrees at the equator (WGS84 semi-major axis).
const D = 100 / ((6_378_137 * Math.PI) / 180);
const square: GeoVertex[] = [
  { lat: 0, lon: 0 },
  { lat: 0, lon: D },
  { lat: D, lon: D },
  { lat: D, lon: 0 },
]; // counter-clockwise

const plotForm = () =>
  parseXlsForm({
    settings: [{ form_id: "plots", version: "3" }],
    survey: [
      { type: "text", name: "farmer", label: "Farmer" },
      { type: "integer", name: "trees", label: "Trees" },
      { type: "geopoint", name: "gate", label: "Gate", parameters: "capture-accuracy=3 warning-accuracy=15" },
      { type: "geoshape", name: "plot", label: "Plot boundary", parameters: "min-distance=8 allow-mock-accuracy=true" },
      { type: "geotrace", name: "path", label: "Access path" },
      { type: "note", name: "n1", label: "Thanks" },
    ],
  });

describe("ODK geometry strings", () => {
  it("round-trips points, lines and closes shapes", () => {
    expect(formatOdkGeo("geopoint", [{ lat: -1.2921, lon: 36.8219, alt: 1661.4, acc: 4.2 }])).toBe("-1.2921 36.8219 1661.4 4.2");
    const shape = formatOdkGeo("geoshape", square);
    const pts = shape.split(";");
    expect(pts).toHaveLength(5);
    expect(pts[0]).toBe(pts[4]);
    expect(parseOdkGeo(shape)).toHaveLength(5);
    // Collect writes "; " between points; both forms parse.
    expect(parseOdkGeo("1 2 0 0; 3 4 0 0")).toEqual([
      { lat: 1, lon: 2, alt: 0, acc: 0 },
      { lat: 3, lon: 4, alt: 0, acc: 0 },
    ]);
    expect(parseOdkGeo("1 2")).toEqual([{ lat: 1, lon: 2, alt: 0, acc: 0 }]);
    expect(parseOdkGeo("garbage;1 x")).toEqual([]);
  });

  it("validates point counts, ranges and degenerate areas", () => {
    expect(validateGeo("geotrace", [{ lat: 0, lon: 0 }])).toMatch(/at least 2/);
    expect(validateGeo("geoshape", square.slice(0, 2))).toMatch(/at least 3/);
    expect(validateGeo("geoshape", [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 0, lon: 2 }])).toMatch(/straight line/);
    expect(validateGeo("geopoint", [{ lat: 91, lon: 0 }])).toMatch(/outside/);
    expect(validateGeo("geoshape", parseOdkGeo(formatOdkGeo("geoshape", square)))).toBeNull();
  });
});

describe("measurement", () => {
  it("measures distance, length and area on the sphere", () => {
    expect(distanceM(square[0]!, square[1]!)).toBeCloseTo(100, 1);
    expect(lengthM("geotrace", square.slice(0, 3))).toBeCloseTo(200, 0);
    expect(lengthM("geoshape", square)).toBeCloseTo(400, 0);
    expect(areaSqM(square)).toBeGreaterThan(9_950);
    expect(areaSqM(square)).toBeLessThan(10_050);
    // Winding and closing don't change area.
    expect(areaSqM([...square].reverse())).toBeCloseTo(areaSqM(square), 6);
    // Stored coordinates keep 7 decimals (~1 cm), so allow < 0.5 m² drift.
    expect(areaSqM(parseOdkGeo(formatOdkGeo("geoshape", square)))).toBeCloseTo(areaSqM(square), 0);
  });
});

describe("GeoJSON and WKT", () => {
  it("emits RFC 7946 geometries in lon/lat order with counter-clockwise rings", () => {
    expect(toGeoJsonGeometry("geopoint", [{ lat: -1.5, lon: 36.9 }])).toEqual({ type: "Point", coordinates: [36.9, -1.5] });
    const clockwise = [...square].reverse();
    const poly = toGeoJsonGeometry("geoshape", clockwise)!;
    expect(poly.type).toBe("Polygon");
    const ring = (poly as { coordinates: number[][][] }).coordinates[0]!;
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    // Shoelace in lon/lat: positive ⇒ counter-clockwise.
    let s = 0;
    for (let i = 0; i < ring.length - 1; i++) s += ring[i]![0]! * ring[i + 1]![1]! - ring[i + 1]![0]! * ring[i]![1]!;
    expect(s).toBeGreaterThan(0);
    expect(toGeoJsonGeometry("geotrace", [{ lat: 0, lon: 0 }])).toBeNull();
  });

  it("keeps altitude only when it was measured", () => {
    expect(toGeoJsonGeometry("geopoint", [{ lat: 1, lon: 2, alt: 1500 }])).toEqual({ type: "Point", coordinates: [2, 1, 1500] });
    expect(toWkt("geopoint", [{ lat: 1, lon: 2, alt: 1500 }])).toBe("POINT Z (2 1 1500)");
    expect(toWkt("geotrace", [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }])).toBe("LINESTRING (2 1, 4 3)");
    expect(toWkt("geoshape", square)).toMatch(/^POLYGON \(\(0 0, /);
  });
});

describe("capture", () => {
  const fix = (lat: number, lon: number, acc = 3, extra: Partial<GeoFix> = {}): GeoFix => ({ lat, lon, acc, time: 0, ...extra });

  it("reads ODK capture parameters from the form", () => {
    const form = plotForm();
    const gate = form.fields.find((f) => f.name === "gate")!;
    expect(gate.parameters).toEqual({ "capture-accuracy": "3", "warning-accuracy": "15" });
    expect(captureSettings(gate.parameters)).toMatchObject({ autoAcceptAccuracyM: 3, maxAccuracyM: 15, allowMock: false });
    const plot = form.fields.find((f) => f.name === "plot")!;
    expect(plot.type).toBe("geoshape");
    expect(captureSettings(plot.parameters)).toMatchObject({ minDistanceM: 8, allowMock: true });
    expect(form.fields.find((f) => f.name === "path")!.type).toBe("geotrace");
  });

  it("walking mode ignores jitter, poor accuracy and fake GPS", () => {
    const rec = new GeoRecorder("geoshape", captureSettings({ "min-distance": "5", "warning-accuracy": "10" }));
    expect(rec.offer(fix(0, 0))).toEqual({ ok: true });
    expect(rec.offer(fix(0, D * 0.02))).toEqual({ ok: false, reason: "too-close" }); // 2 m
    expect(rec.offer(fix(0, D, 25))).toEqual({ ok: false, reason: "accuracy" });
    expect(rec.offer(fix(0, D, 3, { mocked: true }))).toEqual({ ok: false, reason: "mock" });
    expect(rec.offer(fix(0, D))).toEqual({ ok: true });
    expect(rec.error()).toMatch(/at least 3/);
    rec.offer(fix(D, D));
    rec.offer(fix(D, 0));
    expect(rec.error()).toBeNull();
    expect(areaSqM(parseOdkGeo(rec.value()))).toBeCloseTo(areaSqM(square), 0);
    rec.undo();
    expect(rec.vertices).toHaveLength(3);
  });

  it("a movement smaller than the reading's own error is not a new vertex", () => {
    const rec = new GeoRecorder("geotrace", captureSettings({ "min-distance": "2", "warning-accuracy": "20" }));
    rec.offer(fix(0, 0, 15));
    expect(rec.offer(fix(0, D * 0.1, 15))).toEqual({ ok: false, reason: "too-close" }); // 10 m < 15 m error
  });

  it("can resume editing an existing shape", () => {
    const rec = new GeoRecorder("geoshape", undefined, parseOdkGeo(formatOdkGeo("geoshape", square)));
    expect(rec.vertices).toHaveLength(4);
  });
});

describe("exports", () => {
  const form = plotForm();
  const records = [
    {
      id: "uuid:1",
      createdAt: Date.UTC(2026, 11, 3, 9),
      status: "final",
      values: {
        farmer: 'Amina "Mama" Wanjiru, Limuru',
        trees: "42",
        gate: "-1.1 36.6 2100 3.5",
        plot: formatOdkGeo("geoshape", square),
        path: "0 0 0 0;0.001 0.001 0 0",
      },
    },
    { id: "uuid:2", createdAt: Date.UTC(2026, 11, 3, 10), status: "final", values: { farmer: "Peter", trees: "" } },
  ];

  it("GeoJSON: one layer per geometry question, typed attributes, nothing dropped", () => {
    const fc = recordsToGeoJSON(form, records, "plot");
    expect(fc.type).toBe("FeatureCollection");
    expect(fc.name).toBe("plots_plot");
    expect(fc.features).toHaveLength(2);
    const [a, b] = fc.features;
    expect(a!.geometry?.type).toBe("Polygon");
    expect(a!.properties.trees).toBe(42);
    expect(a!.properties.plot_area_m2).toBeGreaterThan(9_900);
    expect(a!.properties.plot_vertices).toBe(4);
    expect(a!.properties.gate).toBe("POINT Z (36.6 -1.1 2100)");
    expect(a!.properties._submitted_at).toBe("2026-12-03T09:00:00.000Z");
    expect("n1" in a!.properties).toBe(false);
    expect(b!.geometry).toBeNull();
    expect(b!.properties.trees).toBeNull();
    // Default layer is the first geometry question.
    expect(recordsToGeoJSON(form, records).features[0]!.geometry).toEqual({ type: "Point", coordinates: [36.6, -1.1, 2100] });
    expect(() => recordsToGeoJSON(form, records, "farmer")).toThrow(/no geometry/);
    JSON.parse(JSON.stringify(fc)); // serialisable
  });

  it("CSV: split geopoints, WKT for lines/areas, RFC 4180 quoting", () => {
    const csv = recordsToCsv(form, records);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(
      "_id,_submitted_at,_status,farmer,trees,gate_latitude,gate_longitude,gate_altitude,gate_accuracy,plot_wkt,plot_area_m2,plot_perimeter_m,path_wkt,path_length_m",
    );
    expect(lines[1]).toContain('"Amina ""Mama"" Wanjiru, Limuru",42,-1.1,36.6,2100,3.5,"POLYGON ((');
    expect(lines[1]).toContain('"LINESTRING (0 0, 0.001 0.001)",157.');
    expect(lines[2]).toBe("uuid:2,2026-12-03T10:00:00.000Z,final,Peter,,,,,,,,,,");
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("submissions carry geometries in ODK format and history ignores them", () => {
    const xml = buildSubmissionXml(form, records[0]!.values, { instanceId: "uuid:1" });
    expect(xml).toContain(`<plot>${records[0]!.values.plot}</plot>`);
    expect(xml).toContain("<gate>-1.1 36.6 2100 3.5</gate>");
    const h = new HistoryStore();
    h.recordSubmission(form, records[0]!.values);
    expect(h.topValues(form.id, "gate", Date.now())).toEqual([]);
    expect(h.topValues(form.id, "farmer", Date.now())).toHaveLength(1);
  });
});
