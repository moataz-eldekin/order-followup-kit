/**
 * Plain code: a due date from the timing words of a plan item and the visit date.
 *
 *   "today", "stat", "before you leave"        the visit date
 *   "in 2 weeks", "2 wk", "3-month follow-up"  visit date + that much
 *   "within 1 week", "by 1 week"               visit date + that much (a deadline)
 *   "in 6 to 8 weeks", "6-8 wks"               visit date + 6 weeks, until visit date + 8 weeks
 *   "next week", "this week", "tomorrow"       visit date + 7 / until + 6 / + 1
 *   "annually", "yearly", "every 3 months"      visit date + the interval (the first one)
 *   "on 12/15/2026", "by Dec 15"               that date (a date without a year is the next one on or after the visit)
 *   "before the next visit"                    the follow-up visit's due date, if the plan gives one
 *
 * Anything else ("at 32 weeks of pregnancy", "at 15 months old", "after the MRI") gives no date: staff set it.
 */
import { addDays } from "./dates";
import type { Due } from "./types";

const WORD_NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, couple: 2, "a couple": 2, "a couple of": 2 };
const UNIT: Record<string, "d" | "w" | "m" | "y"> = { d: "d", day: "d", days: "d", w: "w", wk: "w", wks: "w", week: "w", weeks: "w", m: "m", mo: "m", mos: "m", mon: "m", month: "m", months: "m", y: "y", yr: "y", yrs: "y", year: "y", years: "y" };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function shift(day: string, n: number, unit: "d" | "w" | "m" | "y"): string {
  if (unit === "d") return addDays(day, n);
  if (unit === "w") return addDays(day, n * 7);
  if (unit === "m") return addMonths(day, n);
  return addMonths(day, n * 12);
}

const UNIT_WORD: Record<"d" | "w" | "m" | "y", [string, string]> = { d: ["day", "days"], w: ["week", "weeks"], m: ["month", "months"], y: ["year", "years"] };
const amount = (n: number, u: "d" | "w" | "m" | "y") => `${n} ${UNIT_WORD[u][n === 1 ? 0 : 1]}`;

const num = (s: string): number | null => {
  const t = s.toLowerCase().trim();
  if (/^\d+(?:\.5)?$/.test(t)) return Number(t);
  return WORD_NUM[t] ?? null;
};

/** A written date to YYYY-MM-DD. A date with no year is the first one on or after the visit. */
function explicitDate(text: string, visit: string): string | null {
  const vy = Number(visit.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, "0");
  const pick = (m: number, d: number, y?: number) => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    if (y) return `${y < 100 ? 2000 + y : y}-${pad(m)}-${pad(d)}`;
    const same = `${vy}-${pad(m)}-${pad(d)}`;
    return same >= visit ? same : `${vy + 1}-${pad(m)}-${pad(d)}`;
  };
  let m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (m) return pick(+m[1], +m[2], m[3] ? +m[3] : undefined);
  m = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/i);
  if (m) return pick(MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2], m[3] ? +m[3] : undefined);
  return null;
}

/**
 * The due date for one item. `followUp` is the follow-up visit's due date, for "before the next visit".
 */
export function dueFrom(timing: string | null, visit: string, followUp?: string | null): Due {
  if (!timing) return { date: null, until: null, basis: "No time frame written" };
  const t = ` ${timing.toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ")} `;

  // Pregnancy weeks ("at 32 weeks", "at 36 wks gestation") are not a time from the visit.
  if (/\b(?:at|by|around)\s+\d{1,2}(?:\s*-\s*\d{1,2})?\s*(?:weeks?|wks?)\b(?!\s+(?:from|after))/.test(t) && !/\bin\s+\d/.test(t)) {
    return { date: null, until: null, basis: `"${timing}" is a week of pregnancy, not a time from the visit: staff set the date` };
  }
  if (/\bat\s+(?:age\s+)?\d{1,2}\s*(?:months?|mos?|years?|yrs?)(?:\s+(?:old|of age))?\b/.test(t) && !/\bin\s+\d/.test(t)) {
    return { date: null, until: null, basis: `"${timing}" is the child's age, not a time from the visit: staff set the date` };
  }
  if (/\b(?:next|following|upcoming)\s+(?:visit|appointment|appt|follow[- ]?up|f\/u)\b|\bbefore\s+(?:the\s+)?(?:next\s+)?(?:visit|appointment|follow[- ]?up|f\/u)\b|\bprior to\s+(?:the\s+)?(?:next\s+)?(?:visit|appointment|follow[- ]?up)\b/.test(t)) {
    if (followUp) return { date: addDays(followUp, -7), until: followUp, basis: `Before the follow-up visit due ${followUp}: a week before it` };
    return { date: null, until: null, basis: `"${timing}": the plan gives no follow-up date to count from` };
  }
  const date = explicitDate(t, visit);
  if (date) return { date, until: null, basis: `The date written: ${date}` };

  if (/\b(?:today|now|stat|same[- ]day|this visit|before (?:you |she |he |they )?leaves?|in clinic|in the office)\b/.test(t)) return { date: visit, until: null, basis: "Today: the visit date" };
  if (/\btomorrow\b/.test(t)) return { date: addDays(visit, 1), until: null, basis: "Visit date + 1 day" };
  if (/\bthis week\b/.test(t)) return { date: visit, until: addDays(visit, 6), basis: "This week: the visit date, until 6 days after it" };
  if (/\bnext week\b/.test(t)) return { date: addDays(visit, 7), until: null, basis: "Visit date + 1 week" };
  if (/\b(?:annual(?:ly)?|yearly|once a year|every year|q\s?1\s?y(?:ea)?r)\b/.test(t)) return { date: shift(visit, 1, "y"), until: null, basis: "Every year: visit date + 1 year" };

  const N = "(\\d+(?:\\.5)?|a couple of|a couple|an|a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
  const U = "(days?|d|weeks?|wks?|w|months?|mos?|mon|m|years?|yrs?|y)";
  // A range: "6-8 weeks", "6 to 8 wks", "2 or 3 months".
  // "within 1 week" or "start in 1 week" is the due date; "for 6 weeks" is how long it lasts, not when.
  const w = t.match(new RegExp(`\\b(?:within|no later than|start(?:ing|s)?\\s+(?:with)?in)\\s+${N}[\\s-]*${U}\\b`));
  if (w) {
    const n = num(w[1]);
    const u = UNIT[w[2]];
    if (n != null && u) return { date: shift(visit, Math.round(n), u), until: null, basis: `Within ${amount(n, u)}` };
  }
  const rest = t.replace(new RegExp(`\\bfor\\s+(?:the\\s+next\\s+)?${N}[\\s-]*${U}\\b`, "g"), " ");
  let m = rest.match(new RegExp(`\\b${N}\\s*(?:-|to|or)\\s*${N}[\\s-]*${U}\\b`));
  if (m) {
    const a = num(m[1]);
    const b = num(m[2]);
    const u = UNIT[m[3]];
    if (a != null && b != null && u && b >= a) return { date: shift(visit, Math.floor(a), u), until: shift(visit, Math.ceil(b), u), basis: `Visit date + ${amount(a, u)}, until + ${amount(b, u)}` };
  }
  // "every 3 months", "q3 months", "q 6 mo"
  m = rest.match(new RegExp(`\\b(?:every|q)\\s*${N}?\\s*${U}\\b`));
  if (m) {
    const n = m[1] ? num(m[1]) : 1;
    const u = UNIT[m[2]];
    if (n != null && u) return { date: shift(visit, Math.round(n), u), until: null, basis: `Every ${amount(n, u)}: the first one is visit date + ${amount(n, u)}` };
  }
  // "in 2 weeks", "2 wk", "3-month follow up", "within 1 week", "6 weeks after".
  m = rest.match(new RegExp(`\\b${N}[\\s-]*${U}\\b`));
  if (m) {
    const n = num(m[1]);
    const u = UNIT[m[2]];
    // A bare "m"/"d" after a number is a dose or a length ("5 m"), not a time; need a clearer unit there.
    if (n != null && u && !(m[2].length === 1 && !/\b(?:f\/u|follow|return|rtc|in|within|recheck)\b/.test(t))) {
      const half = n % 1 !== 0;
      const date = half ? addDays(visit, Math.round(n * (u === "w" ? 7 : u === "m" ? 30 : u === "y" ? 365 : 1))) : shift(visit, n, u);
      const within = /\b(?:within|no later than|by)\b/.test(t);
      return { date, until: null, basis: `${within ? "Within" : "Visit date +"} ${amount(n, u)}` };
    }
  }
  return { date: null, until: null, basis: `No date could be worked out from "${timing}": staff set it` };
}
