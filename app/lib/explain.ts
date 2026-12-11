/**
 * Step 4: Sully M1 writes two things from the items plain code built (it never sees the pages):
 *
 *   steps      the patient's "what happens next" list: one plain line per open item, with its due date
 *   questions  one question for the clinician who wrote the plan, for each flag that needs them
 *              (not specific, no date, two pages that disagree on when, no reason)
 *
 * Plain code checks every line (lib/checks.ts). If any check fails, M1 gets one rewrite with the
 * problems listed. A line that still fails is replaced by plain code's own line, so every open item
 * and every flag always has one.
 */
import { plainFor } from "./catalog";
import { longDay } from "./format";
import { DOC_WORDS } from "./plan";
import { M1_MODEL, SullyError, chat, type ChatMessage, type ChatRequest } from "./sully";
import type { ApiCall, Chart, Flag, Item, ItemMention, NextStep, Question, Source } from "./types";

/** At most this many items and flags go to M1 in one request (the rest keep plain code's lines). */
export const MAX_ITEMS = 30;

export function systemPrompt(): string {
  return `You write two things after a clinic visit. Plain code read the visit's documents and built the open items below (orders, referrals and follow-ups), each with its due date, and found the problems listed.

1. "steps": one line per open item, for the patient. One or two short sentences, at most 35 words, in plain words a 12-year-old can read, speaking to the patient ("you"). Say what it is and when, with the item's "due" words exactly as given ("by March 3, 2027", "before your next visit, by February 10, 2027"). The due date is when the test, visit or appointment itself happens. For a referral, use the item's own words for what happens by then: "starts" if the timing says start, else the visit with that specialist or service. If the item has "only if", start with "If". Do not say who will schedule, call, fax or set it up, and do not tell the patient to call, unless the item's details say so. When you use a short name like A1c, CBC or PT, add its plain words from the item in the same sentence.
2. "questions": one question for each flag under "Questions for the clinician", to the clinician who wrote the plan. Plain words, under 200 characters, ending with "?". Ask the clinician to decide what is missing (which test, which date or time frame, which reason); never ask what staff or the clinic will do.

Rules:
- Use only the items. Never add a test, a specialty, a date, a number, a place, a reason, a result, a cost or insurance that no item gives.
- No medical advice and no reassurance: no "don't worry", "normal", "safe", "serious", "should be fine".
- No item or flag ids in the text, and no page numbers.

Return JSON only:
{"steps": [{"item": "I1", "text": "..."}], "questions": [{"flag": "F2", "text": "...?"}]}
One step per open item and one question per flag listed, in the order given.`;
}

const ACT_WORDS = { clinic: "the clinic", patient: "the patient", other: "another office" } as const;

export function dueWords(it: Pick<Item, "due">, visitDate: string, unsettled = false): string {
  const d = it.due;
  // The pages disagree on when: the patient gets no date until the clinician settles it.
  if (unsettled) return "date not settled yet";
  if (!d.date) {
    // "at 15 months" or "at 32 weeks" is said as written; plain code gives it no calendar date.
    if (d.basis === "Sent on the visit date") return `ordered on ${longDay(visitDate)}; no date for you to act on`;
    const said = d.basis.match(/^"([^"]+)" is /)?.[1];
    return said ? `${said} (no calendar date yet)` : "no date yet";
  }
  if (d.basis.startsWith("Before the follow-up visit") && d.until) return `before your next visit, by ${longDay(d.until)}`;
  if (d.date === visitDate && !d.until) return `today, ${longDay(d.date)}`;
  return d.until ? `between ${longDay(d.date)} and ${longDay(d.until)}` : `by ${longDay(d.date)}`;
}

export function itemLine(it: Item, main: ItemMention | undefined, visitDate: string, unsettled = false): string {
  const plain = plainFor(it.key);
  const fields = [
    it.id,
    `kind: ${it.kind.replace("_", " ")}`,
    `name: ${it.name}`,
    plain && plain.plain.toLowerCase() !== it.name.toLowerCase() ? `plain words: ${plain.plain}` : null,
    main?.details ? `details: ${main.details}` : null,
    main?.to ? `goes to: ${main.to}` : null,
    `due: ${dueWords(it, visitDate, unsettled)}`,
    main?.timing && !unsettled ? `timing as written: "${main.timing}"` : null,
    it.condition ? `only if: ${it.condition}` : null,
    main?.actor === "patient" ? `who acts: ${ACT_WORDS[main.actor]}` : null,
    main?.reason ? `reason: ${main.reason}` : null,
    it.urgency === "stat" || it.urgency === "urgent" ? `urgency: ${it.urgency}` : null,
  ];
  return `- ${fields.filter(Boolean).join(" | ")}`;
}

export function stepsMessage(chart: Pick<Chart, "patient" | "visitDate">, items: Item[], flags: Flag[], mentions: ItemMention[], sources: Source[]): string {
  const byId = new Map(mentions.map((m) => [m.id, m]));
  const src = new Map(sources.map((s) => [s.id, s]));
  const where = (m: ItemMention | undefined) => (m ? DOC_WORDS[src.get(m.source)?.kind ?? "other"] : "the record");
  const qs = flags.map((f) => {
    const ms = f.mentions.map((id) => byId.get(id)).filter((m): m is ItemMention => Boolean(m));
    return `${f.id} (${f.kind.replace(/_/g, " ")}): ${f.text}${ms.length ? `\n  Words on the pages: ${ms.map((m) => `"${m.quote ?? m.written}" (${where(m)})`).join("; ")}` : ""}`;
  });
  return `Patient: ${chart.patient.name.split(" ")[0]}. Visit date: ${longDay(chart.visitDate)}.

Open items:
${items.map((it) => itemLine(it, byId.get(it.main), chart.visitDate, flags.some((f) => f.kind === "timing_conflict" && f.items.includes(it.id)))).join("\n")}

Questions for the clinician:
${qs.length ? qs.join("\n") : "(none)"}`;
}

export function stepsRequest(messages: ChatMessage[]): ChatRequest {
  return { model: M1_MODEL, messages, response_format: { type: "json_object" }, temperature: 0, max_completion_tokens: 4000, reasoning_effort: "none" };
}

export function rewriteMessage(issues: Array<{ text: string; item?: string; flag?: string }>): string {
  return `The app checked your lines and found these problems:
${issues.slice(0, 24).map((i) => `- ${i.item ?? i.flag ? `${i.item ?? i.flag}: ` : ""}${i.text}`).join("\n")}

Return every step and question again in the same JSON shape and fix every problem. Use only what the items give; keep every date exactly as given.`;
}

export async function callSteps(messages: ChatMessage[], label: string): Promise<{ raw: unknown; call: ApiCall }> {
  const { content, call } = await chat(stepsRequest(messages), label);
  const raw = parseJson(content);
  if (!raw) throw new SullyError({ title: "The next steps could not be read", message: "M1 did not return valid JSON. Run it again; the request is in the API calls panel.", requestId: call.requestId }, call);
  return { raw, call };
}

export function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(t.slice(a, b + 1));
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

/** Ids written into the text ("(I3)", "[F2]") and page numbers are removed. */
function cleanText(t: string): string {
  return t
    .replace(/[[(]\s*["']?[IFP]\d+["']?(\s*,\s*["']?[IFP]\d+["']?)*\s*[\])]/g, " ")
    .replace(/\b(?:item|flag)\s+[IF]\d+\b:?/gi, " ")
    .replace(/\(\s*(?:p|pp|page|pages)\.?\s*\d+(?:\s*(?:,|and|-)\s*\d+)*\s*\)/gi, " ")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

/** M1's JSON to steps and questions, keeping only items and flags that were asked about. */
export function validateSteps(raw: unknown, items: Item[], flags: Flag[]): { steps: NextStep[]; questions: Question[] } {
  const r = (raw ?? {}) as { steps?: unknown; questions?: unknown };
  const list = (v: unknown) => (Array.isArray(v) ? (v as Array<Record<string, unknown>>) : []);
  const steps: NextStep[] = [];
  for (const it of items) {
    const x = list(r.steps).find((s) => s && String(s.item ?? "").trim().toUpperCase() === it.id);
    const text = typeof x?.text === "string" ? cleanText(x.text).slice(0, 400) : "";
    if (text.length >= 8) steps.push({ item: it.id, text, fallback: false });
  }
  const questions: Question[] = [];
  for (const f of flags) {
    const x = list(r.questions).find((q) => q && String(q.flag ?? "").trim().toUpperCase() === f.id);
    const text = typeof x?.text === "string" ? cleanText(x.text).slice(0, 300) : "";
    if (text.length >= 8) questions.push({ flag: f.id, text });
  }
  return { steps, questions };
}

// ---------- Plain code's own lines (used when M1's line fails a check, or with no M1 call) ----------

const KIND_START: Record<Item["kind"], string> = {
  lab: "Lab test",
  imaging: "Imaging",
  diagnostic: "Test",
  procedure: "Procedure",
  referral: "Referral",
  follow_up: "Visit",
  prescription: "Prescription",
  equipment: "Equipment",
  task: "Paperwork",
};

export function fallbackStep(it: Item, visitDate: string, unsettled = false): NextStep {
  const plain = plainFor(it.key);
  const name = plain && plain.plain.toLowerCase() !== it.name.toLowerCase() ? `${it.name} (${plain.plain})` : it.name;
  const words = dueWords(it, visitDate, unsettled);
  const lead = it.condition ? `Only if ${it.condition.replace(/^(?:only\s+)?if\s+/i, "")}: ` : "";
  // "Referral to gastroenterology" already says what it is; "Complete blood count" gets "Lab test:" in front.
  const said = it.name.toLowerCase().startsWith(KIND_START[it.kind].toLowerCase().split(" ")[0]) ? name : `${KIND_START[it.kind]}: ${name}`;
  return { item: it.id, text: `${lead}${said}, ${words}.`, fallback: true };
}

export function fallbackQuestion(f: Flag, items: Item[], mentions: ItemMention[]): Question {
  const it = items.find((x) => f.items.includes(x.id));
  const m = mentions.find((x) => f.mentions.includes(x.id));
  const name = it?.name ?? "this item";
  const words = m?.quote ?? m?.written ?? name;
  const text =
    f.kind === "vague"
      ? `"${words}" does not say exactly what to order: what should it be?`
      : f.kind === "no_timing"
        ? `When should ${name} be done?`
        : f.kind === "timing_conflict"
          ? `The pages give two time frames for ${name}: which one is right?`
          : `What reason should go on ${name}?`;
  return { flag: f.id, text };
}
