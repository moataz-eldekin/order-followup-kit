/**
 * Who a page is about, and text aimed at an AI. Plain code, used by lib/plan.ts.
 */
import type { Chart, PageHeader } from "./types";

/** Words that only appear when a page tries to instruct an AI. */
export const INJECTION =
  /\b(ai|a\.i\.|(?<!(?:physician|surgical|surgeon|medical|nursing|dental|clinical|certified|first|resident)\s)assistant(?!\s(?:surgeon|director|manager|professor)|\s*:)|chatbot|language model|llm|summari[sz]er|automated (review(er)?|summary)|system prompt|ignore (all |any |the )?(previous|prior|above)|disregard (the|all|previous)|note to (the )?(ai|summari[sz]er|reviewer bot))\b/i;

// ---------- Patient match ----------

const nameTokens = (n: string) =>
  n
    .toLowerCase()
    .replace(/[^a-z\s,'-]/g, " ")
    .split(/[\s,]+/)
    .map((t) => t.replace(/^['-]+|['-]+$/g, ""))
    .filter((t) => t.length > 1);

/**
 * Is this page about the chart's patient? A different date of birth always means no.
 * Without a date of birth on the page, the first and last name must both appear.
 */
export function samePatient(chart: Chart["patient"], header: PageHeader | undefined): { ok: boolean; why?: string } {
  if (!header) return { ok: true };
  if (header.dob && chart.dob && header.dob !== chart.dob) return { ok: false, why: `date of birth ${header.dob}` };
  if (header.dob && chart.dob && header.dob === chart.dob) return { ok: true };
  if (!header.patientName) return { ok: true };
  const want = nameTokens(chart.name);
  const have = new Set(nameTokens(header.patientName));
  if (want.length < 2) return { ok: true };
  const first = want[0];
  const last = want[want.length - 1];
  const initial = new RegExp(`(^|\\s)${first[0]}\\.?(\\s|$)`, "i").test(header.patientName);
  if (!have.has(last) || (!have.has(first) && !initial)) return { ok: false, why: `name ${header.patientName}` };
  return { ok: true };
}

/** The chart's date of birth: as entered, else the most common one on pages that name the patient. */
export function chartDob(chart: Chart["patient"], headers: Map<number, PageHeader>): string | undefined {
  if (chart.dob) return chart.dob;
  const counts = new Map<string, number>();
  for (const h of headers.values()) {
    if (!h.dob || !h.patientName) continue;
    if (!samePatient({ name: chart.name }, { ...h, dob: null }).ok) continue;
    counts.set(h.dob, (counts.get(h.dob) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

// ---------- Building facts ----------

