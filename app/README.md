# Order and follow-up extraction app

The Next.js app for the [Order and Follow-up Extraction Kit](../README.md).

## Setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000. Without a Sully key the app runs in **demo mode**: the 8 sample visits replay a recorded live run (the read and M1's lines), and no Sully request is sent. OCR still runs, locally. Your own documents need keys.

| Variable | What it does |
|---|---|
| `SULLY_ACCOUNT_ID`, `SULLY_API_KEY` | Your Sully API credentials from [dashboard.api.sully.ai](https://dashboard.api.sully.ai). Leave the key empty for demo mode. |
| `SULLY_API_BASE_URL` | `https://api.sully.ai` |
| `SESSION_SECRET` | Signs the session cookie. Use `openssl rand -hex 32`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin account created on first run. |

The item names and aliases, imaging types and body parts, specialties, default owners and allowed abbreviations are in [`config/orders.json`](config/orders.json). The organization name printed on the worklist is in [`config/clinic.json`](config/clinic.json). Both are written for this kit; map them to your own order catalog.

## Logins

| Role | Default login | Can do |
|---|---|---|
| Admin | `admin@example.com` / `change-me` | Manage provider accounts, view every visit (read only) |
| Provider | `dr.rivera@example.com` / `change-me` | Add visits, read the plan, decide each item, sign, track, print, export FHIR |

Change both passwords before anyone else can reach the app.

## Where things are

| Path | What it is |
|---|---|
| `lib/pages.ts` | PDF text layer, OCR for scans (tesseract.js), TIFF and image pages, pasted text, blank and repeated pages |
| `lib/extract.ts` | The Text to JSON schema (page headers with the kind of document; every item with its status, timing and exact words) and the chunks of pages |
| `lib/catalog.ts` | Item names and keys from `config/orders.json`, vague items, default owners |
| `lib/plan.ts` | Pages about another patient, text addressed to an AI, mentions, items, open vs set aside, every flag |
| `lib/timing.ts` | Due dates from the timing words, counted from the visit date |
| `lib/explain.ts` | M1's patient steps and clinician questions: the prompt, the item lines, the JSON it returns, plain code's own lines |
| `lib/checks.ts` | Plain-code checks on every line and question |
| `lib/pipeline.ts` | The run: read, worklist, M1, the one rewrite and the last pass; decisions, tracking and sign-off |
| `lib/fhir.ts` | The FHIR R4 Bundle (ServiceRequest, MedicationRequest, Task) |
| `app/(print)/transcript/[id]` | The printable worklist and the patient's next steps |
| `scripts/eval.py` | The live eval against `test-data/charts/*/expected.json` |
| `scripts/make-scans.mjs` | Renders each sample's scanned page as an image |

Records are stored as JSON under `data/` (gitignored). Use a real database before real patient data.
