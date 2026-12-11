# Notes for coding agents

- Read `../README.md` and `README.md` first. The Sully docs this app follows are in `docs-sully/`.
- Every Sully request is billable. Never retry one automatically. Text to JSON results are cached per chunk of pages, by the hash of the schema and the chunk's text (`lib/extract.ts`, `lib/pipeline.ts`).
- Keep each Text to JSON chunk small (`CHUNK_CHARS` in `lib/config.ts`). A long chunk with many entries runs past the gateway's time limit (a 524 after about 125 seconds).
- M1 only ever sees the open items (with their due words) and the flags, never the pages. Keep it that way: it is what keeps text hidden in a record away from the model.
- Pages about another patient, repeated pages and text addressed to an AI are handled in plain code (`lib/plan.ts`, `lib/facts.ts`, `lib/pages.ts`). Never let the model decide which pages belong to the patient.
- Which mentions are the same item, what is open, every due date and every flag are plain code (`lib/plan.ts`, `lib/catalog.ts`, `lib/timing.ts`, `config/orders.json`). M1 writes only the patient's lines and the clinician's questions; plain code checks them (`lib/checks.ts`) and replaces a line that still fails after the one rewrite.
- The app never places an order and never gives advice. Staff decide each item.
- OCR runs locally with tesseract.js (`lib/pages.ts`). Page images never leave the server.
- Code the browser imports (`lib/labels.ts`, `lib/format.ts`) must not import Node modules.
- In development, restart the dev server after editing files under `lib/` or `config/`: it keeps old code and the catalog cached.
