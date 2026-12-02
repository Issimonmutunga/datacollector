import {
  AutocompleteEngine,
  ChoiceIndex,
  HistoryStore,
  labelOf,
  mapScanToForm,
  sampleHouseholdForm,
  type Choice,
  type OcrLine,
  type Suggestion,
} from "@fastmapper/core";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const form = sampleHouseholdForm();
const LANG = form.defaultLanguage;
const fieldByName = (n: string) => form.fields.find((f) => f.name === n)!;

/* ---------------- Smart autocomplete ---------------- */

let history = new HistoryStore();
let engine = new AutocompleteEngine(history);
engine.prepare(form);

const acField = $<HTMLSelectElement>("ac-field");
const acInput = $<HTMLInputElement>("ac-input");
const acCounty = $<HTMLSelectElement>("ac-county");
const acCountyWrap = $<HTMLLabelElement>("ac-county-wrap");
const acOut = $<HTMLOListElement>("ac-out");

const demoFields = ["subcounty", "water_source", "county", "enumerator", "full_name"];
acField.innerHTML = demoFields.map((n) => `<option value="${n}">${esc(labelOf(fieldByName(n).label, LANG, n))}</option>`).join("");

function renderSuggestions(target: HTMLElement, items: Suggestion[], emptyText: string) {
  target.innerHTML = items.length
    ? items
        .map(
          (s) =>
            `<li><span class="val">${esc(s.label)}</span><span class="tags">${s.sources.map((src) => `<span class="tag ${src}">${src}</span>`).join("")}</span></li>`,
        )
        .join("")
    : `<li class="empty">${esc(emptyText)}</li>`;
}

function runAutocomplete() {
  const field = fieldByName(acField.value);
  acCountyWrap.style.display = field.name === "county" ? "none" : "";
  const record = acCounty.value ? { county: acCounty.value } : {};
  const items = engine.suggest({ form, field, input: acInput.value, record, language: LANG, limit: 6 });
  renderSuggestions(acOut, items, acInput.value ? "No match." : "Nothing to predict yet: simulate some past submissions.");
}

function simulateHistory() {
  const now = Date.now();
  const day = 86_400_000;
  const people = ["Amina Wanjiru", "Peter Otieno Ochieng", "Grace Akinyi", "Joseph Kamau", "Mary Njeri"];
  for (let i = 0; i < 40; i++) {
    const kiambu = i % 4 !== 0;
    const county = kiambu ? "kiambu" : i % 8 === 0 ? "nairobi" : "kisumu";
    const subcounty = county === "kiambu" ? (i % 3 === 0 ? "thika" : "limuru") : county === "nairobi" ? "westlands" : "kisumu_east";
    history.recordSubmission(
      form,
      {
        enumerator: i < 30 ? "Wanjiru Mwangi" : "Otieno Brian",
        county,
        subcounty,
        water_source: county === "kiambu" ? "borehole" : "piped_water",
        full_name: people[i % people.length],
      },
      now - (40 - i) * day * 0.5,
    );
  }
  $("ac-history-status").textContent = "40 submissions learned: frequency × recency, county → sub-county, enumerator name and free-text phrasing.";
  runAutocomplete();
}

acField.addEventListener("change", () => {
  acInput.value = "";
  runAutocomplete();
});
acInput.addEventListener("input", runAutocomplete);
acCounty.addEventListener("change", runAutocomplete);
$("ac-history").addEventListener("click", simulateHistory);
$("ac-reset").addEventListener("click", () => {
  history = new HistoryStore();
  engine = new AutocompleteEngine(history);
  engine.prepare(form);
  $("ac-history-status").textContent = "No history yet: the collector's first day.";
  runAutocomplete();
});
runAutocomplete();

/* ---------------- 100k village search ---------------- */

let bigIndex: ChoiceIndex | null = null;
const bigInput = $<HTMLInputElement>("big-input");
const bigStatus = $<HTMLParagraphElement>("big-status");
const bigOut = $<HTMLOListElement>("big-out");

$("big-build").addEventListener("click", async (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  btn.disabled = true;
  bigStatus.textContent = "Generating 100,000 villages…";
  await new Promise((r) => setTimeout(r, 20));
  const syll = ["ka", "ki", "mu", "nya", "wa", "nge", "ri", "to", "lo", "mbe", "si", "ra", "go", "chi", "ndu"];
  const choices: Choice[] = [];
  for (let i = 0; i < 100_000; i++) {
    const w1 = syll[i % 15]! + syll[Math.floor(i / 15) % 15]! + syll[Math.floor(i / 225) % 15]!;
    const w2 = syll[Math.floor(i / 3375) % 15]! + syll[(i * 7) % 15]! + syll[(i * 11) % 15]!;
    const name = `${w1[0]!.toUpperCase()}${w1.slice(1)} ${w2[0]!.toUpperCase()}${w2.slice(1)}`;
    choices.push({ listName: "village", name: `v${i}`, label: { default: name }, extra: {} });
  }
  choices.push({ listName: "village", name: "kangemi", label: { default: "Kangemi Gichagi" }, extra: {} });
  const t0 = performance.now();
  bigIndex = new ChoiceIndex(choices);
  bigStatus.textContent = `Indexed ${bigIndex.size.toLocaleString()} villages in ${Math.round(performance.now() - t0)} ms. Now search with typos.`;
  bigInput.disabled = false;
  bigInput.focus();
});

bigInput.addEventListener("input", () => {
  if (!bigIndex) return;
  const t0 = performance.now();
  const hits = bigIndex.search(bigInput.value, { limit: 6 });
  const ms = performance.now() - t0;
  renderSuggestions(
    bigOut,
    hits.map((h) => ({ value: h.choice.name, label: labelOf(h.choice.label, "default"), score: h.score, sources: ["choices"] })),
    bigInput.value ? "No match." : "",
  );
  bigStatus.textContent = `${hits.length} results in ${ms.toFixed(1)} ms across ${bigIndex.size.toLocaleString()} rows.`;
});

/* ---------------- Scan to fill ---------------- */

const SAMPLES: Record<string, string> = {
  paper: [
    "HOUSEHOLD REGISTRATION",
    "Full name: Amina Wanjiru Kamau",
    "Date of birth: 25/03/1990",
    "Sex: F",
    "ID No. 23456789",
    "Tel: 0712 345 678",
    "County",
    "Kiambu",
    "Household size: 6 members",
    "Water source: borehole",
  ].join("\n"),
  swahili: [
    "USAJILI WA KAYA",
    "Jina kamili: Juma Hamisi Mwinyi",
    "Tarehe ya kuzaliwa: 12 Machi 1985",
    "Jinsia: Mwanaume",
    "Nambari ya simu: +254 722 000 111",
    "Kitambulisho: 30112233",
    "Water source: maji ya bomba",
  ].join("\n"),
  id: [
    "REPUBLIC OF UTOPIA",
    "IDENTITY CARD",
    "I<UTOD231458907<<<<<<<<<<<<<<<",
    "7408122F1204159UTO<<<<<<<<<<<6",
    "ERIKSSON<<ANNA<MARIA<<<<<<<<<<",
  ].join("\n"),
  messy: ["Fu1l nme: Otieno Brian", "Dat of brth: O5/06/1992", "Sx: M", "Phone 0733-555-010", "Hsehold sz: l2"].join("\n"),
};

const scanInput = $<HTMLTextAreaElement>("scan-input");
const scanOut = $<HTMLTableSectionElement>("scan-out");
const tierLabel = { green: "Auto-filled", amber: "Check", red: "Unsure" } as const;

async function runScanDemo() {
  const lines: OcrLine[] = scanInput.value
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean)
    .map((text, i) => ({ id: `l${i}`, text, box: { x: 40, y: 40 + i * 36, w: Math.max(80, text.length * 11), h: 24 } }));
  const res = await mapScanToForm(form, { width: 1000, height: 40 + lines.length * 36, lines });
  const byField = new Map(res.extractions.map((e) => [e.field, e]));
  const counts = { green: 0, amber: 0, red: 0 };
  res.extractions.forEach((e) => counts[e.tier]++);
  $("scan-summary").textContent = `Answers: ${counts.green} auto-filled · ${counts.amber} to check · ${counts.red} unsure`;
  scanOut.innerHTML = form.fields
    .filter((f) => f.scannable)
    .map((f) => {
      const e = byField.get(f.name);
      const q = esc(labelOf(f.label, LANG, f.name));
      if (!e) return `<tr><td>${q}</td><td class="empty">not found</td><td></td></tr>`;
      return `<tr><td>${q}</td><td><b>${esc(e.display)}</b><span class="why">${esc(e.reasons.join(" · "))}</span></td><td><span class="tier ${e.tier}">${tierLabel[e.tier]} ${Math.round(e.confidence * 100)}%</span></td></tr>`;
    })
    .join("");
}

document.querySelectorAll<HTMLButtonElement>("[data-sample]").forEach((b) =>
  b.addEventListener("click", () => {
    scanInput.value = SAMPLES[b.dataset.sample!]!;
    void runScanDemo();
  }),
);
let scanTimer: ReturnType<typeof setTimeout> | undefined;
scanInput.addEventListener("input", () => {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(() => void runScanDemo(), 200);
});
scanInput.value = SAMPLES.paper!;
void runScanDemo();
