/**
 * The whole pipeline for one visit's documents:
 *   1. pages were read at upload (PDF text layer, or OCR for scans); blank and repeated pages are marked
 *   2. Sully Text to JSON reads the pages in chunks: page headers and every plan item (labs, imaging, tests,
 *      procedures, referrals, follow-ups, prescriptions, equipment, tasks) with its status, timing and the
 *      exact words. Each chunk is cached.
 *   3. plain code builds one item per thing to do, its due date and where it stands, and every flag (lib/plan.ts)
 *   4. Sully M1 writes the patient's next steps and one question per flag for the clinician; plain-code
 *      checks; one rewrite if a check fails; a line that still fails is replaced by plain code's line
 *   5. staff accept each item (or mark it not an order, or ask the clinician), sign the worklist and track
 *      each item until it is done
 *
 * Never runs twice at once, and never retries a billable request.
 */
import { runChecks } from "./checks";
import { rewritableIssues } from "./issues";
import { isDemoMode, PARALLEL_CHUNKS } from "./config";
import { toAppError } from "./errors";
import { callSteps, fallbackQuestion, fallbackStep, MAX_ITEMS, rewriteMessage, stepsMessage, stepsRequest, systemPrompt, validateSteps } from "./explain";
import { chartKey, chunkPages, extractChunk, hashText, PLAN_SCHEMA, type Chunk } from "./extract";
import { ASK_KINDS, buildItems, buildMentions } from "./plan";
import { demoResults } from "./samples";
import { demoCall, SullyError, TEXT_TO_JSON_PATH, type ChatMessage } from "./sully";
import { getChart, updateChart } from "./store";
import type { ApiCall, Chart, Decision, Flag, Issue, Item, NextStep, Plan, Question, Tracking } from "./types";

const STALE_MS = 10 * 60_000;

export type RunHooks = {
  /** Called before each billable call. Return false to stop (for example a daily cap). */
  allowCall?: () => Promise<boolean>;
};

function allower(demo: boolean, hooks: RunHooks) {
  const state = { limited: false };
  const allow = async () => {
    if (demo) return false;
    if (!hooks.allowCall) return true;
    const ok = await hooks.allowCall();
    if (!ok) state.limited = true;
    return ok;
  };
  return { allow, state };
}

/** Marks the run as started. Returns false if one is already in progress. */
export async function claimRead(id: string): Promise<boolean> {
  let claimed = false;
  await updateChart(id, (c) => {
    const running = c.read.status === "running" && c.read.startedAt && Date.now() - new Date(c.read.startedAt).getTime() < STALE_MS;
    if (running) return;
    c.read = { ...c.read, status: "running", startedAt: new Date().toISOString(), finishedAt: undefined, error: undefined, progress: "Reading the pages" };
    claimed = true;
  });
  return claimed;
}

/** The key M1's recorded lines are saved under: the open items and the flags asked about. */
export function stepsKey(items: Item[], flags: Flag[]): string {
  return hashText([...items.map((i) => `${i.id}:${i.kind}:${i.key}:${i.due.date ?? ""}`), ...flags.map((f) => `${f.id}:${f.kind}:${f.items.join("+")}`)].join("|"));
}

export async function runRead(id: string, hooks: RunHooks = {}): Promise<Chart | undefined> {
  const start = await getChart(id);
  if (!start) return undefined;
  const demo = isDemoMode();
  const recorded = await demoResults(start.sample);
  const calls: ApiCall[] = [];
  const { allow, state } = allower(demo, hooks);

  try {
    // Read the pages, chunk by chunk. Cached chunks cost nothing.
    const chunks = chunkPages(start.pages);
    const cache: Record<string, unknown> = { ...(start.plan?.chunks ?? {}) };
    const todo = chunks.filter((c) => cache[c.key] === undefined);
    let doneCount = chunks.length - todo.length;
    const progress = async () => updateChart(id, (c) => void (c.read.progress = `Reading the pages: ${doneCount} of ${chunks.length} part${chunks.length === 1 ? "" : "s"} done`));
    if (todo.length) await progress();

    const readOne = async (chunk: Chunk) => {
      const body = { text: chunk.text, schema: PLAN_SCHEMA };
      const rec = recorded?.chunks[chunk.key] ?? recorded?.chunks[chunk.pages.join(",")];
      if (await allow()) {
        try {
          const r = await extractChunk(chunk);
          cache[chunk.key] = r.raw;
          calls.push(r.call);
        } catch (err) {
          if (err instanceof SullyError) calls.push(err.call);
          throw err;
        }
      } else if (rec !== undefined) {
        cache[chunk.key] = rec;
        calls.push(recordedCall(chunk.label, body, rec, TEXT_TO_JSON_PATH, demo));
      } else if (state.limited) {
        throw limitError();
      } else {
        cache[chunk.key] = { pages: [], items: [] };
        const call = demoCall(chunk.label, body, { data: {} }, TEXT_TO_JSON_PATH);
        call.note = "Demo mode: no recorded run for these pages, so no items were read. Add your Sully keys to read them.";
        calls.push(call);
      }
      doneCount++;
      await progress();
    };
    let failure: unknown;
    for (let i = 0; i < todo.length; i += PARALLEL_CHUNKS) {
      const results = await Promise.allSettled(todo.slice(i, i + PARALLEL_CHUNKS).map(readOne));
      failure = results.find((r) => r.status === "rejected")?.reason;
      if (failure) break;
    }
    if (todo.length) {
      await updateChart(id, (c) => {
        c.plan = { ...(c.plan ?? emptyPlan()), chunks: { ...cache } };
        c.calls.push(...calls.splice(0));
      });
    }
    if (failure) throw failure;

    // Plain code: pages, documents, item mentions, items, due dates, flags.
    await updateChart(id, (c) => void (c.read.progress = "Building the worklist"));
    const fresh = (await getChart(id))!;
    const built = buildMentions(fresh, chunks.map((c) => ({ pages: c.pages, raw: cache[c.key] })));
    const { items, flags } = buildItems(built, fresh.visitDate);

    // Keep staff decisions and tracking on items that are still there (same kind and key).
    const kept = new Map((fresh.plan?.items ?? []).map((r) => [`${r.kind}|${r.key}`, r]));
    for (const it of items) {
      const old = kept.get(`${it.kind}|${it.key}`);
      if (old?.decision) it.decision = old.decision;
      if (old?.tracking) it.tracking = old.tracking;
    }

    // M1: the patient's next steps and the clinician's questions.
    const open = items.filter((i) => i.standing === "open").slice(0, MAX_ITEMS);
    const ask = flags.filter((f) => ASK_KINDS.includes(f.kind)).slice(0, MAX_ITEMS);
    let steps: NextStep[] = [];
    let questions: Question[] = [];
    let dropped: Plan["dropped"] = [];
    let checks: Plan["checks"] = [];
    let issues: Issue[] = [];
    let attempts = 0;
    let source: unknown;
    if (open.length || ask.length) {
      await updateChart(id, (c) => void (c.read.progress = `Writing the next steps for ${open.length} item${open.length === 1 ? "" : "s"}`));
      const messages: ChatMessage[] = [
        { role: "system", content: systemPrompt() },
        { role: "user", content: stepsMessage(fresh, open, ask, built.mentions, built.sources) },
      ];
      const key = stepsKey(open, ask);
      const replay = recorded?.notes?.[key];
      const evaluate = (raw: unknown) => {
        const v = validateSteps(raw, open, ask);
        return { ...v, ...runChecks({ ...v, items: open, flags: ask, mentions: built.mentions, visitDate: fresh.visitDate }) };
      };
      let raw: unknown;
      if (await allow()) {
        const first = await callSteps(messages, "Write next steps");
        calls.push(first.call);
        raw = first.raw;
        attempts = 1;
        const r = evaluate(raw);
        const fixable = rewritableIssues(r.issues);
        if (fixable.length && (await allow())) {
          const again = await callSteps([...messages, { role: "assistant", content: JSON.stringify(raw) }, { role: "user", content: rewriteMessage(fixable) }], "Rewrite next steps");
          calls.push(again.call);
          raw = again.raw;
          attempts = 2;
        }
      } else if (replay !== undefined) {
        raw = replay;
        calls.push(recordedCall("Write next steps", stepsRequest(messages), { choices: [{ message: { content: JSON.stringify(replay) } }] }, undefined, demo));
      } else if (state.limited) {
        throw limitError();
      }
      const r = raw !== undefined ? evaluate(raw) : { steps: [], questions: [], issues: [] as Issue[], checks: [] };
      // The last pass: a line that still fails a check is replaced by plain code's own line.
      const badItems = new Set(r.issues.filter((i) => i.item).map((i) => i.item));
      const badFlags = new Set(r.issues.filter((i) => i.flag).map((i) => i.flag));
      dropped = [
        ...r.steps.filter((x) => badItems.has(x.item)).map((x) => ({ text: x.text, why: r.issues.filter((i) => i.item === x.item).map((i) => i.text).join(" ") })),
        ...r.questions.filter((x) => badFlags.has(x.flag)).map((x) => ({ text: x.text, why: r.issues.filter((i) => i.flag === x.flag).map((i) => i.text).join(" ") })),
      ];
      const unsettled = new Set(flags.filter((f) => f.kind === "timing_conflict").flatMap((f) => f.items));
      steps = open.map((it) => r.steps.find((x) => x.item === it.id && !badItems.has(it.id)) ?? fallbackStep(it, fresh.visitDate, unsettled.has(it.id)));
      questions = ask.map((f) => r.questions.find((x) => x.flag === f.id && !badFlags.has(f.id)) ?? fallbackQuestion(f, items, built.mentions));
      checks = runChecks({ steps, questions, items: open, flags: ask, mentions: built.mentions, visitDate: fresh.visitDate }).checks;
      issues = r.issues;
      source = raw;
    }

    const plan: Plan = {
      sources: built.sources,
      mentions: built.mentions,
      items,
      flags,
      steps,
      questions,
      dropped,
      checks,
      issues,
      attempts,
      source,
      chunks: pruneCache(cache, chunks),
      key: chartKey(chunks),
      at: new Date().toISOString(),
    };
    return await updateChart(id, (c) => {
      c.pages = built.pages;
      c.plan = plan;
      if (c.signed && fresh.plan?.key !== plan.key) c.signed = undefined;
      c.read = {
        status: "done",
        startedAt: c.read.startedAt,
        finishedAt: new Date().toISOString(),
        result: { documents: built.sources.length, open: items.filter((i) => i.standing === "open").length, notOpen: items.filter((i) => i.standing !== "open").length, flags: flags.length, usable: built.pages.filter((p) => p.status === "ok").length, excluded: built.pages.filter((p) => p.status !== "ok").length },
      };
      c.calls.push(...calls.splice(0));
    });
  } catch (err) {
    return await updateChart(id, (c) => {
      c.read = { ...c.read, status: "error", finishedAt: new Date().toISOString(), progress: undefined, error: toAppError(err) };
      c.calls.push(...calls.splice(0));
      if (err instanceof SullyError && !c.calls.some((x) => x.id === err.call.id)) c.calls.push(err.call);
    });
  }
}

/** Saves staff's decision on one item. Signing again is needed after any change. */
export async function setDecision(id: string, itemId: string, decision: Omit<Decision, "at"> | null): Promise<Chart | undefined> {
  return updateChart(id, (c) => {
    const it = c.plan?.items.find((r) => r.id === itemId);
    if (!it) return;
    if (decision) it.decision = { ...decision, at: new Date().toISOString() };
    else delete it.decision;
    if (decision?.action !== "accept") delete it.tracking;
    else it.tracking ??= { state: "to_do", at: new Date().toISOString(), by: decision.by };
    c.signed = undefined;
  });
}

/** Moves an accepted item along: to do, ordered, scheduled, done. Does not need a new signature. */
export async function setTracking(id: string, itemId: string, state: Tracking, by: string, note?: string): Promise<Chart | undefined> {
  return updateChart(id, (c) => {
    const it = c.plan?.items.find((r) => r.id === itemId);
    if (!it || it.decision?.action !== "accept") return;
    it.tracking = { state, at: new Date().toISOString(), by, note: note?.slice(0, 300) || undefined };
  });
}

export async function signList(id: string, by: string): Promise<Chart | undefined> {
  return updateChart(id, (c) => {
    if (!c.plan) return;
    c.signed = { by, at: new Date().toISOString() };
  });
}

function emptyPlan(): Plan {
  return { sources: [], mentions: [], items: [], flags: [], steps: [], questions: [], dropped: [], checks: [], issues: [], attempts: 0, chunks: {}, key: "", at: "" };
}

function recordedCall(label: string, body: unknown, response: unknown, path: string | undefined, demo: boolean): ApiCall {
  const call = demoCall(`${label}${demo ? "" : " (recorded)"}`, body, response, path);
  call.note = demo ? "Demo mode: this request was not sent. The response is a recorded live run." : "Today's live limit is used up, so this is a recorded live run. The request was not sent.";
  return call;
}
function limitError() {
  return new Error("Today's live limit for this demo is used up. Try a sample patient, which replays a recorded run, or come back tomorrow.");
}
function pruneCache(cache: Record<string, unknown>, chunks: Chunk[]): Record<string, unknown> {
  return Object.fromEntries(chunks.filter((c) => cache[c.key] !== undefined).map((c) => [c.key, cache[c.key]]));
}
