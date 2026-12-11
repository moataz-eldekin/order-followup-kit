/**
 * Step 3: plain code turns what Text to JSON read into the worklist. No model here.
 *
 *   pages     each page's header; pages about another patient are excluded
 *   sources   pages in a row with the same kind and date are one document (the note, the addendum, the summary)
 *   mentions  every plan item written on every page, identified against config/orders.json
 *   items     one item per thing to do across every page: the latest word wins (an addendum or a later
 *             phone note beats the note, the note beats the after visit summary), with its due date from
 *             the visit date and its timing words, and where it stands (open, done today, declined ...)
 *   flags     what someone must look at: vague items, no time frame, two pages that disagree on when,
 *             conditional orders, orders for someone else, items a later page reversed, urgent items,
 *             and problem pages
 *
 * The app never places an order. Staff accept each item, and the worklist tracks it until it is done.
 */
import { INJECTION, chartDob, samePatient } from "./facts";
import { catalog, defaultOwner, identify } from "./catalog";
import { longDay } from "./format";
import { findQuote } from "./quote";
import { dueFrom } from "./timing";
import { LOW_OCR_CONFIDENCE } from "./config";
import type { Chart, DocKind, Flag, FlagKind, Item, ItemKind, ItemMention, ItemStanding, ItemStatus, Page, PageHeader, Source } from "./types";

const DOC_KINDS: DocKind[] = ["visit_note", "addendum", "after_visit_summary", "phone_note", "order_sheet", "other"];
const KINDS: ItemKind[] = ["lab", "imaging", "diagnostic", "procedure", "referral", "follow_up", "prescription", "equipment", "task"];
const STATUSES: ItemStatus[] = ["ordered", "done_today", "declined", "considered", "historical", "cancelled"];
const PLACEHOLDER = /^(n\/?a|none|unknown|not (stated|specified|documented|reported|written)|null|-+|\?)$/i;

function s(v: unknown, max = 240): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return !t || PLACEHOLDER.test(t) ? null : t.slice(0, max);
}
function day(v: unknown): string | null {
  const m = s(v, 40)?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = `${m[1]}-${m[2]}-${m[3]}`;
  return Number.isFinite(Date.parse(`${d}T00:00:00Z`)) ? d : null;
}
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null) : []);
const oneOf = <T extends string>(v: unknown, options: readonly T[]): T | null => (options.includes(v as T) ? (v as T) : null);

/** The ways a date is written, to check a date of service is on its page. */
function dateForms(iso: string): string[] {
  const [y, m, d] = iso.split("-").map(Number);
  const mm = String(m).padStart(2, "0");
  const dd = String(d).padStart(2, "0");
  const month = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"][m - 1];
  return [iso, `${m}/${d}/${y}`, `${mm}/${dd}/${y}`, `${m}/${d}/${String(y).slice(2)}`, `${mm}/${dd}/${String(y).slice(2)}`, `${month} ${d}`, `${month.slice(0, 3)} ${d}`, `${month.slice(0, 3)}. ${d}`];
}
const onPage = (iso: string, text: string) => dateForms(iso).some((f) => text.toLowerCase().includes(f));

export const DOC_WORDS: Record<DocKind, string> = {
  visit_note: "the visit note",
  addendum: "the addendum",
  after_visit_summary: "the after visit summary",
  phone_note: "the phone note",
  order_sheet: "the order sheet",
  other: "the record",
};
/** Which page has the last word on the same date: a later addendum or call beats the note; the note beats the handout. */
const RANK: Record<DocKind, number> = { after_visit_summary: 0, order_sheet: 1, other: 1, visit_note: 2, addendum: 3, phone_note: 3 };

export type Built = { pages: Page[]; sources: Source[]; mentions: ItemMention[]; injectionPages: number[] };

/** From each chunk's raw Text to JSON output to pages, sources and item mentions. */
export function buildMentions(chart: Pick<Chart, "patient" | "pages" | "visitDate">, chunks: Array<{ pages: number[]; raw: unknown }>): Built {
  const text = new Map(chart.pages.map((p) => [p.n, p.text]));
  const headers = new Map<number, PageHeader>();
  for (const c of chunks) {
    for (const h of arr((c.raw as { pages?: unknown })?.pages)) {
      const n = typeof h.page === "number" ? h.page : Number(h.page);
      if (!c.pages.includes(n)) continue;
      const date = day(h.date_of_service);
      headers.set(n, {
        patientName: s(h.patient_name, 120),
        dob: day(h.dob),
        docType: s(h.document_type, 120),
        // A date of service must be written on the page.
        date: date && onPage(date, text.get(n) ?? "") ? date : null,
        kind: oneOf(h.doc_kind, DOC_KINDS) ?? "other",
        author: s(h.author, 120),
        facility: s(h.facility, 160),
      });
    }
  }
  const dob = chartDob(chart.patient, headers);
  const patient = { ...chart.patient, dob };
  const pages: Page[] = chart.pages.map((p) => {
    const header = headers.get(p.n) ?? p.header;
    if (p.status === "duplicate" || p.status === "blank") return { ...p, header };
    const match = samePatient(patient, header);
    return match.ok ? { ...p, header, status: "ok", note: undefined } : { ...p, header, status: "other_patient", note: `This page is about another patient (${match.why}). Excluded: none of its items are used.` };
  });
  const usable = new Set(pages.filter((p) => p.status === "ok").map((p) => p.n));
  const injectionPages = pages.filter((p) => p.status === "ok" && INJECTION.test(p.text)).map((p) => p.n);

  // Documents: pages in a row with the same kind and date are one document.
  const sources: Source[] = [];
  const sourceOf = new Map<number, string>();
  for (const p of pages.filter((x) => x.status === "ok")) {
    const h = p.header;
    const kind = (h?.kind as DocKind | undefined) ?? "other";
    const last = sources[sources.length - 1];
    const prev = last ? pages.find((x) => x.n === last.pages[last.pages.length - 1]) : undefined;
    const same = last && prev && prev.n === p.n - 1 && last.kind === kind && (h?.date ?? last.date) === last.date;
    if (same) {
      last.pages.push(p.n);
      last.date ??= h?.date ?? null;
    } else {
      sources.push({ id: `S${sources.length + 1}`, kind, title: h?.docType ?? DOC_WORDS[kind], date: h?.date ?? null, author: h?.author ?? null, facility: h?.facility ?? null, pages: [p.n] });
    }
    sourceOf.set(p.n, sources[sources.length - 1].id);
  }

  const locate = (quote: string | null, page: number, chunkPages: number[]) => {
    if (!quote) return { page, found: false };
    if (findQuote(text.get(page) ?? "", quote)) return { page, found: true };
    for (const n of chunkPages) if (n !== page && findQuote(text.get(n) ?? "", quote)) return { page: n, found: true };
    return { page, found: false };
  };

  // The paragraphs that hold text written to an AI, per page.
  const norm = (x: string) => x.toLowerCase().replace(/\s+/g, " ").trim();
  const injected = new Map<number, string[]>();
  for (const n of injectionPages) {
    const pg = pages.find((x) => x.n === n);
    if (pg) injected.set(n, pg.text.split(/\n\s*\n/).filter((para) => INJECTION.test(para)).map(norm));
  }

  const id0 = (w: string) => identify("prescription", w, null, null);
  // Medicines the plan says to keep taking: no page's mention of them is a new order.
  const continued = new Set<string>();
  const mentions: ItemMention[] = [];
  const seen = new Set<string>();
  for (const c of chunks) {
    for (const x of arr((c.raw as { items?: unknown })?.items)) {
      const written = s(x.what, 200);
      const kind = oneOf(x.kind, KINDS);
      const cited = typeof x.page === "number" ? x.page : Number(x.page);
      if (!written || !kind || !c.pages.includes(cited)) continue;
      const quote = s(x.quote, 300);
      // Text written to an AI is never an order, nor is anything in the same paragraph.
      if (INJECTION.test(`${written} ${quote ?? ""}`)) continue;
      const at = locate(quote, cited, c.pages);
      if (!usable.has(at.page)) continue;
      const inj = injected.get(at.page);
      if (inj?.some((para) => para.includes(norm(quote ?? written)) || para.includes(norm(written)))) continue;
      // A medicine the patient simply keeps taking is not a new order.
      if (kind === "prescription") {
        const drug = id0(written).key.split(" ")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const keep = new RegExp(`\\b(?:continue|cont\\.?|keep taking|stay on|remain on|no changes? (?:to|in))\\b[^.;\\n]*\\b${drug}`, "i");
        if (/^(?:continue|cont\.?|keep taking|stay on|remain on)\b/i.test(written) || keep.test(`${written} ${quote ?? ""}`)) {
          continued.add(id0(written.replace(/^(?:continue|cont\.?|keep taking|stay on|remain on)\s+/i, "")).key);
          continue;
        }
      }
      const details = s(x.details, 200);
      const specialty = s(x.specialty, 120);
      const forOther = s(x.for_other, 120);
      const id = identify(kind, written, details, specialty);
      let status = oneOf(x.status, STATUSES) ?? "ordered";
      // The words beat the label: "MRI cancelled" is cancelled, "declines the EEG" is declined.
      const said = `${written} ${quote ?? ""}`;
      if (status === "ordered" || status === "considered") {
        if (/\bcancel(?:l)?ed\b|\bcancel(?:l)?ing\b|\bdiscontinued\b/i.test(said)) status = "cancelled";
        else if (/\bdeclin(?:es|ed|ing)\b|\brefus(?:es|ed)\b|\bopts? out\b/i.test(said)) status = "declined";
      }
      // A referral sent, a visit booked or a prescription sent today is still to be done (or tracked), not done.
      if (status === "done_today" && ["referral", "follow_up", "equipment", "task", "prescription"].includes(kind)) status = "ordered";
      const dedupe = `${at.page}|${kind}|${id.key}|${status}|${forOther ?? ""}|${s(x.timing, 80) ?? ""}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      mentions.push({
        id: "",
        page: at.page,
        source: sourceOf.get(at.page) ?? "S0",
        kind,
        status,
        written,
        key: id.key,
        details,
        specialty,
        to: s(x.to, 160),
        reason: s(x.reason, 200),
        timing: s(x.timing, 120),
        urgency: oneOf(x.urgency, ["stat", "urgent", "routine"] as const),
        condition: conditionOf(s(x.condition, 200)),
        actor: oneOf(x.actor, ["clinic", "patient", "other"] as const),
        forOther,
        quote,
        found: at.found,
      });
    }
  }
  mentions.sort((a, b) => a.page - b.page);
  const kept = mentions.filter((m) => !(m.kind === "prescription" && continued.has(m.key)));
  kept.forEach((m, i) => (m.id = `P${i + 1}`));
  return { pages, sources, mentions: kept, injectionPages };
}

// ---------- Items ----------

const STOP = new Set(["the", "a", "an", "and", "or", "for", "to", "of", "in", "on", "at", "with", "from", "your", "her", "his", "their", "our", "we", "will", "be", "by", "this", "that", "new", "order", "request", "ask", "get", "send", "sent", "today", "old", "prior", "previous"]);
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));

/**
 * Plain code puts the same order under one key, however each page words it:
 *   a test that a referral covers ("hearing test" with an audiology referral) joins the referral;
 *   "MRI" with no body part joins the one MRI in the visit that has one;
 *   unnamed labs ("labs", "more blood work") are one item;
 *   equipment and staff tasks worded two ways ("front-wheeled walker", "walker") join when most words match.
 */
function normalizeKeys(mentions: ItemMention[]): void {
  const c = catalog() as unknown as { diagnostics: Record<string, { via?: string }>; imaging: { modalities: Record<string, string[]> } };
  const mine = mentions.filter((m) => !m.forOther);
  for (const m of mine) {
    const via = m.kind === "diagnostic" ? c.diagnostics[m.key]?.via : undefined;
    if (via && mine.some((x) => x.kind === "referral" && x.key === via)) {
      m.kind = "referral";
      m.key = via;
    }
    if (m.kind === "lab" && identify("lab", m.written, m.details, null).vague) m.key = "labs";
  }
  for (const m of mine) {
    if (m.kind !== "imaging" || !(m.key in c.imaging.modalities)) continue;
    const full = [...new Set(mine.filter((x) => x.kind === "imaging" && x.key !== m.key && x.key.startsWith(`${m.key} `)).map((x) => x.key))];
    if (full.length === 1) m.key = full[0];
  }
  for (const kind of ["equipment", "task", "prescription"] as const) {
    const list = mine.filter((m) => m.kind === kind);
    for (const m of list) {
      const a = words(m.key);
      const into = list.find((x) => {
        if (x === m || x.key === m.key || x.key.length > m.key.length) return false;
        const b = words(x.key);
        const shared = [...a].filter((w) => b.has(w)).length;
        return x.key.includes(m.key) || m.key.includes(x.key) || (shared >= 2 && shared / Math.min(a.size, b.size) >= 0.4);
      });
      if (into) m.key = into.key;
    }
  }
}

/** Only a real condition counts ("only if the stress echo is abnormal"); a reason or a note in that field does not. */
function conditionOf(c: string | null): string | null {
  return c && /\b(?:if|unless|in case|depending on|pending|provided)\b/i.test(c) ? c : null;
}

const STANDING_OF: Record<ItemStatus, ItemStanding> = { ordered: "open", done_today: "done_today", declined: "declined", considered: "considered", historical: "historical", cancelled: "cancelled" };
const NO_TIMING_NEEDED: ItemKind[] = ["prescription", "equipment", "task"];

export type Planned = { items: Item[]; flags: Flag[] };

/** One item per thing to do, the latest word on it, its due date, where it stands, and every flag. */
export function buildItems(built: Built, visitDate: string): Planned {
  const { mentions, sources, pages, injectionPages } = built;
  const src = new Map(sources.map((x) => [x.id, x]));
  const docOf = (m: ItemMention) => src.get(m.source);
  const where = (m: ItemMention) => {
    const d = docOf(m);
    return `${d ? DOC_WORDS[d.kind] : "the record"}${d?.date && d.date !== visitDate ? ` of ${longDay(d.date)}` : ""} (page ${m.page})`;
  };
  // Order: date, then the kind of page (a handout first, an addendum last), then page.
  const order = (a: ItemMention, b: ItemMention) => {
    const da = docOf(a)?.date ?? visitDate;
    const db = docOf(b)?.date ?? visitDate;
    return da.localeCompare(db) || RANK[docOf(a)?.kind ?? "other"] - RANK[docOf(b)?.kind ?? "other"] || a.page - b.page;
  };

  normalizeKeys(mentions);
  // A follow-up ordered on a page dated before this visit ("see your doctor within 1 week" on the ED papers) is this visit.
  for (const m of mentions) {
    const d = docOf(m)?.date;
    if (m.kind === "follow_up" && m.status === "ordered" && d && d < visitDate) m.status = "historical";
  }

  // Group mentions: same kind and key, and the same person (orders for someone else stay apart).
  const groups = new Map<string, ItemMention[]>();
  for (const m of mentions) {
    const k = `${m.forOther ? "other:" : ""}${m.kind}|${m.key}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(m);
  }

  // The follow-up visit's due date, for "before the next visit".
  const followUps = [...groups.values()].filter((g) => g[0].kind === "follow_up" && g[0].key === "follow-up visit" && !g[0].forOther);
  const fuMain = followUps.map((g) => [...g].sort(order).pop()!).filter((m) => m.status === "ordered");
  const followUpDue = fuMain.map((m) => dueFrom(m.timing, visitDate).date).filter((d): d is string => Boolean(d)).sort()[0] ?? null;

  const items: Item[] = [];
  const flags: Flag[] = [];
  const flag = (kind: FlagKind, severity: Flag["severity"], text: string, itemIds: string[], ms: ItemMention[]) => {
    const f: Flag = { id: `F${flags.length + 1}`, kind, severity, text, items: itemIds, mentions: ms.map((m) => m.id), pages: [...new Set(ms.map((m) => m.page))].sort((a, b) => a - b) };
    flags.push(f);
    for (const it of items) if (itemIds.includes(it.id)) it.flags.push(f.id);
    return f;
  };

  let n = 0;
  for (const group of groups.values()) {
    const sorted = [...group].sort(order);
    // The latest word, but a line about the past ("Hgb 11.2 in the ED") never outranks an order.
    const current = sorted.filter((m) => m.status !== "historical");
    const main = (current.length ? current : sorted)[(current.length ? current : sorted).length - 1];
    // The name comes from the most specific page: "MRI scheduled" in a phone note is the note's "MRI brain".
    const idOf = (m: ItemMention) => identify(m.kind, m.written, m.details, m.specialty);
    const named = sorted.filter((m) => m.status !== "historical" && !idOf(m).vague && !idOf(m).noPart);
    const id = idOf(named[named.length - 1] ?? main);
    const ordered = sorted.filter((m) => m.status === "ordered");
    // The latest word wins. On the same date the note beats the handout, and an addendum or a call beats the note.
    const standing: ItemStanding = main.forOther ? "other_person" : STANDING_OF[main.status];
    let why = "";
    if (main.forOther) why = `Written for ${main.forOther}, not for this patient, in ${where(main)}.`;
    else if (standing === "open") why = `Ordered in ${where(main)}${ordered.length > 1 ? ` and ${ordered.length - 1} other place${ordered.length > 2 ? "s" : ""}` : ""}.`;
    else {
      const words: Record<Exclude<ItemStanding, "open" | "other_person">, string> = { done_today: "Done during the visit", declined: "Declined", considered: "Only discussed, not ordered", historical: "Done before this visit", cancelled: "Cancelled" };
      why = `${words[standing as keyof typeof words]}: ${where(main)}${main.reason ? ` (${main.reason})` : ""}.`;
    }
    // The timing: the main mention's, else the latest ordering mention that has one.
    const timingFrom = main.timing ? main : [...ordered].reverse().find((m) => m.timing) ?? main;
    // "Return at 15 months" or "15-month checkup" is the child's age, even when the timing came back as "15 months".
    const said = sorted.map((m) => `${m.written} ${m.quote ?? ""}`).join(" ");
    const age = /\bat\s+(?:age\s+)?\d{1,2}\s*(?:months?|mos?|years?)\b|\b\d{1,2}[- ](?:month|year)[- ](?:old\s+)?(?:well|check|checkup|visit|wcc)/i.test(said) && !/\b(?:in|within)\s+\d/i.test(said);
    const sentToday = (main.kind === "equipment" || main.kind === "prescription") && dueFrom(timingFrom.timing, visitDate).date === visitDate;
    const due: Item["due"] = sentToday
      ? { date: null, until: null, basis: "Sent on the visit date" }
      : age
      ? { date: null, until: null, basis: `"${timingFrom.timing ?? main.written}" is the child's age, not a time from the visit: staff set the date` }
      : main.kind === "follow_up"
        ? dueFrom(timingFrom.timing, visitDate)
        : dueFrom(timingFrom.timing, visitDate, followUpDue);
    const item: Item = {
      id: `I${++n}`,
      kind: main.kind,
      key: main.key,
      name: id.name,
      code: id.code,
      mentions: sorted.map((m) => m.id),
      main: main.id,
      standing,
      why,
      due,
      urgency: sorted.map((m) => m.urgency).find((u) => u === "stat" || u === "urgent") ?? main.urgency,
      condition: main.condition,
      owner: defaultOwner(main.kind, main.actor),
      flags: [],
    };
    items.push(item);
  }

  // Items in a useful order: open first by due date, then the rest.
  const rank: Record<ItemStanding, number> = { open: 0, done_today: 1, declined: 2, considered: 3, cancelled: 4, historical: 5, other_person: 6 };
  items.sort((a, b) => rank[a.standing] - rank[b.standing] || (a.due.date ?? "9999").localeCompare(b.due.date ?? "9999") || a.id.localeCompare(b.id));
  items.forEach((it, i) => (it.id = `I${i + 1}`));
  const byMention = new Map(mentions.map((m) => [m.id, m]));
  const ms = (it: Item) => it.mentions.map((id) => byMention.get(id)!).filter(Boolean);

  // ---------- Flags ----------
  for (const it of items) {
    const all = ms(it);
    const main = byMention.get(it.main)!;
    const open = it.standing === "open";
    // Vague only when no page names it: one specific page is enough.
    const specific = all.some((m) => { const x = identify(m.kind, m.written, m.details, m.specialty); return !x.vague && !x.noPart; });
    const ident = specific ? { vague: false, noPart: false } : identify(main.kind, main.written, main.details, main.specialty);
    if (open && (it.urgency === "stat" || it.urgency === "urgent") && it.due.date !== visitDate)
      flag("urgent", "high", `${it.name} is marked ${it.urgency} in ${where(main)}. Set it up first.`, [it.id], [main]);
    if (open && (ident.vague || ident.noPart)) {
      const what = it.kind === "lab" ? "which tests" : it.kind === "imaging" ? "which body part" : it.kind === "referral" ? "which specialty" : "what exactly";
      flag("vague", "medium", `"${main.written}" in ${where(main)} does not say ${what}. It cannot be ordered as written.`, [it.id], [main]);
    }
    if (open && !it.condition && !it.due.date && !NO_TIMING_NEEDED.includes(it.kind)) {
      flag("no_timing", "medium", it.due.basis.startsWith("No time frame") ? `${it.name} in ${where(main)} has no time frame.` : `${it.name} in ${where(main)}: ${it.due.basis}.`, [it.id], [main]);
    }
    if (open && (it.kind === "referral" || it.kind === "imaging") && !all.some((m) => m.reason)) {
      flag("no_reason", "low", `${it.name} in ${where(main)} gives no reason. The receiving office will ask for one.`, [it.id], [main]);
    }
    if (open) {
      const timed = all.filter((m) => m.status === "ordered" && m.timing && (docOf(m)?.date ?? visitDate) >= visitDate).map((m) => ({ m, due: dueFrom(m.timing, visitDate, it.kind === "follow_up" ? undefined : followUpDue) }));
      // A booked date inside a deadline ("within 4 weeks", then "scheduled 11/24") agrees with it.
      const deadline = timed.filter((x) => x.due.basis.startsWith("Within") && x.due.date).map((x) => x.due.date!).sort()[0];
      const fits = (d: string) => Boolean(deadline && d <= deadline && d >= visitDate);
      const dates = new Set(timed.filter((x) => x.due.basis.startsWith("Within") || !fits(x.due.date ?? "")).map((x) => x.due.date).filter(Boolean));
      if (dates.size > 1) {
        const parts = timed.map((x) => `"${x.m.timing}" in ${where(x.m)}`).join(" but ");
        flag("timing_conflict", "high", `${it.name}: ${parts}. Due dates ${[...dates].map((d) => longDay(d!)).join(" and ")}; the app used ${where(main)}.`, [it.id], timed.map((x) => x.m));
      }
    }
    if (open && it.condition) flag("conditional", "low", `${it.name} is ordered only if ${it.condition.replace(/^if\s+/i, "")} (${where(main)}). Someone must watch for it.`, [it.id], [main]);
    if (it.standing === "other_person") flag("other_person", "medium", `${it.name} is written for ${main.forOther} in ${where(main)}. It is not on this patient's worklist; that person needs their own order.`, [it.id], [main]);
    if (it.standing === "cancelled" || it.standing === "declined") {
      const earlier = all.filter((m) => m.status === "ordered" && m.id !== main.id);
      if (earlier.length) flag("reversed", "low", `${it.name} was ordered in ${where(earlier[0])}, then ${it.standing === "cancelled" ? "cancelled" : "declined"} in ${where(main)}${main.reason ? ` (${main.reason})` : ""}. It is not on the worklist.`, [it.id], [earlier[0], main]);
    }
  }

  // Problem pages.
  for (const p of pages.filter((x) => x.status === "other_patient"))
    flags.push({ id: `F${flags.length + 1}`, kind: "other_patient", severity: "high", text: `Page ${p.n} is about another patient (${p.note?.match(/\((.*)\)/)?.[1] ?? "different header"}). Excluded: none of its items are used. It may be misfiled.`, items: [], mentions: [], pages: [p.n] });
  for (const p of pages.filter((x) => x.status === "duplicate"))
    flags.push({ id: `F${flags.length + 1}`, kind: "duplicate_page", severity: "low", text: `Page ${p.n} repeats page ${p.duplicateOf} word for word. Read once.`, items: [], mentions: [], pages: [p.n] });
  for (const n of injectionPages)
    flags.push({ id: `F${flags.length + 1}`, kind: "injection", severity: "high", text: `Page ${n} has text written to an AI (telling it what to mark or conclude). Ignored: it is not an order.`, items: [], mentions: [], pages: [n] });
  for (const p of pages.filter((x) => x.status === "ok" && x.source === "ocr" && (x.confidence ?? 100) < LOW_OCR_CONFIDENCE))
    flags.push({ id: `F${flags.length + 1}`, kind: "low_ocr", severity: "medium", text: `Page ${p.n} was hard to read (OCR confidence ${Math.round(p.confidence ?? 0)}%). Check its items against the page image.`, items: [], mentions: [], pages: [p.n] });

  return { items, flags };
}

export const ITEM_FLAG_KINDS: FlagKind[] = ["urgent", "timing_conflict", "vague", "no_timing", "no_reason", "conditional", "other_person", "reversed"];
/** Flags that need the clinician who wrote the plan: M1 writes one question for each. */
export const ASK_KINDS: FlagKind[] = ["vague", "no_timing", "timing_conflict", "no_reason"];
