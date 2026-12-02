import { describe, expect, it } from "vitest";
import {
  HashingNgramEmbedder,
  buildEscalationRequest,
  buildExtractionJsonSchema,
  fieldsToEscalate,
  mapScanToForm,
  mergeCloudResults,
  mrzCheckDigit,
  parseDate,
  parseMrz,
  parseNumber,
  parsePhone,
  type OcrLine,
} from "../src";
import { householdForm } from "./fixtures";

let n = 0;
const line = (text: string, x: number, y: number, w = 200, h = 20, confidence?: number): OcrLine => ({ id: `l${n++}`, text, box: { x, y, w, h }, confidence });

describe("validators", () => {
  it("parses dates in many formats and languages", () => {
    expect(parseDate("12/03/1990")?.value).toBe("1990-03-12");
    expect(parseDate("1990-03-12")?.value).toBe("1990-03-12");
    expect(parseDate("12 Machi 1990")?.value).toBe("1990-03-12");
    expect(parseDate("12 mars 1990")?.value).toBe("1990-03-12");
    expect(parseDate("March 12, 1990")?.value).toBe("1990-03-12");
    expect(parseDate("31/02/1990")).toBeNull();
    const ocrFixed = parseDate("12/O3/199O");
    expect(ocrFixed?.value).toBe("1990-03-12");
    expect(ocrFixed!.quality).toBeLessThan(1);
    expect(parseDate("25/12/1990")?.quality).toBe(1); // unambiguous
    expect(parseDate("05/06/1990")!.quality).toBeLessThan(1); // ambiguous d/m
  });

  it("parses numbers with OCR noise and locale separators", () => {
    expect(parseNumber("KSh 1,250", true)?.value).toBe("1250");
    expect(parseNumber("12,5")?.value).toBe("12.5");
    expect(parseNumber("1.234,56")?.value).toBe("1234.56");
    expect(parseNumber("6 members", true)?.value).toBe("6");
    expect(parseNumber("O7", true)?.value).toBe("7");
  });

  it("normalises Kenyan phone numbers to E.164", () => {
    expect(parsePhone("0712 345 678")?.value).toBe("+254712345678");
    expect(parsePhone("+254 712-345-678")?.value).toBe("+254712345678");
    expect(parsePhone("12345")).toBeNull();
  });
});

describe("MRZ", () => {
  it("computes ICAO check digits", () => {
    expect(mrzCheckDigit("L898902C3")).toBe(6);
    expect(mrzCheckDigit("740812")).toBe(2);
  });

  it("parses a TD3 passport MRZ (ICAO 9303 specimen)", () => {
    const mrz = parseMrz(["P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<", "L898902C36UTO7408122F1204159ZE184226B<<<<<10"])!;
    expect(mrz.format).toBe("TD3");
    expect(mrz.valid).toBe(true);
    expect(mrz.checks.composite).toBe(true);
    expect(mrz.surname).toBe("ERIKSSON");
    expect(mrz.givenNames).toBe("ANNA MARIA");
    expect(mrz.birthDate).toBe("1974-08-12");
    expect(mrz.sex).toBe("F");
  });

  it("parses a TD1 ID-card MRZ with OCR spacing noise", () => {
    const mrz = parseMrz(["I<UTOD231458907<<<<<<<<<<<<<<<", "7408122 F1204159UTO<<<<<<<<<<<6", "ERIKSSON<<ANNA<MARIA<<<<<<<<<<"])!;
    expect(mrz.format).toBe("TD1");
    expect(mrz.valid).toBe(true);
    expect(mrz.documentNumber).toBe("D23145890");
  });
});

describe("mapScanToForm", () => {
  const form = householdForm();

  it("fills a paper registration form with calibrated tiers", async () => {
    const ocr = {
      width: 1000,
      height: 1400,
      lines: [
        line("HOUSEHOLD REGISTRATION", 300, 20, 400, 30),
        line("Full name: Amina Wanjiru Kamau", 50, 100, 500),
        line("Date of Birth", 50, 150, 150),
        line("25/03/1990", 300, 150, 150),
        line("Sex: F", 50, 200, 100),
        line("ID No. 23456789", 50, 250, 300),
        line("Tel: 0712 345 678", 50, 300, 300),
        line("County", 50, 350, 100),
        line("Kiambu", 50, 375, 100),
        line("Household size: 6", 50, 450, 300),
        line("Water source: maji ya bomba", 50, 500, 400),
      ],
    };
    const res = await mapScanToForm(form, ocr);
    const get = (f: string) => res.extractions.find((e) => e.field === f);

    expect(get("full_name")?.value).toBe("Amina Wanjiru Kamau");
    expect(get("dob")?.value).toBe("1990-03-25");
    expect(get("dob")?.reasons.join(" ")).toMatch(/right of label/);
    expect(get("sex")?.value).toBe("female");
    expect(get("id_no")?.value).toBe("23456789");
    expect(get("phone")?.value).toBe("+254712345678");
    expect(get("county")?.value).toBe("kiambu");
    expect(get("hh_size")?.value).toBe("6");
    expect(get("water_source")?.value).toBe("piped_water");

    // Validated typed fields are green; unvalidated free text is never fully trusted.
    expect(get("dob")?.tier).toBe("green");
    expect(get("phone")?.tier).toBe("green");
    expect(get("full_name")!.confidence).toBeLessThan(get("dob")!.confidence);
    // Evidence points back to the source pixels for the review screen.
    expect(get("dob")?.evidence.box).toEqual({ x: 300, y: 150, w: 150, h: 20 });
    // Non-scannable fields never get filled.
    expect(get("notes")).toBeUndefined();
    expect(res.missing).toContain("subcounty");
  });

  it("downgrades fuzzy labels and low OCR confidence to amber", async () => {
    const res = await mapScanToForm(form, {
      width: 1000,
      height: 500,
      lines: [line("Dat of brth: 25/12/1990", 50, 100, 400, 20, 0.7)],
    });
    const dob = res.extractions.find((e) => e.field === "dob");
    expect(dob?.value).toBe("1990-12-25");
    expect(dob?.tier).not.toBe("green");
  });

  it("uses check-digit-verified MRZ for identity fields", async () => {
    const res = await mapScanToForm(
      form,
      {
        width: 1000,
        height: 600,
        lines: [line("I<UTOD231458907<<<<<<<<<<<<<<<", 20, 400, 900), line("7408122F1204159UTO<<<<<<<<<<<6", 20, 430, 900), line("ERIKSSON<<ANNA<MARIA<<<<<<<<<<", 20, 460, 900)],
      },
      {},
      { now: new Date("2026-12-02") },
    );
    const get = (f: string) => res.extractions.find((e) => e.field === f);
    expect(get("dob")?.value).toBe("1974-08-12");
    expect(get("dob")?.source).toBe("mrz");
    expect(get("dob")?.tier).toBe("green");
    expect(get("sex")?.value).toBe("female");
    expect(get("id_no")?.value).toBe("D23145890");
    expect(get("full_name")?.value).toBe("ANNA MARIA ERIKSSON");
  });

  it("accepts a pluggable embedder for label matching", async () => {
    const res = await mapScanToForm(
      form,
      { width: 500, height: 200, lines: [line("Tarehe ya kuzaliwa: 12.03.1990", 10, 10, 400)] },
      {},
      { embedder: new HashingNgramEmbedder() },
    );
    expect(res.extractions.find((e) => e.field === "dob")?.value).toBe("1990-03-12");
  });
});

describe("cloud escalation", () => {
  const form = householdForm();

  it("builds a strict nullable JSON schema with choice enums", () => {
    const fields = fieldsToEscalate(form, []);
    const req = buildEscalationRequest(form, fields, [], { idempotencyKey: "k1" });
    const schema = buildExtractionJsonSchema(req) as { properties: Record<string, any>; required: string[]; additionalProperties: boolean };
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toContain("dob");
    expect(schema.properties.sex.properties.value.anyOf[0].enum).toEqual(["male", "female"]);
    expect(fields.find((f) => f.name === "notes")).toBeUndefined();
  });

  it("only trusts cloud values that are grounded in OCR text and valid", () => {
    const ocrLines = [line("Jina: Juma Hamisi", 0, 0), line("Simu 0722 000 111", 0, 30)];
    const merged = mergeCloudResults(
      form,
      [],
      {
        full_name: { value: "Juma Hamisi", source_text: "Juma Hamisi" },
        phone: { value: "0722000111", source_text: "0722 000 111" },
        dob: { value: "1985-01-01", source_text: "born 1985" }, // hallucinated: not on the page
        sex: { value: "unknown_choice", source_text: "M" }, // invalid enum → dropped
      },
      ocrLines,
      { model: "test-model" },
    );
    const get = (f: string) => merged.find((e) => e.field === f);
    expect(get("full_name")?.tier).toBe("amber"); // grounded free text tops out below green
    expect(get("phone")?.value).toBe("+254722000111");
    expect(get("dob")?.tier).toBe("red");
    expect(get("sex")).toBeUndefined();
  });
});
