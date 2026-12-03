# fastmapper — Research & Architecture Decisions

_Research date: 2 December 2026. Package versions checked against npm on that date. Items marked **[unverified]** could not be confirmed from a primary source and must be tested before we depend on them._

fastmapper is a mobile field data-collection app (ODK / KoboToolbox class) whose single goal is **less work per record for the data collector**. Two levers:

1. **Smart autocomplete (free tier)** — every input predicts what the collector is about to type, from their own history, from related fields in the record, and from fuzzy / semantic search over choice lists.
2. **Scan to autocomplete (paid tier)** — point the camera at an ID, paper form, label, meter, receipt or signboard; fastmapper fills the form and asks a human to confirm only the fields it is unsure of.

---

## 1. Market: where the gap is

| Product | Form standard | Offline | Price (as found) | Scan / photo-to-field shipped? |
|---|---|---|---|---|
| ODK Collect + Central | XLSForm (reference) | Yes | Self-host free; ODK Cloud $199–$499/mo | **No** — OCR requested on the forum since 2016 |
| KoboToolbox | XLSForm (ODK fork) | Yes | Free for nonprofits; paid ~$21–$159/mo [unverified] | **No** — has audio transcription/translation (cloud, quota) |
| ArcGIS Survey123 | XLSForm | Yes, but **AI needs internet** | Bundled in ArcGIS seats | Yes, Nov 2026 GA — cloud (Azure OpenAI), credit-metered |
| Fulcrum | Proprietary | Yes | $43–$55/user/mo | Audio FastFill; **Photo FastFill still early access** |
| CommCare | Own (XForms) | Yes | $100–$4,000/mo | No |
| SurveyCTO | XLSForm | Yes | $257–$765/mo | No (AI credits for translation/transcription only) |
| Zoho Forms / Jotform / FastField | Proprietary | Partly | Commercial per-user | OCR autofill, online, credit-metered |

**Documented pain points** (ODK & Kobo forums): huge select lists (villages, facilities, agents — 15k–180k rows) that lag or crash low-end phones; duplicate submissions (~0.5% at Kobo); bad GPS on cheap devices; transcription errors and fabricated data; Android-version cut-offs stranding old devices.

**White space fastmapper targets**

1. **Offline, on-device scan-to-fill.** Nobody in the NGO/XLSForm segment ships it; Survey123's is cloud-only.
2. **Instant fuzzy + semantic search over 100k-row choice lists** on 3 GB phones.
3. **History- and context-aware autocomplete** (repeat visits, household rosters, cascades).
4. **Confidence-scored validation with evidence crops** — collectors check only amber/red fields; supervisors get audit provenance.
5. **Duplicate detection at capture time.**

**XLSForm compatibility is effectively mandatory** for NGOs / research / government. fastmapper must read XLSForm and submit over OpenRosa to existing ODK Central and KoboToolbox servers so switching cost is ~zero.

## 2. Autocomplete & embeddings

**Finding: v1 does not need a neural model to get most of the savings.** The biggest wins are cheap signals:

| Generator | What it does | Cost |
|---|---|---|
| History (frequency × recency decay) | "You entered _Kiambu_ 40 times this week" | µs |
| Conditional / cascade priors | P(value \| other fields) e.g. village→ward→county, household carry-forward | µs |
| Fuzzy choice search | Normalised prefix + trigram + Jaro-Winkler, typo tolerant, over all label languages + synonyms | <30 ms on 100k rows |
| Free-text n-gram | Per-field next-word prediction for repetitive notes | µs |
| Semantic (embeddings) | Cross-lingual / synonym match ("maji ya bomba" → `piped_water`, "D.O.B" → `date_of_birth`) | 20–80 ms/query on-device [unverified] |

Results are merged with **Reciprocal Rank Fusion** (`Σ wᵢ / (60 + rankᵢ)`) — no score calibration needed; later replaced by a learned linear combination trained on accept/reject logs.

**Embedding model choice**

| Model | Size | Swahili/French | License | Verdict |
|---|---|---|---|---|
| **multilingual-e5-small** (int8 ONNX) | 118 MB | Yes (XLM-R base, ~100 langs) | MIT | **v2 default**, download-on-demand |
| bekko-embedding-v1-a8m | ~110 MB | 100+ langs, Swahili unreported | MIT | Benchmark against e5-small |
| potion-multilingual-128M (Model2Vec static) | ~64 MB int8/PCA | 101 langs | MIT | **v1.5**: pure JS, microsecond lookups |
| EmbeddingGemma-300M | ~190 MB | Weak on AfriMTEB | Gemma terms | Avoid |
| MiniLM / bge-small / arctic-xs | ~23 MB | English only | — | Avoid |

Runtime: `onnxruntime-react-native` (1.24.x) or `react-native-executorch` (0.11.x, needs a custom e5 export). Vector search: **brute-force cosine over Float32Array** is enough (scoped per choice list / field, <50k vectors); `sqlite-vec` only beyond that (still pre-1.0).

**v1 ships a dependency-free character n-gram hashing embedder** behind the same `Embedder` interface, so semantic matching works from day one and the neural model is a drop-in upgrade.

## 3. Vision: "scan to autocomplete"

### On-device options (late 2026)

| Option | Size / license | RN runtime | Fit |
|---|---|---|---|
| **Google ML Kit Text Recognition v2** | Free, on-device, Latin incl. FR/SW | `@infinitered/react-native-mlkit-text-recognition` 5.x, `react-native-vision-camera-ocr-plus` 2.x | **v1 primary** — fast, offline, boxes |
| ML Kit Barcode + Document Scanner | Free | `@react-native-ml-kit/barcode-scanning`, `react-native-document-scanner-plugin` | v1 — QR/IDs, crop & deskew |
| PP-OCRv6 (PaddleOCR) | 8–25 MB, Apache-2.0 | `react-native-executorch` | v2 — more scripts |
| Qwen3.5-0.8B / 2B VLM | Apache-2.0, OCRBench 79–85 | `llama.rn` (RC) [vision GGUF unverified] | v2 on ≥6 GB devices |
| LFM2.5-VL-450M / 1.6B(-Extract) | LFM Open License [check terms] | `react-native-executorch` (official) | v2 candidate; Extract variant English-only |
| Gemma 4 E2B | 2.6 GB, Apache-2.0 | `react-native-litert-lm` (JSON-constrained) | v2 flagship-only |
| Gemini Nano / Apple Foundation Models | System model | ML Kit GenAI / `@react-native-ai/apple` | Opportunistic on flagships |

On-device VLMs are **not yet viable as the primary path on 3–4 GB phones** (multi-GB, multi-second). They become an opt-in tier in v2.

### Cloud fallback (only for low-confidence fields)

| Model | $/1M in/out | ≈ $/image | Structured output |
|---|---|---|---|
| Claude Haiku 5.5 (`claude-haiku-5-5`) | $0.10 / $0.50 | ~$0.0004 | JSON schema (GA) |
| Claude Opus 5.5 (`claude-opus-5-5`, server default) | $4 / $20 | ~$0.01–0.02 | JSON schema (GA) |
| Gemini Flash-Lite | $0.25 / $1.50 | ~$0.001 | JSON schema |
| GPT-5 mini | $0.25 / $2 | ~$0.001 | JSON schema |
| Mistral OCR / Document AI | $4–5 per 1k pages | ~$0.005 | Doc-centric |

Provider is pluggable on the server. **Decision: build a labelled set of 300–500 real captures (EN/FR/SW; IDs, forms, meters, labels) and pick the provider on per-field exact-match × cost**, not on marketing benchmarks.

### Chosen pipeline (hybrid)

```
Camera / doc scanner ─► ML Kit OCR (lines + boxes, offline)
                         │
                         ▼
          Deterministic mapper (packages/core/scan)
          • label↔value pairing by layout (right-of / below / "Label: value")
          • label → field match: synonyms + fuzzy + embeddings, EN/FR/SW
          • typed validators: date, number+unit, phone, ID, MRZ checksum, barcode
          • choice fields: fuzzy/semantic match to choice list
                         │
           per-field calibrated confidence ─► green: auto-fill
                         │                    amber: confirm (shows evidence crop)
                         ▼                    red:   leave empty
      low-confidence fields only ─► server /v1/scan/extract
          (entitlement check, atomic quota decrement, cloud VLM with
           JSON schema built from the form, grounding check vs OCR text)
          offline? → queued, synced later
```

**Confidence is computed, not self-reported**: OCR confidence × validator pass × label-match score × rules/VLM agreement × grounding (VLM `source_text` must fuzzy-match OCR tokens). Thresholds are tuned on the labelled set.

**Evidence**: each filled field keeps the source text and bounding box; the app crops it for the review screen and stores provenance (rules / on-device / cloud + model version) in submission metadata for audit.

## 4. Stack

| Concern | Choice | Why |
|---|---|---|
| App framework | **React Native + Expo SDK 58** (RN 0.88, New Arch, dev builds, EAS) | One codebase Android+iOS; best ML package ecosystem; only maintained ODK engine is TS; Flutter not installed |
| Camera / OCR | `expo-camera` + `@infinitered/react-native-mlkit-text-recognition`; VisionCamera v5 for live mode later | Expo modules, dev-build friendly |
| Storage | `expo-sqlite` + outbox table; files in `expo-file-system` | ODK/Kobo sync is push-only — a sync engine adds nothing in v1 |
| Forms | XLSForm subset parser in `packages/core` (v1) → spike `@getodk/xforms-engine` on Hermes (needs DOMParser polyfill) [unverified] | Ship now, converge on ODK engine for full spec |
| Submission | OpenRosa multipart to ODK Central / KoboToolbox | Drop-in on existing servers |
| Backend | Node 24 + TypeScript, `node:sqlite` for metering (→ Postgres later) | Zero-dep, fast to stand up |
| Paywall | **Server-side entitlement** `scan_autocomplete`; org licences sold off-store (Stripe + M-Pesa via aggregator/Daraja); RevenueCat only if selling to individuals | Apple 3.1.3(c) / Play "consumption-only" allow org licences without IAP |

## 5. Monetisation

- **Free**: full collection app, XLSForm, offline, smart autocomplete, fuzzy search for big lists.
- **fastmapper Pro (scan)**: org-level pooled scan allowance; **soft cap, never a hard stop mid-survey** (Zoho's "credits ran out, type it yourself" is a trap).
  - Hypothesis to validate with buyers: ~500 scans/mo free trial pool; packs ~$10–20 per 1,000–2,000 scans; flat project/org licences for grant budgets; nonprofit discount.
  - On-device scans are ~free to serve → margin comes from cloud escalations and document templates (IDs, meters).
- Entitlement is a short-lived signed token cached on device with a **14-day offline grace period**. Cloud scans decrement quota atomically server-side with an idempotency key; on-device scans are soft-metered on next sync.
- M-Pesa can't do card-style recurring billing → invoice per period with STK Push or use an aggregator (Pesapal / Flutterwave).

## 6. Roadmap

**v1 (this repo)** — XLSForm subset, offline collection, OpenRosa submit, smart autocomplete (history + cascade + fuzzy + n-gram embeddings + RRF), scan pipeline with ML Kit + rules + confidence tiers, cloud escalation endpoint, entitlement & metering. GPS geopoint / geotrace / geoshape capture (walk or tap-per-corner, accuracy gate, mock-location rejection) with GeoJSON (RFC 7946) and CSV/WKT export.

**v1.1** — offline basemap under GPS capture (MapLibre + MBTiles/PMTiles), GeoPackage export, snapping to existing features, VisionCamera live OCR mode, document scanner, MRZ/barcode templates, evidence crops, duplicate detection, accept/reject logging.

**v2** — multilingual-e5-small on-device; on-device VLM tier for ≥6 GB devices; PP-OCRv6 for more scripts; learned ranker; `@getodk/xforms-engine` for full XForm spec; fine-tune a small VLM on validated corrections (with consent).

## 7. Risks to retire early

1. `@getodk/xforms-engine` on Hermes (DOMParser / XMLSerializer / randomUUID polyfills) [unverified].
2. ML Kit confidence availability on both platforms [unverified].
3. On-device latency on real Helio/Unisoc devices — measure, don't estimate.
4. `react-native-executorch` pins `react-native-worklets <0.14`.
5. LFM license commercial threshold; Qwen3.5 GGUF vision support.

## Sources (selection)

- ODK Central API — https://docs.getodk.org/central-api-openrosa-endpoints/
- ODK OCR request thread — https://forum.getodk.org/t/ocr-integration-in-odk-to-extract-text-data-from-image/6768
- Large choice list threads — https://forum.getodk.org/t/external-csv-choice-list-capped-at-14-998-rows-self-hosted-free-need-180k-selectable-agents-offline/57478
- Kobo duplicates — https://community.kobotoolbox.org/t/submissions-being-duplicated-with-same-uuid/12503/10
- Survey123 AI — https://doc.esri.com/en/arcgis-survey123/latest/get-started/survey123-ai.html
- Fulcrum changelog — https://feedback.fulcrumapp.com/changelog/ios-release-260800
- ML Kit text recognition languages — https://developers.google.com/ml-kit/vision/text-recognition/v2/languages
- react-native-executorch — https://docs.swmansion.com/react-native-executorch/
- AfriMTEB (EACL 2026) — https://aclanthology.org/2026.eacl-long.171/
- multilingual-e5-small ONNX — https://huggingface.co/Xenova/multilingual-e5-small
- RRF — https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf
- Expo SDK 58 — https://expo.dev/changelog/sdk-58
- App Store guidelines 3.1.3(c) — https://developer.apple.com/app-store/review/guidelines/
- Play consumption-only apps — https://support.google.com/googleplay/android-developer/answer/10281818
