import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PrintBar } from "@/components/chart/PrintBar";
import { LocalDay } from "@/components/LocalDay";
import { canView, requirePageUser } from "@/lib/auth";
import { getClinic } from "@/lib/clinic";
import { formatDay, longDay } from "@/lib/format";
import { DECISION_LABELS, KIND_LABELS, TRACKING_LABELS } from "@/lib/labels";
import { fallbackStep } from "@/lib/explain";
import { getChart } from "@/lib/store";
import type { Chart, Item } from "@/lib/types";

/**
 * Print-ready (Print, or Save as PDF in the print dialog), two parts:
 *   1. the staff worklist: each accepted item with its due date, owner and where it is; items to ask the
 *      clinician about with plain code's flag and M1's question; the items that are not orders
 *   2. the patient's "what happens next" page: M1's lines, checked by plain code, one per open item
 */
export default async function WorklistPrintPage({ params }: PageProps<"/transcript/[id]">) {
  await connection();
  const user = await requirePageUser();
  const { id } = await params;
  const chart = await getChart(id);
  if (!chart || !canView(user, chart) || !chart.plan) notFound();
  const clinic = getClinic();
  const p = chart.plan;
  const open = p.items.filter((i) => i.standing === "open");
  const accepted = open.filter((i) => i.decision?.action === "accept");
  const ask = open.filter((i) => i.decision?.action === "ask" || !i.decision);
  const notOrders = [...open.filter((i) => i.decision?.action === "not_an_order"), ...p.items.filter((i) => i.standing !== "open")];
  const flagById = new Map(p.flags.map((f) => [f.id, f]));
  const questionFor = new Map(p.questions.map((q) => [q.flag, q.text]));
  const stepFor = new Map(p.steps.map((s) => [s.item, s]));
  // The clinician who wrote the visit note, as its page header says (not the staff member signed in).
  const visitAuthor = p.sources.find((s) => s.kind === "visit_note" && s.author)?.author ?? null;
  // The patient's list: accepted and undecided items. When staff changed the date, plain code's own line with the new date
  // replaces M1's line, so the page never shows a date staff no longer use.
  const patientSteps = open
    .filter((i) => i.decision?.action !== "not_an_order" && i.decision?.action !== "ask")
    .map((i) => {
      const changed = i.decision?.due && i.decision.due !== i.due.date;
      return { it: i, step: changed ? fallbackStep({ ...i, due: { date: i.decision!.due, until: null, basis: "Set by staff" } }, chart.visitDate) : stepFor.get(i.id) };
    })
    .filter((x) => x.step);
  const firstName = chart.patient.name.split(" ")[0];

  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-6 px-6 py-10 font-serif print:max-w-none print:px-0 print:py-0">
      <PrintBar text={plainText(chart)} backHref={`/charts/${chart.id}`} />

      <section className="flex flex-col gap-3 font-sans">
        <div className="flex flex-col text-[13px] text-graphite">
          <span className="font-medium text-ink">{clinic.name}</span>
          {[clinic.address, clinic.phone ? `Phone ${clinic.phone}` : null].filter(Boolean).join(" · ")}
        </div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em]">Orders and follow-ups worklist</h1>
        <dl className="grid grid-cols-[160px_1fr] gap-y-1 text-[14px]">
          <dt className="text-graphite">Patient</dt>
          <dd>
            {chart.patient.name}
            {chart.patient.dob ? `, born ${longDay(chart.patient.dob)}` : ""}
          </dd>
          <dt className="text-graphite">Visit</dt>
          <dd>
            {chart.title}, {longDay(chart.visitDate)}{visitAuthor ? `, ${visitAuthor}` : ""}
          </dd>
          <dt className="text-graphite">Documents</dt>
          <dd>{p.sources.map((s) => `${s.title}${s.date ? ` (${longDay(s.date)})` : ""}`).join("; ")}</dd>
          <dt className="text-graphite">Signed</dt>
          <dd>
            {chart.signed ? (
              <>
                {chart.signed.by}, <LocalDay iso={chart.signed.at} />
              </>
            ) : (
              "Not signed yet"
            )}
          </dd>
        </dl>
      </section>

      {accepted.length ? (
        <section className="flex flex-col gap-2 break-inside-avoid">
          <h2 className="border-b border-ink pb-1 font-sans text-[14px] font-semibold tracking-[0.02em] uppercase">To do</h2>
          <table className="w-full font-sans text-[14px]">
            <thead className="text-left text-[12px] text-graphite">
              <tr>
                <th className="py-1 pr-3 font-normal">Due</th>
                <th className="py-1 pr-3 font-normal">Item</th>
                <th className="py-1 pr-3 font-normal">Owner</th>
                <th className="py-1 font-normal">Where it is</th>
              </tr>
            </thead>
            <tbody>
              {accepted.map((it) => (
                <tr key={it.id} className="border-b border-fog align-top">
                  <td className="w-[18%] py-1.5 pr-3 whitespace-nowrap">{dueText(it)}</td>
                  <td className="py-1.5 pr-3">
                    <span className="font-medium">{it.name}</span>
                    <span className="text-graphite"> · {KIND_LABELS[it.kind]}</span>
                    {it.code ? <span className="text-graphite"> · LOINC {it.code.code}</span> : null}
                    {it.condition ? <span className="block text-graphite">Only if {it.condition.replace(/^(?:only\s+)?if\s+/i, "")}</span> : null}
                    {it.decision?.note ? <span className="block text-graphite">{it.decision.note}</span> : null}
                  </td>
                  <td className="w-[20%] py-1.5 pr-3">{it.decision?.owner}</td>
                  <td className="w-[14%] py-1.5">{TRACKING_LABELS[it.tracking?.state ?? "to_do"]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {ask.length ? (
        <section className="flex flex-col gap-2 break-inside-avoid font-sans text-[13px]">
          <h2 className="border-b border-ink pb-1 text-[14px] font-semibold tracking-[0.02em] uppercase">{ask.some((i) => i.decision) ? "Ask the clinician" : "Not decided yet"}</h2>
          {ask.map((it) => {
            const qs = it.flags.map((id) => flagById.get(id)).filter((f) => f && questionFor.has(f.id));
            return (
              <div key={it.id} className="flex flex-col gap-0.5">
                <p>
                  <span className="font-semibold">{it.name}</span> · {dueText(it)}
                  {it.decision ? ` · ${DECISION_LABELS[it.decision.action]}` : ""}
                </p>
                {qs.map((f) => (
                  <p key={f!.id} className="text-graphite">
                    {f!.text} Question: {questionFor.get(f!.id)}
                  </p>
                ))}
              </div>
            );
          })}
        </section>
      ) : null}

      {notOrders.length ? (
        <section className="flex flex-col gap-1 break-inside-avoid font-sans text-[13px]">
          <h2 className="border-b border-ink pb-1 text-[14px] font-semibold tracking-[0.02em] uppercase">Not on the worklist</h2>
          {notOrders.map((it) => (
            <p key={it.id}>
              <span className="font-medium">{it.name}</span>{it.decision?.action === "not_an_order" ? `: marked not an order by ${it.decision.by}.` : `: ${it.why}`}
            </p>
          ))}
        </section>
      ) : null}

      <footer className="border-t border-fog pt-3 font-sans text-[12px] text-graphite">
        Prepared with Sully. Text to JSON read the plan items on every page; plain code worked out the due dates and flags; staff decided every item. Check the source pages before you place an order. Nothing was ordered by this app.
      </footer>

      {patientSteps.length ? (
        <section className="flex flex-col gap-4 border-t-2 border-ink pt-6 font-sans break-before-page print:border-0 print:pt-0">
          <div className="flex flex-col text-[13px] text-graphite">
            <span className="font-medium text-ink">{clinic.name}</span>
            {[clinic.address, clinic.phone ? `Phone ${clinic.phone}` : null].filter(Boolean).join(" · ")}
          </div>
          <h2 className="text-[26px] font-medium tracking-[-0.02em]">What happens next, {firstName}</h2>
          <p className="text-[14px] text-graphite">
            From your visit on {longDay(chart.visitDate)}{visitAuthor ? ` with ${visitAuthor}` : ""}. Call us at {clinic.phone || "the clinic"} if a date does not work for you or you have not heard from us.
          </p>
          <ol className="flex flex-col gap-3 text-[16px] leading-[1.5]">
            {patientSteps.map(({ it, step }) => (
              <li key={it.id} className="flex gap-3 break-inside-avoid">
                <span className="mt-0.5 h-5 w-5 shrink-0 rounded-[4px] border border-ink print:border-ink" aria-hidden />
                <span>{step!.text}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}

function dueText(it: Item): string {
  const due = it.decision?.due ?? it.due.date;
  if (!due) return it.condition ? "Only if" : "No date";
  return it.due.until && !it.decision?.due ? `${formatDay(due)} to ${formatDay(it.due.until)}` : formatDay(due);
}

function plainText(chart: Chart): string {
  const p = chart.plan!;
  const open = p.items.filter((i) => i.standing === "open" && i.decision?.action !== "not_an_order");
  const out = [`Orders and follow-ups: ${chart.patient.name}`, `${chart.title}, ${longDay(chart.visitDate)}`, chart.signed ? `Signed by ${chart.signed.by}` : "Not signed yet", "", "TO DO"];
  for (const it of open) out.push(`- ${dueText(it)}: ${it.name}${it.decision ? ` (${DECISION_LABELS[it.decision.action]}, ${it.decision.owner})` : " (not decided)"}`);
  const stepFor = new Map(p.steps.map((s) => [s.item, s.text]));
  out.push("", "WHAT HAPPENS NEXT (FOR THE PATIENT)");
  for (const it of open) if (stepFor.has(it.id)) out.push(`- ${stepFor.get(it.id)}`);
  return out.join("\n").trim();
}
