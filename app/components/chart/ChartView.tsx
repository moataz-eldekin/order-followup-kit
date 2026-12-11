"use client";

import { Check, ChevronLeft, ChevronRight, Download, ExternalLink, Image as ImageIcon, LoaderCircle, PenLine, Play, RotateCcw, Trash2, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Badge, DemoBadge } from "@/components/ui/Badge";
import { Button, buttonClass } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Select } from "@/components/ui/Field";
import { api, asAppError, postJson } from "@/lib/client";
import { chartStatus, formatDate, formatDay, STATUS_LABELS, undecided } from "@/lib/format";
import { DECISION_LABELS, DOC_LABELS, FLAG_LABELS, KIND_LABELS, STANDING_LABELS, TRACKING_LABELS } from "@/lib/labels";
import { findQuote } from "@/lib/quote";
import type { AppError, Chart, DecisionAction, Flag, Item, ItemMention, Page, Plan, Source, Tracking } from "@/lib/types";
import { ApiCallsPanel } from "./ApiCallsPanel";

type ChartResponse = { chart: Chart };
type DecideBody = { action: DecisionAction; due: string; owner: string; note: string };
const TEXT_TO_JSON_PRICE = 0.05;
const PAGE_FLAGS = ["other_patient", "duplicate_page", "injection", "low_ocr"];

export function ChartView({ initialChart, readOnly, formerProvider, chunkCount, demo }: { initialChart: Chart; readOnly: boolean; formerProvider: boolean; chunkCount: number; demo: boolean }) {
  const router = useRouter();
  const [chart, setChart] = useState(initialChart);
  const [error, setError] = useState<AppError | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<"todo" | "other" | "patient" | "documents">("todo");

  const running = chart.read.status === "running";
  const p = chart.plan;
  const done = chart.read.status === "done" && Boolean(p);
  const status = chartStatus(chart);
  const mentionById = useMemo(() => new Map((p?.mentions ?? []).map((x) => [x.id, x])), [p]);
  const questionFor = useMemo(() => new Map((p?.questions ?? []).map((q) => [q.flag, q.text])), [p]);
  const itemFlags = (p?.flags ?? []).filter((f) => !PAGE_FLAGS.includes(f.kind));
  const pageFlags = (p?.flags ?? []).filter((f) => PAGE_FLAGS.includes(f.kind));
  const open = (p?.items ?? []).filter((r) => r.standing === "open");
  const notOpen = (p?.items ?? []).filter((r) => r.standing !== "open");
  const left = undecided(chart);
  const cached = Boolean(p?.key);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      try {
        setChart((await api<ChartResponse>(`/api/charts/${chart.id}`)).chart);
      } catch {
        // keep the last known state
      }
    }, 2000);
    return () => clearInterval(t);
  }, [running, chart.id]);

  // A link like /charts/<id>#I3 from the open-items list scrolls to that item.
  useEffect(() => {
    if (!done || typeof window === "undefined" || !window.location.hash) return;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [done]);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(asAppError(err));
    } finally {
      setBusy(false);
    }
  }

  const pick = (id: string) => {
    setSelected(id);
    const x = mentionById.get(id);
    if (x) setPage(x.page);
  };
  const openPage = (n: number) => {
    setSelected(null);
    setPage(n);
  };
  const run = () => act(async () => setChart((await postJson<ChartResponse>(`/api/charts/${chart.id}/read`, {})).chart));
  const remove = () =>
    act(async () => {
      if (!window.confirm("Delete this visit and its worklist? This cannot be undone.")) return;
      await api(`/api/charts/${chart.id}`, { method: "DELETE" });
      router.push("/");
      router.refresh();
    });
  const decide = (id: string, body: DecideBody | null) =>
    act(async () => {
      const url = `/api/charts/${chart.id}/items/${id}`;
      const r = body ? await api<ChartResponse>(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) : await api<ChartResponse>(url, { method: "DELETE" });
      setChart(r.chart);
    });
  const track = (id: string, state: Tracking) =>
    act(async () => {
      const r = await api<ChartResponse>(`/api/charts/${chart.id}/items/${id}/track`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state }) });
      setChart(r.chart);
    });
  const sign = () => act(async () => setChart((await postJson<ChartResponse>(`/api/charts/${chart.id}/sign`, {})).chart));

  const firstName = chart.patient.name.split(" ")[0];
  const calls = chart.calls.filter((c) => !c.demo);
  const okCalls = calls.filter((c) => c.ok);
  const tokens = calls.reduce((n, c) => n + (c.usage ? c.usage.promptTokens + c.usage.completionTokens : 0), 0);
  const spent =
    okCalls.filter((c) => c.path.includes("text-to-json")).length * TEXT_TO_JSON_PRICE +
    okCalls.reduce((n, c) => n + (c.usage ? (c.usage.promptTokens * 1.5 + c.usage.completionTokens * 4.6) / 1_000_000 : 0), 0);
  const excluded = chart.pages.filter((x) => x.status !== "ok").length;
  const tabs: Array<[typeof tab, string]> = [
    ["todo", `To do · ${open.length}`],
    ["other", `Not on the worklist · ${notOpen.length}`],
    ["patient", "Patient's next steps"],
    ["documents", `Documents · ${p?.sources.length ?? 0}`],
  ];

  return (
    <div className="flex flex-col">
      <section className="mx-auto flex w-full max-w-[1320px] flex-col gap-5 px-6 pt-10 pb-10">
        <p className="text-[14px] text-graphite">
          {chart.title} · {chart.sourceName}
        </p>
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <h1 className="font-serif text-[40px] leading-[1.1] tracking-[-0.03em] md:text-[48px]">
            Close the loop on {firstName}&apos;s <span className="text-sky">visit</span>
          </h1>
          <div className="flex flex-wrap gap-2">
            {done ? (
              <>
                <Link href={`/transcript/${chart.id}`} target="_blank" className={buttonClass("secondary", "sm")}>
                  <ExternalLink aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                  Worklist and PDF
                </Link>
                <a href={`/api/charts/${chart.id}/fhir`} className={buttonClass("secondary", "sm")}>
                  <Download aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                  FHIR JSON
                </a>
              </>
            ) : null}
            {readOnly ? null : (
              <Button variant="secondary" size="sm" onClick={remove} disabled={busy || running}>
                <Trash2 aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                Delete
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={status === "signed" ? "sky" : "outline"}>{STATUS_LABELS[status]}</Badge>
          <Badge tone="outline">Visit {formatDay(chart.visitDate)}</Badge>
          <Badge tone="outline">{chart.pages.length} pages</Badge>
          {chart.pages.some((x) => x.source === "ocr") ? <Badge tone="outline">{chart.pages.filter((x) => x.source === "ocr").length} read by OCR</Badge> : null}
          {done ? <Badge tone="outline">{p!.sources.length} documents</Badge> : null}
          {chart.patient.dob ? <Badge tone="outline">Born {formatDay(chart.patient.dob)}</Badge> : null}
          <Badge tone="outline">Provider: {chart.provider.name}</Badge>
          {formerProvider ? <Badge>Former provider</Badge> : null}
          {readOnly ? <Badge tone="outline">Read only</Badge> : null}
          {chart.demo ? <DemoBadge /> : null}
        </div>
      </section>

      <section className="bg-cream">
        <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 px-6 py-10">
          {!readOnly && !done && !running ? (
            <div className="flex flex-col gap-4 rounded-[16px] border border-ink bg-paper p-6 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-col gap-1">
                <h2 className="text-[20px] font-medium">Read the plan</h2>
                <p className="text-[14px] text-graphite">Text to JSON reads every lab, scan, test, referral and follow-up on every page. Plain code puts each one on the worklist with a due date, sets aside what was done today, declined or cancelled, and flags what is vague, undated or contradictory. M1 writes the patient&apos;s next steps and a question for each flag. You decide each item.</p>
              </div>
              <div className="flex flex-col gap-1 md:items-end">
                <Button onClick={run} disabled={busy}>
                  {chart.read.status === "error" ? <RotateCcw aria-hidden className="h-4 w-4" strokeWidth={1.5} /> : <Play aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
                  {chart.read.status === "error" ? "Try again" : "Read the plan"}
                </Button>
                <span className="text-[12px] text-graphite">
                  {chart.demo ? "Demo mode: nothing is sent." : cached ? "Pages already read: only M1 is paid." : `About $${(chunkCount * TEXT_TO_JSON_PRICE + 0.01).toFixed(2)}: ${chunkCount} Text to JSON request${chunkCount === 1 ? "" : "s"} for ${chart.pages.length - excluded} pages, and M1's lines.`}
                </span>
              </div>
            </div>
          ) : null}

          {running ? (
            <div role="status" className="flex items-center gap-3 rounded-[16px] border border-fog bg-paper p-6">
              <LoaderCircle aria-hidden className="h-5 w-5 animate-spin" strokeWidth={1.5} />
              <div className="flex flex-col">
                <span className="font-medium">{chart.read.progress ?? "Working"}...</span>
                <span className="text-[14px] text-graphite">Text to JSON reads the pages in parts, plain code builds the worklist, then M1 writes the next steps. Usually 15 to 45 seconds.</span>
              </div>
            </div>
          ) : null}
          {chart.read.status === "error" && chart.read.error ? <ErrorNotice error={chart.read.error} /> : null}
          {error ? <ErrorNotice error={error} /> : null}

          {done ? (
            <div className="grid items-start gap-6 lg:grid-cols-[1.3fr_1fr]">
              <div className="flex min-w-0 flex-col gap-6">
                <Flags flags={itemFlags} pageFlags={pageFlags} questions={questionFor} items={p!.items} selected={selected} onPick={pick} onPage={openPage} mentions={mentionById} demo={chart.demo} />

                <div className="flex flex-col gap-5 rounded-[16px] border border-fog bg-paper p-6 md:p-8">
                  <div role="tablist" aria-label="View" className="flex w-fit flex-wrap gap-1 rounded-[24px] border border-fog p-1">
                    {tabs.map(([t, label]) => (
                      <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-full px-4 py-1.5 text-[14px] ${tab === t ? "bg-ink font-medium text-paper" : "hover:bg-cream"}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {tab === "todo" ? (
                    <div className="flex flex-col gap-4">
                      {open.length ? null : <p className="text-[14px] text-graphite">Nothing in this plan is still to be done.</p>}
                      {open.map((it) => (
                        <ItemCard key={it.id} item={it} mentions={mentionById} flags={p!.flags} selected={selected} onPick={pick} readOnly={readOnly} busy={busy} onDecide={(b) => decide(it.id, b)} onTrack={(s) => track(it.id, s)} />
                      ))}
                    </div>
                  ) : tab === "other" ? (
                    <NotOpen items={notOpen} mentions={mentionById} selected={selected} onPick={pick} />
                  ) : tab === "patient" ? (
                    <PatientSteps plan={p!} demo={chart.demo} />
                  ) : (
                    <Sources sources={p!.sources} pages={chart.pages} mentions={p!.mentions} onPage={openPage} />
                  )}
                </div>

                <div className="flex flex-col gap-3 rounded-[16px] border border-ink bg-paper p-6 md:flex-row md:items-center md:justify-between">
                  <div className="flex flex-col gap-1">
                    <h2 className="text-[18px] font-medium">{chart.signed ? `Signed by ${chart.signed.by}` : "Sign the worklist"}</h2>
                    <p className="text-[14px] text-graphite">
                      {chart.signed ? `${formatDate(chart.signed.at)}. Changing a decision clears the signature; tracking does not.` : left ? `${left} item${left === 1 ? "" : "s"} still need${left === 1 ? "s" : ""} a decision.` : "Every item has a decision."}
                    </p>
                  </div>
                  {readOnly || chart.signed ? null : (
                    <Button onClick={sign} disabled={busy || left > 0}>
                      <PenLine aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                      Sign the worklist
                    </Button>
                  )}
                </div>
              </div>

              <PagePane chart={chart} page={page} setPage={openPage} mention={selected ? mentionById.get(selected) : undefined} onClear={() => setSelected(null)} />
            </div>
          ) : null}

          <ApiCallsPanel calls={chart.calls} />
          {calls.length ? (
            <p className="text-[14px] text-graphite">
              {calls.filter((c) => c.path.includes("text-to-json")).length} Text to JSON requests · {calls.filter((c) => c.path.includes("chat")).length} M1 calls
              {tokens ? ` · ${tokens.toLocaleString()} M1 tokens` : ""} · about ${spent.toFixed(3)} at list prices
            </p>
          ) : null}
          {demo && !chart.sample ? <p className="text-[14px] text-graphite">Demo mode only replays the sample visits. Add your Sully keys to read your own documents.</p> : null}
        </div>
      </section>
    </div>
  );
}

// ---------- Flags ----------

function Flags({ flags, pageFlags, questions, items, mentions, selected, onPick, onPage, demo }: { flags: Flag[]; pageFlags: Flag[]; questions: Map<string, string>; items: Item[]; mentions: Map<string, ItemMention>; selected: string | null; onPick: (id: string) => void; onPage: (n: number) => void; demo: boolean }) {
  const nameOf = new Map(items.map((i) => [i.id, i.name]));
  return (
    <div className="flex flex-col gap-4 rounded-[16px] border border-ink bg-paper p-6 md:p-8">
      <div className="flex flex-col gap-1">
        <h2 className="text-[20px] font-medium">{flags.length ? `${flags.length} thing${flags.length === 1 ? "" : "s"} to check` : "Nothing to check"}</h2>
        <p className="text-[14px] text-graphite">Plain code found each one and wrote the first line. {demo ? "" : "M1 wrote the question for the clinician; plain code checked it."} The app never fills a gap: you decide each item below.</p>
      </div>
      {flags.map((f) => (
        <div key={f.id} className="flex flex-col gap-2 border-t border-fog pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[13px] font-semibold">{f.id}</span>
            <Badge tone={f.severity === "high" ? "sky" : "fog"}>{FLAG_LABELS[f.kind]}</Badge>
            {f.severity === "high" ? <span className="text-[12px] font-medium">Act first</span> : null}
            {f.items.map((id) => (
              <span key={id} className="text-[13px]">
                {nameOf.get(id)} <span className="font-mono text-[12px] text-graphite">{id}</span>
              </span>
            ))}
          </div>
          <p className="text-[15px]">
            {f.text}{" "}
            {f.mentions.map((id) => (
              <MentionChip key={id} mention={mentions.get(id)} id={id} active={selected === id} onClick={() => onPick(id)} />
            ))}
          </p>
          {questions.get(f.id) ? (
            <p className="rounded-[12px] bg-cream p-3 text-[14px]">
              <span className="font-medium">Ask the clinician: </span>
              {questions.get(f.id)}
            </p>
          ) : null}
        </div>
      ))}
      {pageFlags.length ? (
        <div className="flex flex-col gap-2 border-t border-fog pt-4">
          <span className="text-[14px] font-medium">Pages</span>
          {pageFlags.map((f) => (
            <p key={f.id} className="flex items-start gap-2 text-[14px]">
              <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span>
                <span className="font-medium">{FLAG_LABELS[f.kind]}:</span> {f.text}{" "}
                {f.pages.map((n) => (
                  <button key={n} type="button" onClick={() => onPage(n)} className="underline">
                    p. {n}
                  </button>
                ))}
              </span>
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function MentionChip({ mention, id, active, onClick }: { mention?: ItemMention; id: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} title={mention ? `${mention.written}, p. ${mention.page}` : id} className={`mr-1 inline-flex rounded-[30px] border px-2 py-0.5 align-middle font-mono text-[11px] ${active ? "border-ink bg-sky/50" : "border-fog bg-paper hover:border-ink"}`}>
      {id}
      {mention ? ` · p. ${mention.page}` : ""}
    </button>
  );
}

// ---------- Items ----------

function dueLabel(it: Item): string {
  if (!it.due.date) return it.condition ? "Only if" : "No date";
  return it.due.until ? `${formatDay(it.due.date)} to ${formatDay(it.due.until)}` : formatDay(it.due.date);
}

function ItemCard({ item, mentions, flags, selected, onPick, readOnly, busy, onDecide, onTrack }: { item: Item; mentions: Map<string, ItemMention>; flags: Flag[]; selected: string | null; onPick: (id: string) => void; readOnly: boolean; busy: boolean; onDecide: (b: DecideBody | null) => void; onTrack: (s: Tracking) => void }) {
  const main = mentions.get(item.main);
  const all = item.mentions.map((id) => mentions.get(id)).filter((x): x is ItemMention => Boolean(x));
  const myFlags = flags.filter((f) => item.flags.includes(f.id));
  const [show, setShow] = useState(false);
  const [action, setAction] = useState<DecisionAction | "">(item.decision?.action ?? "");
  const [due, setDue] = useState(item.decision?.due ?? item.due.date ?? "");
  const [owner, setOwner] = useState(item.decision?.owner ?? item.owner);
  const [note, setNote] = useState(item.decision?.note ?? "");
  const urgent = item.urgency === "stat" || item.urgency === "urgent";
  return (
    <div id={item.id} className={`flex scroll-mt-6 flex-col gap-3 rounded-[12px] border p-4 ${item.flags.length ? "border-ink" : "border-fog"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[16px] font-medium">{item.name}</span>
        <Badge tone="outline">{KIND_LABELS[item.kind]}</Badge>
        {urgent ? <Badge tone="sky">{item.urgency === "stat" ? "Stat" : "Urgent"}</Badge> : null}
        {item.code ? <span className="font-mono text-[12px] text-graphite">LOINC {item.code.code}</span> : null}
        {myFlags.map((f) => (
          <span key={f.id} title={FLAG_LABELS[f.kind]} className="font-mono text-[12px] font-semibold">
            {f.id}
          </span>
        ))}
      </div>
      <div className="grid gap-3 text-[14px] md:grid-cols-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-[12px] text-graphite">Due</span>
          <span>{dueLabel(item)}</span>
          <span className="text-[12px] text-graphite">{item.due.basis}</span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-[12px] text-graphite">Owner</span>
          <span>{item.owner}</span>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[12px] text-graphite">Written</span>
          <span>
            {main ? `"${main.written}"` : ""}
            {main?.reason ? ` for ${main.reason}` : ""} {main ? <MentionChip mention={main} id={main.id} active={selected === main.id} onClick={() => onPick(main.id)} /> : null}
          </span>
        </div>
      </div>
      {item.condition ? <p className="text-[14px]"><span className="font-medium">Only if:</span> {item.condition}</p> : null}
      {all.length > 1 ? (
        <>
          <button type="button" onClick={() => setShow(!show)} className="w-fit text-[13px] underline">
            {show ? "Hide" : "Show"} all {all.length} mentions
          </button>
          {show ? (
            <ul className="flex flex-col gap-1 text-[13px]">
              {all.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-1">
                  <MentionChip mention={x} id={x.id} active={selected === x.id} onClick={() => onPick(x.id)} />
                  <span>&quot;{x.written}&quot;</span>
                  <span className="text-graphite">
                    · {x.status.replace("_", " ")}
                    {x.timing ? ` · ${x.timing}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {readOnly ? (
        item.decision ? <p className="text-[14px]">Decision: {DECISION_LABELS[item.decision.action]}{item.decision.due ? `, due ${formatDay(item.decision.due)}` : ""}, {item.decision.owner}</p> : null
      ) : (
        <div className="flex flex-col gap-2 border-t border-fog pt-3">
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`Decision for ${item.name}`}>
            {(Object.keys(DECISION_LABELS) as DecisionAction[]).map((a) => (
              <button key={a} type="button" role="radio" aria-checked={action === a} onClick={() => setAction(a)} className={`rounded-[30px] border px-3 py-1 text-[13px] ${action === a ? "border-ink bg-ink text-paper" : "border-fog hover:border-ink"}`}>
                {DECISION_LABELS[a]}
              </button>
            ))}
          </div>
          {action ? (
            <div className="flex flex-col gap-2 md:flex-row md:flex-wrap">
              {action !== "not_an_order" ? (
                <>
                  <input aria-label="Due date" type="date" value={due} onChange={(e) => setDue(e.target.value)} className="rounded-[4px] border border-fog px-3 py-1.5 text-[14px] focus:border-ink focus:outline-none" />
                  <input aria-label="Owner" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="Owner" className="min-w-0 flex-1 rounded-[4px] border border-fog px-3 py-1.5 text-[14px] focus:border-ink focus:outline-none" />
                </>
              ) : null}
              <input aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className="min-w-0 flex-1 rounded-[4px] border border-fog px-3 py-1.5 text-[14px] focus:border-ink focus:outline-none" />
              <Button size="sm" onClick={() => onDecide({ action, due: action === "not_an_order" ? "" : due, owner, note })} disabled={busy}>
                <Check aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                Save
              </Button>
              {item.decision ? (
                <Button size="sm" variant="secondary" onClick={() => onDecide(null)} disabled={busy} aria-label="Clear decision">
                  <X aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                </Button>
              ) : null}
            </div>
          ) : null}
          {item.decision ? (
            <p className="text-[13px] text-graphite">
              Saved: {DECISION_LABELS[item.decision.action]}
              {item.decision.due && item.decision.action !== "not_an_order" ? `, due ${formatDay(item.decision.due)}` : ""} · {item.decision.by}, {formatDate(item.decision.at)}
            </p>
          ) : null}
          {item.decision?.action === "accept" ? (
            <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={`Where ${item.name} is`}>
              <span className="mr-1 text-[13px] text-graphite">Where it is:</span>
              {(Object.keys(TRACKING_LABELS) as Tracking[]).map((s) => (
                <button key={s} type="button" role="radio" aria-checked={(item.tracking?.state ?? "to_do") === s} onClick={() => onTrack(s)} disabled={busy} className={`rounded-[30px] border px-3 py-1 text-[13px] ${(item.tracking?.state ?? "to_do") === s ? "border-ink bg-sky/50" : "border-fog hover:border-ink"}`}>
                  {TRACKING_LABELS[s]}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function NotOpen({ items, mentions, selected, onPick }: { items: Item[]; mentions: Map<string, ItemMention>; selected: string | null; onPick: (id: string) => void }) {
  if (!items.length) return <p className="text-[14px] text-graphite">Every item in the plan is still to be done.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {items.map((it) => (
        <li key={it.id} className="flex flex-col gap-1 border-b border-fog pb-3 text-[14px]">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{it.name}</span>
            <Badge tone="outline">{STANDING_LABELS[it.standing]}</Badge>
            <span className="text-graphite">{KIND_LABELS[it.kind]}</span>
          </span>
          <span className="text-graphite">
            {it.why}{" "}
            {it.mentions.map((id) => (
              <MentionChip key={id} mention={mentions.get(id)} id={id} active={selected === id} onClick={() => onPick(id)} />
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

function PatientSteps({ plan, demo }: { plan: Plan; demo: boolean }) {
  const name = new Map(plan.items.map((i) => [i.id, i.name]));
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[14px] text-graphite">{demo ? "A recorded M1 run, replayed." : "Written by M1 from the worklist only."} Plain code checked every date, number and name against the items; a line that failed twice was replaced by plain code&apos;s own line. It prints as the last page of the PDF.</p>
      <ol className="flex flex-col gap-2 text-[15px]">
        {plan.steps.map((s) => (
          <li key={s.item} className="flex flex-col gap-0.5 rounded-[12px] bg-cream p-3">
            <span>{s.text}</span>
            <span className="text-[12px] text-graphite">
              {name.get(s.item)} · {s.fallback ? "plain code's line" : "M1's line, checked"}
            </span>
          </li>
        ))}
      </ol>
      {plan.checks.length ? (
        <ul className="grid gap-1 text-[13px] md:grid-cols-2">
          {plan.checks.map((c) => (
            <li key={c.id} className="flex items-start gap-1.5">
              {c.pass ? <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} /> : <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />}
              <span>
                <span className="font-medium">{c.label}:</span> {c.detail}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {plan.dropped.length ? (
        <details className="text-[12px] text-graphite">
          <summary className="cursor-pointer">Replaced by the checks: {plan.dropped.length}</summary>
          {plan.dropped.map((d, i) => (
            <p key={i} className="mt-1">
              &quot;{d.text}&quot; {d.why}
            </p>
          ))}
        </details>
      ) : null}
    </div>
  );
}

function Sources({ sources, pages, mentions, onPage }: { sources: Source[]; pages: Page[]; mentions: ItemMention[]; onPage: (n: number) => void }) {
  return (
    <ul className="flex flex-col gap-3">
      {sources.map((s) => (
        <li key={s.id} className="flex flex-col gap-0.5 border-b border-fog pb-3 text-[14px]">
          <span>
            <span className="font-mono font-semibold">{s.id}</span> {s.title} <Badge tone="outline">{DOC_LABELS[s.kind]}</Badge>
          </span>
          <span className="text-graphite">
            {[s.date ? formatDay(s.date) : "No date", s.facility, s.author].filter(Boolean).join(" · ")} · {mentions.filter((x) => x.source === s.id).length} plan items ·{" "}
            {s.pages.map((n) => (
              <button key={n} type="button" onClick={() => onPage(n)} className="mr-1 underline">
                p. {n}
              </button>
            ))}
          </span>
        </li>
      ))}
      {pages.filter((x) => x.status !== "ok").map((x) => (
        <li key={x.n} className="text-[14px] text-graphite">
          Page {x.n}: {x.status === "other_patient" ? "another patient, excluded" : x.status === "duplicate" ? `repeat of page ${x.duplicateOf}` : "blank"}
        </li>
      ))}
    </ul>
  );
}

// ---------- Page ----------

function PagePane({ chart, page, setPage, mention, onClear }: { chart: Chart; page: number; setPage: (n: number) => void; mention?: ItemMention; onClear: () => void }) {
  const p: Page | undefined = chart.pages.find((x) => x.n === page) ?? chart.pages[0];
  const [showImage, setShowImage] = useState(false);
  const markRef = useRef<HTMLElement>(null);
  const at = p && mention && mention.page === p.n ? findQuote(p.text, mention.quote) : null;
  useEffect(() => {
    markRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [mention?.id, page]);
  if (!p) return null;
  const total = chart.pages.length;
  let body: ReactNode = p.text || "(no text)";
  if (at)
    body = (
      <>
        {p.text.slice(0, at.start)}
        <mark ref={markRef} className="rounded-[4px] bg-sky/60 px-0.5 text-ink">
          {p.text.slice(at.start, at.end)}
        </mark>
        {p.text.slice(at.end)}
      </>
    );
  return (
    <div className="flex flex-col gap-3 rounded-[16px] border border-fog bg-paper p-6 md:p-8 lg:sticky lg:top-6 lg:max-h-[calc(100vh-48px)] lg:overflow-hidden">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex w-full min-w-0 items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => setPage(Math.max(1, p.n - 1))} disabled={p.n <= 1} aria-label="Previous page">
            <ChevronLeft aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          </Button>
          <Select aria-label="Page" value={p.n} onChange={(e) => setPage(Number(e.target.value))} className="min-w-0 flex-1 py-1.5 text-[14px]">
            {chart.pages.map((x) => (
              <option key={x.n} value={x.n}>
                Page {x.n} of {total}
                {x.header?.docType ? ` · ${x.header.docType}` : ""}
                {x.status !== "ok" ? ` (${x.status === "other_patient" ? "excluded" : x.status})` : ""}
              </option>
            ))}
          </Select>
          <Button size="sm" variant="secondary" onClick={() => setPage(Math.min(total, p.n + 1))} disabled={p.n >= total} aria-label="Next page">
            <ChevronRight aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          </Button>
        </div>
        {p.image ? (
          <Button size="sm" variant="secondary" onClick={() => setShowImage(!showImage)}>
            <ImageIcon aria-hidden className="h-4 w-4" strokeWidth={1.5} />
            {showImage ? "Show text" : "Show scan"}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {p.header?.date ? <Badge tone="outline">{formatDay(p.header.date)}</Badge> : null}
        {p.header?.kind ? <Badge tone="outline">{DOC_LABELS[p.header.kind]}</Badge> : null}
        <Badge tone="outline">{p.source === "ocr" ? `Read by OCR · ${p.confidence ?? "?"}% confidence` : "Text"}</Badge>
        {p.status !== "ok" ? <Badge tone="sky">{p.status === "other_patient" ? "Excluded: another patient" : p.status === "duplicate" ? `Repeat of page ${p.duplicateOf}` : "Blank"}</Badge> : null}
      </div>
      {p.note ? <p className="rounded-[16px] border border-ink p-3 text-[14px]">{p.note}</p> : null}
      {mention ? (
        <div className="flex items-start gap-2 rounded-[16px] bg-cream p-3 text-[14px]">
          <span className="flex-1">
            <span className="font-mono font-semibold">{mention.id}</span> {KIND_LABELS[mention.kind]}: &quot;{mention.written}&quot;{mention.timing ? `, ${mention.timing}` : ""}.{" "}
            {mention.page !== p.n ? `On page ${mention.page}.` : at ? "Highlighted below." : mention.quote ? `Not found word for word on this page: "${mention.quote}"` : "No quote."}
          </span>
          <button type="button" onClick={onClear} aria-label="Clear highlight" className="rounded-full p-1 hover:bg-paper">
            <X aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
      ) : (
        <p className="text-[14px] text-graphite">Click a mention (P3) or a page number to see the words it came from.</p>
      )}
      {showImage && p.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/charts/${chart.id}/pages/${p.n}`} alt={`Scan of page ${p.n}`} className="min-h-0 w-full overflow-y-auto rounded-[4px] border border-fog object-contain" />
      ) : (
        <pre className={`min-h-0 overflow-y-auto font-sans text-[15px] leading-relaxed whitespace-pre-wrap ${p.status === "other_patient" ? "opacity-50" : ""}`}>{body}</pre>
      )}
    </div>
  );
}
