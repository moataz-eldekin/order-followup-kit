/**
 * Step 4b: plain code checks every line M1 wrote against the items it is about.
 *
 *   cited     each step is for one open item, and each question for one flag that was asked about
 *   numbers   every number is in the item (its name, details, timing, reason, the words on the page)
 *   dates     every date is the item's due date, the end of its window or the visit date
 *   names     every test, procedure or specialty named is the item's own
 *   advice    no medical advice or reassurance ("normal", "don't worry", "stop taking")
 *   added     nothing the record cannot hold (insurance, cost, results, guidelines)
 *   plain     at most 40 words, and a short name (A1c, CBC, PT) comes with its plain words
 *   question  each question is one question under 220 characters, ending with "?"
 */
import { abbreviations, catalog, catalogNames } from "./catalog";
import { longDay } from "./format";
import type { CheckId, CheckResult, Flag, Issue, Item, ItemMention, NextStep, Question } from "./types";

export const CHECK_LABELS: Record<CheckId, string> = {
  cited: "One line per item and flag",
  numbers: "Every number is in the record",
  dates: "Every date is the due date",
  names: "Only the item's own test or specialty",
  advice: "No medical advice or reassurance",
  added: "Nothing added from outside the record",
  plain: "Plain words",
  question: "One clear question",
};

// ---------- Numbers and dates ----------

export function numbersIn(text: string): string[] {
  // A digit stuck to letters is part of a name (CHEK2, HER2, C5-C6, D3, GLP-1), not a number.
  return (text.match(/(?<![A-Za-z\d])(?<![A-Za-z]-)\d+(?:[.,]\d+)*(?:\/\d+)?(?![A-Za-z]*\d)/g) ?? []).map((n) => (/^\d{1,3}(,\d{3})+$/.test(n) ? n.replace(/,/g, "") : n.replace(",", ".")));
}

const WORD_NUMBERS: Record<string, string> = {
  once: "1", one: "1", daily: "1", qd: "1", nightly: "1", qhs: "1",
  twice: "2", two: "2", bid: "2", three: "3", tid: "3", four: "4", qid: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", twelve: "12",
};
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function allowedNumbers(text: string): Set<string> {
  const set = new Set<string>(numbersIn(text));
  for (const n of [...set]) {
    set.add(String(Number(n.split("/")[0])));
    for (const part of n.split("/")) set.add(String(Number(part)));
  }
  for (const m of text.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) [m[1], String(+m[2]), String(+m[3])].forEach((x) => set.add(x));
  for (const m of text.matchAll(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/g)) {
    set.add(String(+m[1]));
    set.add(String(+m[2]));
    if (m[3]) set.add(m[3].length === 2 ? `20${m[3]}` : m[3]);
  }
  const lower = text.toLowerCase();
  for (const [w, n] of Object.entries(WORD_NUMBERS)) if (new RegExp(`\\b${w}\\b`).test(lower)) set.add(n);
  return set;
}

const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
/** Dates written in a sentence, so their numbers are checked as dates, not as values. */
/** A day written without its year ("August 3"), so its number is not read as a value. */
export const DAY_WORDS = new RegExp(`\\b${MONTH_RE}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, "gi");
export const DATE_WORDS = new RegExp(`\\b${MONTH_RE}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b|\\b${MONTH_RE}\\s+\\d{4}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b|\\b(?:19|20)\\d{2}\\b`, "gi");

/** Dates in a text as YYYY-MM-DD, YYYY-MM (month and year) or YYYY (year only). */
export function datesIn(text: string): string[] {
  const out: string[] = [];
  const mi = (m: string) => MONTHS.findIndex((x) => x.startsWith(m.toLowerCase().replace(".", "").slice(0, 3))) + 1;
  const pad = (n: number) => String(n).padStart(2, "0");
  let rest = text.replace(new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"), (_x, m, d, y) => (out.push(`${y}-${pad(mi(m))}-${pad(+d)}`), " "));
  rest = rest.replace(new RegExp(`\\b${MONTH_RE}\\s+(\\d{4})\\b`, "gi"), (_x, m, y) => (out.push(`${y}-${pad(mi(m))}`), " "));
  rest = rest.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (x) => (out.push(x), " "));
  rest = rest.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/g, (_x, m, d, y) => (out.push(`${y.length === 2 ? `20${y}` : y}-${pad(+m)}-${pad(+d)}`), " "));
  rest = rest.replace(/\b(\d{1,2})\/((?:19|20)\d{2})\b/g, (_x, m, y) => (out.push(`${y}-${pad(+m)}`), " "));
  for (const m of rest.matchAll(/\b((?:19|20)\d{2})\b/g)) out.push(m[1]);
  return out;
}

// ---------- Checks ----------

const ADVICE = /\b(don'?t worry|nothing to worry|no need to worry|normal|abnormal|safe(?:ly|r)?|unsafe|dangerous|serious|should be fine|reassur\w*|cancer|stop taking|start taking|increase your|decrease your|double your|skip your)\b/i;
const ADDED = /\b(insurance|insurer|covered|coverage|co-?pay|cost|price|free of charge|results? (?:will|should|may)|guideline\w*|stud(?:y|ies)|according to|typically|usually|most people)\b/i;

/** The words of an item the checks accept numbers, dates and names from. */
export function itemText(it: Item, ms: ItemMention[], visitDate: string): string {
  const due = [it.due.date, it.due.until].filter((d): d is string => Boolean(d));
  return [
    it.name,
    it.condition,
    ...ms.flatMap((m) => [m.written, m.details, m.timing, m.reason, m.condition, m.to, m.specialty, m.quote]),
    ...due,
    ...due.map(longDay),
    visitDate,
    longDay(visitDate),
  ]
    .filter(Boolean)
    .join(" ");
}

function checkText(text: string, pool: string, allowedDates: string[], ownKeys: Set<string>, where: { item?: string; flag?: string }, kind: "step" | "question"): Issue[] {
  const issues: Issue[] = [];
  const allowed = allowedNumbers(pool);
  for (const d of datesIn(text)) {
    const ok = d.length === 10 ? allowedDates.includes(d) : allowedDates.some((x) => x.startsWith(d));
    if (!ok) issues.push({ check: "dates", ...where, text: `"${text}" gives the date ${d}, which is not the item's due date.` });
  }
  const bare = text.replace(DATE_WORDS, " ").replace(DAY_WORDS, " ");
  for (const n of numbersIn(bare)) {
    const base = String(Number(n.split("/")[0]));
    if (!allowed.has(n) && !allowed.has(base)) issues.push({ check: "numbers", ...where, text: `"${text}" has the number ${n}, which the item does not give.` });
  }
  const lowerPool = pool.toLowerCase();
  for (const [re, key] of catalogNames()) {
    const hit = text.match(re)?.[0];
    if (hit && !ownKeys.has(key) && !lowerPool.includes(hit.toLowerCase())) issues.push({ check: "names", ...where, text: `"${text}" names ${hit}, which this item is not about.` });
  }
  const adv = text.match(ADVICE)?.[0];
  if (kind === "step" && adv && !lowerPool.includes(adv.toLowerCase())) issues.push({ check: "advice", ...where, text: `"${text}" gives advice or reassurance ("${adv}"). Say what is planned and when, nothing more.` });
  const add = text.match(ADDED)?.[0];
  if (add && !lowerPool.includes(add.toLowerCase())) issues.push({ check: "added", ...where, text: `"${text}" adds something no item gives ("${add}").` });
  if (kind === "step") {
    if (text.split(/\s+/).length > 40) issues.push({ check: "plain", ...where, text: `"${text}" is longer than 40 words.` });
    const abbr = abbreviations();
    const okAbbr = new Set(catalog().allowedAbbreviations.map((a) => a.toLowerCase()));
    for (const tok of text.match(/\b[A-Za-z0-9-]{2,9}\b/g) ?? []) {
      // Short names look like CBC, PT, A1c, NT-proBNP: two capitals, or a capital and a digit.
      if (!/[A-Z].*[A-Z]|[A-Z]\d/.test(tok) || okAbbr.has(tok.toLowerCase())) continue;
      const plain = abbr.get(tok.toLowerCase());
      if (plain && !text.toLowerCase().includes(plain.toLowerCase())) issues.push({ check: "plain", ...where, text: `"${text}" uses ${tok} without its plain words ("${plain}").` });
    }
  }
  if (kind === "question" && (!/\?\s*$/.test(text) || text.length > 220 || (text.match(/\?/g) ?? []).length > 2)) issues.push({ check: "question", ...where, text: `The question "${text}" must be one question under 220 characters, ending with "?".` });
  return issues;
}

export type StepsInput = { steps: NextStep[]; questions: Question[]; items: Item[]; flags: Flag[]; mentions: ItemMention[]; visitDate: string };

export function runChecks({ steps, questions, items, flags, mentions, visitDate }: StepsInput): { checks: CheckResult[]; issues: Issue[] } {
  const byId = new Map(mentions.map((m) => [m.id, m]));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const issues: Issue[] = [];
  const seen = new Set<string>();
  for (const s of steps) {
    if (s.fallback) continue;
    const it = itemById.get(s.item);
    if (!it || seen.has(s.item)) {
      issues.push({ check: "cited", item: s.item, text: `"${s.text}" is not for one of the open items.`, noRewrite: true });
      continue;
    }
    seen.add(s.item);
    const ms = it.mentions.map((id) => byId.get(id)!).filter(Boolean);
    // When the pages disagree on when, the patient's line may give no date at all.
    const unsettled = flags.some((f) => f.kind === "timing_conflict" && f.items.includes(it.id));
    const dates = unsettled ? [] : [it.due.date, it.due.until, visitDate].filter((d): d is string => Boolean(d));
    issues.push(...checkText(s.text, unsettled ? itemText(it, [], visitDate).replace(/\d/g, "") : itemText(it, ms, visitDate), dates, new Set([it.key]), { item: it.id }, "step"));
  }
  for (const q of questions) {
    const f = flags.find((x) => x.id === q.flag);
    if (!f) {
      issues.push({ check: "cited", flag: q.flag, text: `"${q.text}" is not for one of the flags asked about.`, noRewrite: true });
      continue;
    }
    const its = items.filter((i) => f.items.includes(i.id));
    const ms = [...new Set([...f.mentions, ...its.flatMap((i) => i.mentions)])].map((id) => byId.get(id)!).filter(Boolean);
    const pool = `${its.map((i) => itemText(i, ms, visitDate)).join(" ")} ${f.text} ${ms.map((m) => m.quote ?? "").join(" ")}`;
    const dates = [...its.flatMap((i) => [i.due.date, i.due.until]), visitDate, ...datesIn(f.text)].filter((d): d is string => Boolean(d));
    issues.push(...checkText(q.text, pool, dates, new Set(its.map((i) => i.key)), { flag: f.id }, "question"));
  }
  const checks: CheckResult[] = (Object.keys(CHECK_LABELS) as CheckId[]).map((id) => {
    const mine = issues.filter((i) => i.check === id);
    return { id, label: CHECK_LABELS[id], pass: !mine.length, detail: mine.length ? `${mine.length} problem${mine.length === 1 ? "" : "s"}` : "Passed" };
  });
  return { checks, issues };
}
