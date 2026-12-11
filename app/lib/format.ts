import type { Chart } from "./types";

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "2026-08-14" -> "Aug 14, 2026" (no time zone shift). */
export function formatDay(day: string): string {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return day;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** "2026-08-14" -> "August 14, 2026". */
export function longDay(day: string): string {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return day;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export type ChartStatus = "new" | "working" | "review" | "signed" | "error";

export function chartStatus(c: Pick<Chart, "read" | "signed">): ChartStatus {
  if (c.read.status === "running") return "working";
  if (c.read.status === "error") return "error";
  if (c.read.status !== "done") return "new";
  return c.signed ? "signed" : "review";
}

export const STATUS_LABELS: Record<ChartStatus, string> = {
  new: "Not read yet",
  working: "Reading",
  review: "Ready to review",
  signed: "Worklist signed",
  error: "Needs attention",
};

/** How many open items have no decision yet. */
export function undecided(c: Pick<Chart, "plan">): number {
  return (c.plan?.items ?? []).filter((r) => r.standing === "open" && !r.decision).length;
}
