import Link from "next/link";
import { connection } from "next/server";
import { ArrowRight, FileStack } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeading } from "@/components/ui/Card";
import { requirePageUser } from "@/lib/auth";
import { todayIso } from "@/lib/dates";
import { chartStatus, formatDay, STATUS_LABELS, undecided } from "@/lib/format";
import { KIND_LABELS, TRACKING_LABELS } from "@/lib/labels";
import { listCharts, listProviders } from "@/lib/store";
import type { Chart, Item } from "@/lib/types";

export default async function HomePage() {
  await connection();
  const user = await requirePageUser();
  const isAdmin = user.role === "admin";
  const all = await listCharts();
  // Providers see only their own; the admin sees everyone's (read only).
  const charts = isAdmin ? all : all.filter((c) => c.provider.id === user.id);
  const activeIds = new Set((await listProviders()).map((p) => p.id));

  return (
    <div className="flex flex-col">
      <section className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-6 pt-10 pb-12 md:flex-row md:items-end md:justify-between">
        <PageHeading before={isAdmin ? "All visits," : "Close the"} highlight={isAdmin ? "read only" : "loop"}>
          Upload one visit&apos;s note, addendum and after visit summary. Every lab, scan, test, referral and follow-up in the plan lands on one worklist with a due date, the items that are not orders are set aside, and anything vague, undated or contradictory is flagged. You accept each item, sign the worklist and track it until it is done.
        </PageHeading>
        {isAdmin ? null : <ButtonLink href="/charts/new">New visit</ButtonLink>}
      </section>

      <section className="bg-cream">
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-10 px-6 py-12">
          {charts.length === 0 ? (
            <EmptyState isAdmin={isAdmin} />
          ) : (
            <>
              <OpenItems charts={charts} />
              <ChartList charts={charts} activeIds={activeIds} />
            </>
          )}
        </div>
      </section>
    </div>
  );
}

/** Every accepted item not done yet, across visits, soonest first. Overdue items are marked. */
function OpenItems({ charts }: { charts: Chart[] }) {
  const today = todayIso();
  const rows: Array<{ chart: Chart; it: Item; due: string | null }> = [];
  for (const c of charts) for (const it of c.plan?.items ?? []) if (it.decision?.action === "accept" && it.tracking?.state !== "done") rows.push({ chart: c, it, due: it.decision.due ?? it.due.date });
  rows.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  const overdue = rows.filter((r) => r.due && r.due < today).length;
  return (
    <section aria-labelledby="open-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="open-title" className="text-[24px] font-medium tracking-[-0.02em]">
          Open items
        </h2>
        <span className="text-[14px] text-graphite">
          {rows.length} accepted and not done{overdue ? ` · ${overdue} past due` : ""} · today {formatDay(today)}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-[16px] bg-paper px-5 py-4 text-[14px] text-graphite">Nothing open. Accepted items show here until they are marked done.</p>
      ) : (
        <div className="overflow-x-auto rounded-[16px] border border-fog bg-paper">
          <table className="w-full text-left text-[14px]">
            <thead className="border-b border-fog text-graphite">
              <tr>
                <th className="px-4 py-3 font-normal">Due</th>
                <th className="px-4 py-3 font-normal">Item</th>
                <th className="px-4 py-3 font-normal">Patient</th>
                <th className="px-4 py-3 font-normal">Owner</th>
                <th className="px-4 py-3 font-normal">Where it is</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ chart, it, due }) => {
                const late = Boolean(due && due < today);
                return (
                  <tr key={`${chart.id}-${it.id}`} className="border-b border-fog last:border-0">
                    <td className={`px-4 py-3 whitespace-nowrap ${late ? "font-medium text-[#b42318]" : ""}`}>{due ? `${formatDay(due)}${late ? " · past due" : ""}` : it.condition ? "Only if" : "No date"}</td>
                    <td className="px-4 py-3">
                      <Link href={`/charts/${chart.id}#${it.id}`} className="underline-offset-4 hover:underline">
                        {it.name}
                      </Link>
                      <span className="ml-2 text-graphite">{KIND_LABELS[it.kind]}</span>
                    </td>
                    <td className="px-4 py-3">{chart.patient.name}</td>
                    <td className="px-4 py-3">{it.decision?.owner}</td>
                    <td className="px-4 py-3">{TRACKING_LABELS[it.tracking?.state ?? "to_do"]}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ChartList({ charts, activeIds }: { charts: Chart[]; activeIds: Set<string> }) {
  return (
    <section aria-labelledby="visits-title" className="flex flex-col gap-3">
      <h2 id="visits-title" className="text-[24px] font-medium tracking-[-0.02em]">
        Visits
      </h2>
      <ul className="flex flex-col gap-3" aria-label="Visits">
        {charts.map((c) => {
          const status = chartStatus(c);
          const r = c.read.status === "done" ? c.read.result : undefined;
          const left = undecided(c);
          const excluded = c.pages.filter((p) => p.status === "other_patient").length;
          return (
            <li key={c.id}>
              <Link
                href={`/charts/${c.id}`}
                className="group grid grid-cols-1 gap-3 rounded-[16px] border border-fog bg-paper p-5 hover:border-silver md:grid-cols-[1.4fr_1fr_1.6fr_auto] md:items-center md:gap-6 md:px-6"
              >
                <div className="flex flex-col gap-1">
                  <span className="text-[16px] font-medium">{c.patient.name}</span>
                  <span className="text-[14px] text-graphite">
                    {c.title} · {formatDay(c.visitDate)} · {c.pages.length} pages
                  </span>
                </div>
                <div className="flex flex-col gap-1 text-[14px]">
                  <span>{c.provider.name}</span>
                  <span className="text-graphite">{activeIds.has(c.provider.id) ? c.provider.specialty : "Former provider"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="outline">{STATUS_LABELS[status]}</Badge>
                  {r ? <Badge tone="outline">{r.open} to do</Badge> : null}
                  {r && left ? <Badge tone="sky">{left} to decide</Badge> : null}
                  {r?.flags ? <Badge tone="outline">{r.flags} flag{r.flags === 1 ? "" : "s"}</Badge> : null}
                  {excluded ? <Badge tone="sky">{excluded} page{excluded === 1 ? "" : "s"} excluded</Badge> : null}
                  {c.demo ? <Badge>Demo</Badge> : null}
                </div>
                <ArrowRight aria-hidden className="hidden h-5 w-5 text-graphite transition group-hover:translate-x-0.5 md:block" strokeWidth={1.5} />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function EmptyState({ isAdmin }: { isAdmin: boolean }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-[16px] bg-paper px-6 py-16 text-center">
      <FileStack aria-hidden className="h-8 w-8 text-graphite" strokeWidth={1.5} />
      <h2 className="text-[24px] font-medium tracking-[-0.02em]">No visits yet</h2>
      {isAdmin ? null : (
        <>
          <p className="max-w-md text-graphite">Start with one of the sample visits, or upload a visit note of your own.</p>
          <ButtonLink href="/charts/new">Start one</ButtonLink>
        </>
      )}
    </div>
  );
}
