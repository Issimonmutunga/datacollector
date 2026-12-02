import { describe, expect, it } from "vitest";
import { buildSubmissionXml, choicesFor, labelOf } from "../src";
import { householdForm } from "./fixtures";

describe("parseXlsForm", () => {
  const form = householdForm();

  it("reads settings, languages and fields", () => {
    expect(form.id).toBe("hh_registration");
    expect(form.rootName).toBe("data");
    expect(form.defaultLanguage).toBe("English (en)");
    expect(form.languages).toContain("Kiswahili (sw)");
    expect(form.fields.map((f) => f.name)).toContain("dob");
  });

  it("tracks group paths and select lists", () => {
    const dob = form.fields.find((f) => f.name === "dob")!;
    expect(dob.path).toEqual(["respondent"]);
    const sub = form.fields.find((f) => f.name === "subcounty")!;
    expect(sub.listName).toBe("subcounty");
    expect(sub.choiceFilter).toBe("county=${county}");
  });

  it("reads FastMapper extension columns", () => {
    expect(form.fields.find((f) => f.name === "id_no")!.synonyms).toEqual(["ID No.", "Kitambulisho"]);
    expect(form.fields.find((f) => f.name === "notes")!.scannable).toBe(false);
    expect(form.fields.find((f) => f.name === "location")!.scannable).toBe(false);
  });

  it("evaluates choice_filter cascades", () => {
    const sub = form.fields.find((f) => f.name === "subcounty")!;
    expect(choicesFor(form, sub, { county: "kiambu" }).map((c) => c.name)).toEqual(["limuru", "thika"]);
    expect(choicesFor(form, sub, {}).length).toBe(4); // parent unanswered → unfiltered
  });

  it("falls back across label languages", () => {
    const sex = form.fields.find((f) => f.name === "sex")!;
    expect(labelOf(sex.label, "Kiswahili (sw)")).toBe("Jinsia");
    expect(labelOf(sex.label, "French (fr)")).toBe("Sex");
  });
});

describe("buildSubmissionXml", () => {
  it("nests groups, escapes values and adds meta", () => {
    const form = householdForm();
    const xml = buildSubmissionXml(form, { full_name: "Amina <Ali> & Co", dob: "1990-03-12", county: "kiambu" }, { instanceId: "uuid:1234" });
    expect(xml).toContain('<data id="hh_registration" version="2026120201"');
    expect(xml).toMatch(/<respondent>\s+<full_name>Amina &lt;Ali&gt; &amp; Co<\/full_name>\s+<dob>1990-03-12<\/dob>/);
    expect(xml).toContain("<instanceID>uuid:1234</instanceID>");
    expect(xml).not.toContain("<thanks>");
  });
});
