import { describe, expect, it } from "vitest";
import { AutocompleteEngine, ChoiceIndex, HistoryStore, nameKey, type Choice } from "../src";
import { householdForm } from "./fixtures";

const DAY = 86_400_000;

describe("HistoryStore", () => {
  it("ranks by recency-weighted frequency and round-trips JSON", () => {
    const form = householdForm();
    const h = new HistoryStore(7);
    const t0 = Date.UTC(2026, 10, 1);
    for (let i = 0; i < 5; i++) h.recordSubmission(form, { county: "nairobi" }, t0);
    for (let i = 0; i < 3; i++) h.recordSubmission(form, { county: "kiambu" }, t0 + 30 * DAY);
    const top = h.topValues(form.id, "county", t0 + 30 * DAY);
    expect(top[0]!.value).toBe("kiambu"); // recent beats old-but-frequent
    const restored = HistoryStore.fromJSON(JSON.parse(JSON.stringify(h.toJSON())));
    expect(restored.topValues(form.id, "county", t0 + 30 * DAY)[0]!.value).toBe("kiambu");
  });
});

describe("AutocompleteEngine", () => {
  const form = householdForm();
  const field = (n: string) => form.fields.find((f) => f.name === n)!;

  it("suggests from cascade-filtered choices with typo tolerance", () => {
    const engine = new AutocompleteEngine(new HistoryStore());
    engine.prepare(form);
    const s = engine.suggest({ form, field: field("subcounty"), input: "limru", record: { county: "kiambu" } });
    expect(s[0]?.value).toBe("limuru");
    // Westlands is in Nairobi, so it must never be offered for Kiambu.
    const all = engine.suggest({ form, field: field("subcounty"), input: "west", record: { county: "kiambu" } });
    expect(all.find((x) => x.value === "westlands")).toBeUndefined();
  });

  it("matches choice labels in any language (Swahili input → English list)", () => {
    const engine = new AutocompleteEngine(new HistoryStore());
    engine.prepare(form);
    const s = engine.suggest({ form, field: field("water_source"), input: "maji ya bom", record: {} });
    expect(s[0]?.value).toBe("piped_water");
  });

  it("offers zero-typing suggestions from history, the last value and conditional context", () => {
    const h = new HistoryStore();
    const now = Date.UTC(2026, 11, 1);
    h.recordSubmission(form, { enumerator: "Wanjiru", county: "kiambu", subcounty: "limuru" }, now - DAY);
    h.recordSubmission(form, { enumerator: "Wanjiru", county: "kiambu", subcounty: "limuru" }, now - DAY);
    h.recordSubmission(form, { enumerator: "Wanjiru", county: "nairobi", subcounty: "westlands" }, now);
    const engine = new AutocompleteEngine(h);
    engine.prepare(form);

    const enumerator = engine.suggest({ form, field: field("enumerator"), input: "", record: {}, now });
    expect(enumerator[0]?.value).toBe("Wanjiru");

    // Given county=kiambu the sub-county prediction must be Limuru even though Westlands is the most recent overall.
    const sub = engine.suggest({ form, field: field("subcounty"), input: "", record: { county: "kiambu" }, now });
    expect(sub[0]?.value).toBe("limuru");
    expect(sub[0]?.sources).toContain("conditional");
  });

  it("does not let the single most recent value beat stronger conditional evidence", () => {
    const h = new HistoryStore();
    const now = Date.UTC(2026, 11, 1);
    for (let i = 0; i < 6; i++) h.recordSubmission(form, { county: "kiambu", subcounty: "limuru" }, now - (10 - i) * 3_600_000);
    h.recordSubmission(form, { county: "kiambu", subcounty: "thika" }, now);
    const engine = new AutocompleteEngine(h);
    engine.prepare(form);
    const sub = engine.suggest({ form, field: field("subcounty"), input: "", record: { county: "kiambu" }, now });
    expect(sub[0]?.value).toBe("limuru");
  });

  it("completes free text word-by-word from the collector's own phrasing", () => {
    const h = new HistoryStore();
    const enumField = field("enumerator");
    h.recordSubmission(form, { enumerator: "Peter Otieno Ochieng" });
    const engine = new AutocompleteEngine(h);
    const s = engine.suggest({ form, field: enumField, input: "Peter Oti", record: {} });
    expect(s.map((x) => x.value)).toContain("Peter Otieno Ochieng");
    const nw = engine.suggest({ form, field: enumField, input: "Peter ", record: {} });
    expect(nw.some((x) => x.value === "Peter otieno" && x.sources.includes("next-word"))).toBe(true);
  });
});

describe("ChoiceIndex at scale", () => {
  it("searches 100k choices with typos quickly", () => {
    const choices: Choice[] = [];
    const syll = ["ka", "ki", "mu", "nya", "wa", "nge", "ri", "to", "lo", "mbe", "si", "ra"];
    for (let i = 0; i < 100_000; i++) {
      const name = `${syll[i % 12]}${syll[Math.floor(i / 12) % 12]}${syll[Math.floor(i / 144) % 12]}${syll[Math.floor(i / 1728) % 12]} ${i}`;
      choices.push({ listName: "village", name: `v${i}`, label: { default: name }, extra: {} });
    }
    choices.push({ listName: "village", name: "target", label: { default: "Kangemi Gichagi" }, extra: {} });
    const t0 = performance.now();
    const idx = new ChoiceIndex(choices);
    const built = performance.now() - t0;
    const t1 = performance.now();
    const hits = idx.search("kangmi gichag");
    const searched = performance.now() - t1;
    expect(hits[0]?.choice.name).toBe("target");
    // Generous bounds for CI; on a laptop this is ~1s build / <50 ms search.
    expect(built).toBeLessThan(8000);
    expect(searched).toBeLessThan(400);
  });
});

describe("nameKey", () => {
  it("normalises common East-African spelling variants", () => {
    expect(nameKey("Mama Wanjiru")).toBe(nameKey("Wanjiiru"));
    expect(nameKey("Otyeno")).toBe(nameKey("Otieno"));
    expect(nameKey("Achieng")).toBe(nameKey("Ajieng"));
  });
});
