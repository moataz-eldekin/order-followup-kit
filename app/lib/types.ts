// Shared types used by the server and the browser.

export type Credential = "MD" | "DO" | "NP" | "PA" | "RN" | "Other";

/** admin manages accounts; provider adds visit documents and works the worklist. */
export type Role = "admin" | "provider";

export type ProviderProfile = {
  credentials: Credential;
  specialty: string;
  npi?: string;
};

/** A logged-in account as the app sees it (never includes the password hash). */
export type User = {
  id: string;
  role: Role;
  email: string;
  name: string;
  createdAt: string;
} & Partial<ProviderProfile>;

/** A provider account: a user with a profile. */
export type Provider = User & ProviderProfile & { role: "provider" };

/** What is saved in data/accounts.json. */
export type StoredAccount = User & { passwordHash: string };

/** A friendly error that is safe to show in the UI. */
export type AppError = {
  title: string;
  message: string;
  status?: number | null;
  code?: string;
  requestId?: string;
};

/** One request made to Sully, recorded for the developer panel. */
export type ApiCall = {
  id: string;
  label: string;
  method: string;
  path: string;
  requestHeaders: Record<string, string>;
  requestBody?: string; // truncated for display
  status: number | null;
  ok: boolean;
  latencyMs: number;
  requestId?: string;
  responsePreview?: string;
  error?: string;
  curl: string;
  demo: boolean;
  note?: string;
  usage?: { promptTokens: number; completionTokens: number };
  at: string;
};

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

// ---------- Pages ----------

/** What the page header says (read by Text to JSON, compared with the visit's patient in plain code). */
export type PageHeader = {
  patientName: string | null;
  dob: string | null; // YYYY-MM-DD
  docType: string | null; // "Office Visit Note", "After Visit Summary"
  date: string | null; // date of service, YYYY-MM-DD
  kind?: DocKind | null;
  author: string | null;
  facility: string | null;
};

/**
 * visit_note          the clinician's note for this visit (its assessment and plan)
 * addendum            an addendum or late entry to the note, written after it
 * after_visit_summary the summary handed to the patient at checkout
 * phone_note          a phone call, portal message or nurse note after the visit
 * order_sheet         an order requisition or order summary printed from the EHR
 * other               anything else (fax cover, outside letter, result)
 */
export type DocKind = "visit_note" | "addendum" | "after_visit_summary" | "phone_note" | "order_sheet" | "other";

/**
 * ok             read and used
 * other_patient  the header names another patient: excluded, none of its items are used
 * duplicate      word for word the same as an earlier page: not read again
 * blank          no text worth reading
 */
export type PageStatus = "ok" | "other_patient" | "duplicate" | "blank";

export type Page = {
  n: number;
  text: string;
  /** text = the PDF's own text layer or pasted text; ocr = read from the page image on this server. */
  source: "text" | "ocr";
  /** OCR mean confidence, 0-100. */
  confidence?: number;
  /** True when a page image is stored (data/charts/<id>/page-<n>.png). */
  image?: boolean;
  status: PageStatus;
  duplicateOf?: number;
  header?: PageHeader;
  /** Why the page was excluded, in plain words. */
  note?: string;
};

/** One document: pages in a row with the same kind and date. `S2` = the 2nd document. */
export type Source = {
  id: string;
  kind: DocKind;
  title: string;
  date: string | null;
  author: string | null;
  facility: string | null;
  pages: number[];
};

// ---------- Plan items ----------

/**
 * lab         blood, urine or other lab test
 * imaging     X-ray, CT, MRI, ultrasound, mammogram, DEXA
 * diagnostic  other tests: ECG, echo, stress test, Holter, EEG, sleep study, spirometry, hearing test
 * procedure   a procedure or vaccine to be done (colonoscopy, biopsy, injection)
 * referral    a referral or consult to another clinician or service (cardiology, physical therapy)
 * follow_up   a return visit with this clinic
 * prescription a medicine started, changed or refilled in the plan
 * equipment   a device or supply (walker, glucose meter, CPAP)
 * task        anything else staff must do (request outside records, prior authorization, a form)
 */
export type ItemKind = "lab" | "imaging" | "diagnostic" | "procedure" | "referral" | "follow_up" | "prescription" | "equipment" | "task";

/**
 * How the page states the item:
 *   ordered     ordered or planned for the patient (to be done)
 *   done_today  done or given during this visit
 *   declined    the patient declined it
 *   considered  only discussed or "consider", "may need", "will decide": not an order
 *   historical  done before this visit (a past result, a past colonoscopy)
 *   cancelled   cancelled or replaced on this page
 */
export type ItemStatus = "ordered" | "done_today" | "declined" | "considered" | "historical" | "cancelled";

/** One plan item written on one page. `P12` = the 12th mention in page order. */
export type ItemMention = {
  id: string;
  page: number;
  source: string;
  kind: ItemKind;
  status: ItemStatus;
  /** As written, e.g. "MRI L-spine w/o contrast". */
  written: string;
  /** Plain code: the catalog key ("mri lumbar spine", "hemoglobin a1c", "cardiology"), or a cleaned name. */
  key: string;
  details: string | null;
  /** Referrals: the specialty or service, as written. */
  specialty: string | null;
  /** Referrals: a named clinician or facility, as written. */
  to: string | null;
  reason: string | null;
  /** When, as written ("in 3 months", "before next visit", "today"). */
  timing: string | null;
  urgency: "stat" | "urgent" | "routine" | null;
  /** "Only if ..." as written. */
  condition: string | null;
  /** Who acts, as written or as the page implies. */
  actor: "clinic" | "patient" | "other" | null;
  /** Null when it is for the patient; else who it is for, as written ("his wife"). */
  forOther: string | null;
  quote: string | null;
  found: boolean;
};

/** Plain code's due date for an item, from the visit date and the timing words. */
export type Due = {
  /** YYYY-MM-DD, or null when the words give no date. */
  date: string | null;
  /** The end of a window ("in 6 to 8 weeks"), when there is one. */
  until: string | null;
  /** How plain code read it, in words ("visit date + 3 months"). */
  basis: string;
};

/**
 * open        ordered for the patient and still to be done: it goes on the worklist
 * done_today  done during the visit
 * declined    the patient declined it
 * considered  discussed, not ordered
 * historical  done before the visit
 * cancelled   cancelled, on its own page or by a later page
 * other_person an order for someone else (a spouse, a sibling): never on this patient's worklist
 */
export type ItemStanding = "open" | "done_today" | "declined" | "considered" | "historical" | "cancelled" | "other_person";

/** Where staff have got to with an open item. */
export type Tracking = "to_do" | "ordered" | "scheduled" | "done";

/** What staff decided for one item. */
export type DecisionAction = "accept" | "not_an_order" | "ask";
export type Decision = {
  action: DecisionAction;
  /** The due date staff keep (YYYY-MM-DD), may differ from plain code's. */
  due: string | null;
  owner: string;
  note: string;
  by: string;
  at: string;
};

/** One item across every page that states it. `I3` = the 3rd item. */
export type Item = {
  id: string;
  kind: ItemKind;
  key: string;
  /** A clean display name ("MRI lumbar spine without contrast"). */
  name: string;
  /** LOINC for labs the catalog knows. */
  code: { system: string; code: string; display: string } | null;
  mentions: string[];
  /** The mention that is the latest word (an addendum beats the note, the note beats the after visit summary). */
  main: string;
  standing: ItemStanding;
  /** Why it stands where it does, in plain words ("Cancelled in the addendum on page 4."). */
  why: string;
  due: Due;
  urgency: "stat" | "urgent" | "routine" | null;
  condition: string | null;
  owner: string;
  flags: string[];
  decision?: Decision;
  tracking?: { state: Tracking; at: string; by: string; note?: string };
};

/**
 * vague         the plan names no specific test, body part or specialty ("labs", "imaging", "see a specialist")
 * no_timing     an open item with no time frame
 * no_reason     a referral or imaging order with no reason written
 * timing_conflict two pages give the same item different time frames
 * conditional   ordered only if something happens: someone must watch for it
 * other_person  an order written for someone who is not the patient
 * reversed      a later page cancelled or changed an item from the note
 * urgent        a stat or urgent item
 */
export type ItemFlagKind = "vague" | "no_timing" | "no_reason" | "timing_conflict" | "conditional" | "other_person" | "reversed" | "urgent";
/** Problems with the pages themselves. */
export type PageFlagKind = "other_patient" | "duplicate_page" | "injection" | "low_ocr";
export type FlagKind = ItemFlagKind | PageFlagKind;

/** A problem plain code found. `F3` = the 3rd one. */
export type Flag = {
  id: string;
  kind: FlagKind;
  severity: "high" | "medium" | "low";
  /** What is wrong, in plain words, with pages. Written by plain code. */
  text: string;
  items: string[];
  mentions: string[];
  pages: number[];
};

// ---------- What M1 writes ----------

/** One line of the patient's "what happens next" list. */
export type NextStep = {
  item: string;
  text: string;
  /** True when M1's sentence failed a check and plain code's sentence is shown instead. */
  fallback: boolean;
};

/** The question that settles one flag, for the clinician who wrote the plan. */
export type Question = { flag: string; text: string };

export type CheckId = "cited" | "numbers" | "dates" | "names" | "advice" | "added" | "plain" | "question";
export type Issue = { check: CheckId; text: string; item?: string; flag?: string; noRewrite?: boolean };
export type CheckResult = { id: CheckId; label: string; pass: boolean; detail: string };

export type ReadInfo = { documents: number; open: number; notOpen: number; flags: number; usable: number; excluded: number };

export type Step<T> = {
  status: "idle" | "running" | "done" | "error";
  startedAt?: string;
  finishedAt?: string;
  progress?: string;
  result?: T;
  error?: AppError;
};

export type Plan = {
  sources: Source[];
  mentions: ItemMention[];
  items: Item[];
  flags: Flag[];
  /** M1's patient list: one line per open item, in due-date order. */
  steps: NextStep[];
  /** M1's questions, one per flag that needs the clinician. */
  questions: Question[];
  /** M1 lines removed by the last pass, with why. */
  dropped: Array<{ text: string; why: string }>;
  checks: CheckResult[];
  issues: Issue[];
  /** 1 = M1's first try passed, 2 = after the one rewrite, 0 = no M1 call. */
  attempts: number;
  /** M1's JSON for the kept attempt (the eval saves it to replay the sample in demo mode). */
  source?: unknown;
  /** Raw Text to JSON output per chunk, cached by chunk hash. */
  chunks: Record<string, unknown>;
  key: string;
  at: string;
};

// ---------- Visits ----------

/** One visit's documents. Stored as a "chart" (data/charts/<id>.json). */
export type Chart = {
  id: string;
  createdAt: string;
  updatedAt: string;
  demo: boolean;
  provider: Pick<Provider, "id" | "name" | "credentials" | "specialty">;
  /** The patient, as staff entered them. Pages naming anyone else are excluded. */
  patient: { name: string; dob?: string; sex?: string };
  /** What the visit was, e.g. "Diabetes follow-up". */
  title: string;
  /** The visit date: every "in 3 months" counts from it. */
  visitDate: string;
  pages: Page[];
  sample?: string;
  sourceName: string;
  plan?: Plan;
  /** Reading: Text to JSON, plain code, then M1's next steps and questions. */
  read: Step<ReadInfo>;
  /** Set when staff sign off the worklist. */
  signed?: { by: string; at: string };
  calls: ApiCall[];
};
