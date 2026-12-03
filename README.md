# fastmapper

**Field data collection that does the typing for you.** fastmapper is an offline-first mobile data collector (ODK / KoboToolbox class) built around one goal: fewer taps and keystrokes per record.

- **Smart autocomplete (free)** — every question predicts its answer from the collector's own history, from other answers in the record (village → ward → county, household carry-forward), and from typo-tolerant, multilingual search over choice lists of 100k+ rows.
- **Scan to fill (fastmapper Pro)** — photograph an ID card, paper form, meter or label. fastmapper reads it **on the phone, offline**, fills the form, and asks the collector to check only the answers it isn't sure about (green / amber / red), showing where each answer came from.
- **GPS points, lines and areas (free)** — `geopoint`, `geotrace` and `geoshape` questions record from the phone's GPS, either by walking the boundary or by tapping at each corner, with accuracy limits and fake-GPS rejection. Areas show hectares/acres and a to-scale outline. Records export to **GeoJSON** (one layer per GPS question) and **CSV** (points as lat/lon columns, lines and areas as WKT), saved to a folder on the phone or shared.
- **Drop-in for existing teams** — reads **XLSForm** and submits over **OpenRosa** to ODK Central / KoboToolbox servers.

**Live demo:** https://issimonmutunga.github.io/datacollector/ (the real autocomplete and scan mapper running in your browser, built from `site/` by `.github/workflows/pages.yml`).

Why these choices: see **[docs/RESEARCH.md](docs/RESEARCH.md)** (competitors, vision models, embeddings, stack, monetisation).

## Repository layout

```
packages/core     Platform-agnostic engine (TypeScript, zero deps, unit-tested)
  form.ts           XLSForm parser, choice_filter cascades
  openrosa.ts       XForm instance XML for ODK Central / Kobo
  choiceIndex.ts    Inverted-trigram fuzzy search for huge choice lists
  embeddings.ts     Embedder interface + n-gram hashing embedder + vector index
  autocomplete/     History (frequency × recency), conditional priors, n-grams, RRF fusion
  scan/             OCR → field mapper, validators, MRZ (TD1/TD3), concepts (EN/FR/SW),
                    confidence tiers, cloud escalation schema + grounding merge
  entitlements.ts   Scan paywall gate (signed token, 14-day offline grace)
server            Node API: entitlement tokens, per-org scan metering, cloud vision (Claude)
apps/mobile       Expo SDK 58 / React Native app (expo-router, expo-sqlite, ML Kit OCR)
site              Vite project site with live in-browser demos (deployed to GitHub Pages)
docs              Research & architecture decisions
```

## How "scan to fill" works

1. Photo → resized to ~1600 px → **Google ML Kit OCR on-device** (offline, free).
2. **Deterministic mapper**: pairs labels with values by layout ("Label: value", value right-of / below label), matches labels to form fields using the field's own labels, `fastmapper::synonyms`, and a built-in EN/FR/SW concept dictionary; validates by type (dates in 3 languages, numbers with OCR digit fixes, E.164 phones, choice lists); reads **passport / ID MRZ with ICAO check digits**.
3. **Calibrated confidence → tiers**: green auto-fills, amber needs a tap to confirm, red is shown but not applied.
4. **Only non-green fields** are sent (if online and entitled) to the server, which meters the org's pooled allowance and calls a vision LLM with a **JSON schema generated from the form** (choice enums, nullable fields).
5. Cloud answers are trusted only if **grounded** in the OCR text and valid for the field type — hallucinations land in red.

## Quick start

Requires Node 24.

```bash
npm install
npm test            # core + server unit tests
npm run typecheck
```

### API server

```bash
# Provision an org with Pro and print its key
npm run create-org -w server -- "Demo NGO" --scan --allowance 500 --overage 1000 --days 365
# Run (uses ANTHROPIC_API_KEY or an `ant auth login` profile for cloud scans)
npm run dev -w server
```

| Env var | Default | Purpose |
|---|---|---|
| `FASTMAPPER_SIGNING_KEY` | ephemeral | Ed25519 PEM for entitlement tokens |
| `FASTMAPPER_DB` | `fastmapper.db` | SQLite file for orgs + metering |
| `FASTMAPPER_SCAN_MODEL` | `claude-opus-5-5` | Vision model (e.g. `claude-haiku-5-5` is ~40× cheaper per scan — choose on your eval set) |
| `FASTMAPPER_SCAN_EFFORT` | `medium` | Model effort level |
| `PORT` | `8787` | |

### Mobile app

The app uses native modules (ML Kit, camera, SQLite), so it runs in a **development build**, not Expo Go:

```bash
cd apps/mobile
npx expo run:android      # local build (Android Studio / SDK), or use EAS Build
npm start                 # Metro for the dev client
```

The emulator reaches the local API at `http://10.0.2.2:8787` (change it in **Account & Pro**).

## XLSForm extensions

| Column | Example | Effect |
|---|---|---|
| `fastmapper::synonyms` | `ID No.;Kitambulisho` | Extra labels the scanner looks for |
| `fastmapper::scan` | `no` | Never fill this question from a scan |
| `parameters` | `capture-accuracy=3` | GPS point: save automatically at this accuracy in metres (default 5) |
| `parameters` | `warning-accuracy=10` | GPS: ignore readings worse than this (default 20) |
| `parameters` | `min-distance=8` | Line/area in walk mode: metres between points (default 5) |
| `parameters` | `allow-mock-accuracy=true` | Accept locations from fake-GPS apps (refused by default) |

Geometries are stored in ODK's own format (`lat lon alt acc;…`), so submissions to ODK Central / Kobo need no conversion. Exports use WGS 84 (EPSG:4326), with GeoJSON polygons wound counter-clockwise per RFC 7946.

Choice lists may also carry a `synonyms` column for multilingual / colloquial matching.

## Status

v0.1 — core engine and server are covered by unit tests. The mobile app passes the typecheck and bundles for Android, but has not yet been tested on a device. Not yet supported: repeats, full XPath (`relevant` / `constraint` / `calculate`), media questions, and a basemap behind GPS capture (the outline is drawn without map tiles). See the roadmap in [docs/RESEARCH.md](docs/RESEARCH.md#6-roadmap).
