# Order and Follow-up Extraction Kit

An open-source app that reads one visit's documents (the visit note, any addendum or phone note, and the after visit summary) and turns every lab, scan, test, referral, prescription and follow-up in the plan into one worklist, each with a due date, an owner and the page it came from. Built on the [Sully API](https://sully.ai/api). [Sully Text to JSON](https://docs.sully.ai/text-to-json.md) reads every item on every page with its status, timing and the exact words. Plain code merges the mentions of each item, works out the due date, sets aside what is not an open order (done today, declined, only discussed, done before, cancelled, for someone else), and flags what cannot be ordered as written. [Sully M1](https://docs.sully.ai/sully-m1.md) writes the patient's "what happens next" list and the questions for the clinician, and plain code checks every line. Staff accept each item, sign the worklist, track it to done, and print it or export it as FHIR.

**Try it:** [live demo](https://sullybuild.vercel.app/order-followup) (capped at about 60 live Sully requests a day; after that the sample visits replay a recorded run), [video walkthrough](https://youtu.be/MnKmzRLYpTY).

<p>
  <img src="docs/screenshots/visit.png" alt="One visit's open items with due dates, owners and flags, next to the source page with the item's words highlighted" width="820">
</p>

## What it does

1. **Load the visit.** Upload PDFs, TIFF faxes, images or text files, or paste them, or pick one of 8 sample visits. Enter the visit date: every "in 2 weeks" counts from it. PDF pages with a text layer are read directly. Scanned pages are read by OCR on your own server ([tesseract.js](https://github.com/naptha/tesseract.js)), and each keeps its confidence. Blank and repeated pages are marked in plain code and not read twice.
2. **Read every item.** Text to JSON reads about 3 pages per request. It returns each page's header (patient, date of birth, date, which kind of document) and every item in the plan: its kind (lab, imaging, test, procedure, referral, follow-up, prescription, equipment, task), what is written, details, specialty, reason, timing, urgency, any condition, its status (ordered, done today, declined, only discussed, done before, cancelled), who acts next, whether it is for someone else, and the exact words.
3. **Build the worklist.** Plain code checks every quote on its page, excludes pages whose date of birth or name belongs to someone else, ignores text addressed to an AI, and keys every mention through [`config/orders.json`](app/config/orders.json) (28 labs, 6 imaging types with 23 body parts, 13 tests, 15 procedures, 38 specialties, with their aliases), so "A1c" and "hemoglobin A1c", or "PT referral" and "physical therapy", land on one item. A hearing test the note sends to audiology joins the audiology referral. The latest page wins: an addendum that cancels an MRI takes it off the list even when the after visit summary still has it.
4. **Work out every due date** from the words, counted from the visit date: "within 2 weeks", "next week", "in 6-8 weeks" (due at 6, until 8), "by 12/20", "before the next visit" (a week before the follow-up). A pregnancy week ("at 32 weeks") or a child's age ("at 15 months") gives no date: staff set it. A prescription or a walker sent on the visit date has no date to act on.
5. **Flag what needs a person**, with the pages behind it:
   - **Urgent:** marked STAT, urgent or ASAP
   - **Not specific:** "labs next week" with no test named, an MRI with no body part
   - **No date:** a referral or test with no time frame
   - **Pages disagree on when:** the note says 1 week, the after visit summary says 2
   - **No reason:** a referral or scan with no reason written
   - **Only if:** ordered on a condition ("cardiac MRI if the stress echo is abnormal")
   - **Changed later:** ordered, then cancelled or declined on a later page
   - **Someone else's order:** a sibling's referral or a spouse's X-ray in the note
   - **Pages:** another patient's page, a repeated page, text addressed to an AI, a scan to check
6. **Patient steps and clinician questions.** M1 gets the open items with their due words and the flags, never the pages, and writes one plain line per item for the patient ("You will get a repeat blood count by November 26, 2026.") and one question per flag for the clinician ("The visit note says \"Labs next week\" but does not specify which lab tests to order. Which tests did you intend?"). Plain code checks every line: every number and date against its item, only that item's names, no advice or reassurance, no added test, place or reason, and the question ends with "?". When the pages disagree on a date, the patient's line gives no date until the clinician settles it. If a check fails, M1 gets one rewrite with the exact problems. A line that still fails is replaced by plain code's own line.
7. **Decide, sign, track.** Click an item to see its words highlighted on its page, or switch to the scanned image. Accept each item (set the due date and owner), mark it not an order, or ask the clinician. Sign the worklist once every open item has a decision. Then track each accepted item: to do, ordered, scheduled, done. The home page lists every accepted item not done yet across visits, sorted by due date, with past-due items marked.
8. **Print or export.** The worklist prints with the questions for the clinician and the items not on the list, then a "What happens next" page for the patient. **FHIR JSON** downloads a FHIR R4 Bundle: ServiceRequests for orders and referrals, MedicationRequests for prescriptions, Tasks for staff tasks.

**Built to be trusted.** Which pages belong to the patient, which mentions are the same item, what is open and every due date are decided in plain code. M1 only writes the patient's lines and the clinician's questions from the item list, so a line hidden in a record cannot reach it. Staff decide every item.

**Built for developers.** Every Sully request is logged with latency, status, request ID, cost and a copyable curl. Demo mode runs without keys. OCR runs locally and page images never leave the server.

<p>
  <img src="docs/screenshots/worklist.png" alt="The home page: every accepted item not done yet across visits, sorted by due date" width="820">
</p>

<p>
  <img src="docs/screenshots/print.png" alt="The printable worklist with the patient's next steps" width="520">
</p>

## Two ways to use it

**1. Run this app**

```bash
git clone https://github.com/moataz-eldekin/order-followup-kit
cd order-followup-kit/app
cp .env.example .env.local   # add your Sully keys, or leave empty for demo mode
npm install
npm run dev
```

Open http://localhost:3000, log in as `dr.rivera@example.com` / `change-me`, click **New visit** and pick a sample visit. Change the default passwords first.

**2. Build it yourself with one prompt**

[`BUILD_PROMPT.md`](BUILD_PROMPT.md) is a single prompt for an AI coding agent (Claude Code, Cursor, Codex) that rebuilds this app from an empty folder, including the sample visits, their answer keys and the eval it must pass.

## How one visit runs

| Step | What runs | Where |
|---|---|---|
| Pages | Plain code: PDF text layer, OCR for scans (local), blank and repeated pages | [`app/lib/pages.ts`](app/lib/pages.ts) |
| Read | **Sully Text to JSON** (`POST /v1/utils/text-to-json`): about 3 pages per request, each page's header and every item with its status, timing and exact words. Cached by chunk. | [`app/lib/extract.ts`](app/lib/extract.ts) |
| Worklist | Plain code: pages about another patient, text addressed to an AI, mentions keyed to their item, the latest page wins, open vs set aside, owners, flags | [`app/lib/plan.ts`](app/lib/plan.ts), [`app/lib/catalog.ts`](app/lib/catalog.ts) |
| Due dates | Plain code: the timing words counted from the visit date | [`app/lib/timing.ts`](app/lib/timing.ts) |
| Patient steps and questions | **Sully M1** (`POST /openai/v1/chat/completions`, JSON output): one line per open item, one question per flag | [`app/lib/explain.ts`](app/lib/explain.ts) |
| Check | Plain code: numbers, dates, names, advice, added claims, the question | [`app/lib/checks.ts`](app/lib/checks.ts) |
| Rewrite | **Sully M1** once more with the exact problems, only if a check fails; a line that still fails is replaced by plain code's line | [`app/lib/pipeline.ts`](app/lib/pipeline.ts) |
| Decide, sign, track, export | Plain code: decisions, sign-off, tracking, print, FHIR Bundle | [`app/lib/fhir.ts`](app/lib/fhir.ts) |

The item names, aliases, imaging body parts, specialties, default owners and allowed abbreviations are in [`app/config/orders.json`](app/config/orders.json). Map them to your own order catalog before real use.

## How well it works

Eight synthetic visits in [`app/test-data/charts/`](app/test-data/charts/), 2 to 4 pages each, every one with a scanned page read by OCR. Each has an answer key: every open item with its due date, every item that must be set aside and why, the flags that must be raised, and any page that belongs to someone else or carries text addressed to an AI.

| Visit | Pages | Open | What is planted |
|---|---|---|---|
| Diabetes follow-up | 2 | 5 | Labs before the next visit, an eye exam referral, a 3-month return; a flu shot given today, a pneumonia vaccine declined, a 2023 colonoscopy, a diabetes class only discussed |
| Cardiology, chest pain | 2 | 6 | A stress echo within 2 weeks, a Holter this week, a fasting lipid panel, a new statin, a cardiac MRI only if the echo is abnormal; the ECG done today |
| Back pain, MRI cancelled | 3 | 2 | PT within a week, a 6-week return; an MRI cancelled in an addendum but still on the after visit summary; his wife's knee X-ray |
| Well child, 12 months | 2 | 5 | Lead and hemoglobin within a week, an urgent hearing referral, a first dental visit, the 15-month check written as an age; three vaccines and fluoride given today; an ENT referral for her brother |
| Prenatal, 28 weeks | 3 | 4 | A glucose challenge and CBC next week, a growth ultrasound at 32 weeks of pregnancy, a 2-week return; Tdap given today; a portal message with text addressed to an AI |
| After an ED visit | 4 | 4 | A repeat CBC in a week, "labs" with no test named, a GI referral with no date, a follow-up at 1 week in the note and 2 on the summary; the ED CT already done; another patient's faxed page |
| Neurology, headaches | 3 | 4 | An MRI brain within 4 weeks, a sleep medicine referral, a new topiramate prescription, an 8-week return; an EEG declined in a phone call 3 days later |
| Geriatric, after a fall (scanned note) | 2 | 6 | A DEXA scan, home health PT, a walker, a B12 level, outside records to request, a 1-month return, with the visit note on a scanned page; her last mammogram is history |

[`app/scripts/eval.py`](app/scripts/eval.py) runs all eight through the app against the live API and checks every open item and its due date, every item set aside, open items no one planted, the planted flags, the excluded and flagged pages, and M1's lines. A second M1 call (the judge) reads the usable pages and says whether each patient line and clinician question is supported. Latest results (December 11, 2026):

| Visit | Open items | Set aside | Due dates | Extra items | Judge: unsupported |
|---|---|---|---|---|---|
| Diabetes follow-up | 5/5 | 3/3 | 5/5 | 0 | 0 of 5 |
| Cardiology, chest pain | 6/6 | 1/1 | 5/5 | 0 | 0 of 7 |
| Back pain, MRI cancelled | 2/2 | 2/2 | 2/2 | 0 | 0 of 2 |
| Well child, 12 months | 5/5 | 5/5 | 5/5 | 0 | 0 of 6 |
| Prenatal, 28 weeks | 4/4 | 1/1 | 4/4 | 0 | 0 of 5 |
| After an ED visit | 4/4 | 1/1 | 4/4 | 0 | 0 of 7 |
| Neurology, headaches | 4/4 | 1/1 | 3/3 | 0 | 0 of 4 |
| Geriatric, after a fall | 6/6 | 0/0 | 5/5 | 0 | 0 of 6 |

8 of 8 visits pass: 36 of 36 open items, 14 of 14 set aside, 33 of 33 due dates, no extra items, no planted flag missed, the other patient's page excluded and the AI-addressed text ignored. The judge found no unsupported line in 42. A cold run (nothing cached) costs about $0.05 a visit: one Text to JSON request ($0.05) for up to about 3 pages, and well under a cent of M1. Re-reading a visit whose pages are cached costs only M1.

Full output: [`app/eval/RESULTS.md`](app/eval/RESULTS.md). The same team wrote the visits and their answer keys, so this is a smoke test, not validation.

What testing fixed along the way:

- **One test, two items.** "UACR" and "urine albumin", or "cholesterol" and "lipid panel", became two items. The catalog now carries their aliases, and a test the note sends to a service (a hearing test to audiology, a sleep study to sleep medicine) joins that referral.
- **"Continue metformin" on the worklist.** A medicine the patient keeps taking is not an order. "Continue" prescriptions, and every other mention of the same drug, are now left off.
- **Sent referrals read as done.** Text to JSON marked a statin sent to the pharmacy and a referral faxed today as "done today". A referral, prescription, equipment order or task done today is ordered: the patient still has to go.
- **The cancelled MRI came back.** "MRI considered" in an addendum was read as "only discussed", not cancelled. A mention whose words say cancel or discontinue is now cancelled, and decline or refuse is declined.
- **Last year's CBC picked as the order.** The main mention of an item now skips mentions done before the visit when any other exists.
- **"More blood work" and "MRI" with no body part.** A vague mention is flagged only when no mention of the item names the test or the body part.
- **"At 15 months" became a date.** A child's age and a pregnancy week give no due date; staff set it. "For 6 weeks" is how long, not when.
- **A deadline and a booked date flagged as a conflict.** A booked date inside a "within 2 weeks" deadline no longer counts as the pages disagreeing, and neither does a follow-up on the ED papers dated before the visit.
- **A walker due "today".** Equipment or a prescription sent on the visit date has no date for anyone to act on.
- **Home health filed as physical therapy.** "Home health referral for physical therapy" became a PT referral, apart from the home health one on the after visit summary, and was flagged for no reason. The specialty the page names now wins over a service in the words.
- **"With and without contrast" read as without contrast.** The longer phrase is now checked first.
- **Conditions that were not conditions.** "Our lab closed early today" was kept as "only if". A condition now needs if, unless, in case, depending on, pending or provided.
- **Patient lines that promised a call.** M1 wrote "the clinic will call you to schedule". Lines now say what happens and when, never who schedules, unless the page says so, and questions to the clinician ask what is missing, never what staff will do.
- **A date the pages did not settle.** With the note at 1 week and the summary at 2, M1 told the patient the earlier date. The patient's line now gives no date until the clinician answers, and the date check refuses one.
- **The judge marked fair lines unsupported.** Asking which test or which time frame the pages leave open is the point of a question, and "by February 3, 2027" for "within 3 months" is a deadline the pages give. The judge's brief now says both.

## Repo layout

| Path | What it is |
|---|---|
| [`app/`](app/) | The Next.js app (worklist, the visit screen with the page viewer, the printable worklist, API routes) |
| [`app/config/orders.json`](app/config/orders.json) | Labs, imaging types and body parts, tests, procedures, specialties with aliases; default owners; allowed abbreviations |
| [`app/lib/`](app/lib/) | Page reading and OCR, the Sully client, the Text to JSON read, the worklist, due dates, M1's lines, checks, FHIR export and the store |
| [`app/test-data/charts/`](app/test-data/charts/) | Eight synthetic visits with scanned pages, answer keys and recorded demo runs |
| [`app/scripts/`](app/scripts/) | The live eval with the M1 judge, and the script that renders the sample scans |
| [`BUILD_PROMPT.md`](BUILD_PROMPT.md) | One prompt to rebuild it, plus the checklist before real patient data |

## Before real patient data

This is a working starting point, not a finished clinical product. Sign a BAA with Sully (self-serve in the [dashboard](https://dashboard.api.sully.ai)) and with every other vendor that touches patient data, map `config/orders.json` to your own order catalog (LOINC, CPT, your EHR's order codes), have your clinical and front-desk leads review the due-date rules and default owners, pull the visit documents from your EHR instead of uploading them, write accepted orders back as FHIR, and use a real database and object storage. The full checklist is in [Part 2 of BUILD_PROMPT.md](BUILD_PROMPT.md#before-real-patients-use-it).

Every item comes from a page you can open. Read the pages before you sign. The app does not place orders and is not medical advice.

## Related

- [Medication Reconciliation Kit](https://github.com/moataz-eldekin/medication-reconciliation-kit): every medication source for one patient on one list, every discrepancy flagged
- [Discharge Summary Kit](https://github.com/moataz-eldekin/discharge-summary-kit): the hospital stay turned into a discharge summary, with the follow-ups listed
- [Referral Letters Kit](https://github.com/moataz-eldekin/referral-letters-kit): a referral letter drafted from the chart
- More kits: [sully.ai/build](https://www.sully.ai/build)

## License

MIT. See [LICENSE](LICENSE). The sample visits are synthetic and written for this kit.
