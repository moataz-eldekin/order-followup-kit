import { NextResponse } from "next/server";
import { requireChartAccess } from "@/lib/auth";
import { errorResponse, readJsonBody } from "@/lib/http";
import { setTracking } from "@/lib/pipeline";
import type { Tracking } from "@/lib/types";

const STATES: Tracking[] = ["to_do", "ordered", "scheduled", "done"];

/**
 * PUT /api/charts/[id]/items/[item]/track: move an accepted item along.
 *   {state, note?}   state is to_do, ordered, scheduled or done
 * Does not clear the sign-off. Owner only. No Sully call.
 */
export async function PUT(request: Request, ctx: RouteContext<"/api/charts/[id]/items/[item]/track">) {
  const { id, item } = await ctx.params;
  const access = await requireChartAccess(id, true);
  if (access instanceof NextResponse) return access;
  const it = access.chart.plan?.items.find((r) => r.id === item);
  if (!it || it.decision?.action !== "accept") return errorResponse({ title: "Accept it first", message: "Only accepted items are tracked." }, 409);
  const body = await readJsonBody(request);
  const state = String(body?.state ?? "") as Tracking;
  if (!STATES.includes(state)) return errorResponse({ title: "Pick a state", message: "Choose to do, ordered, scheduled or done." });
  const chart = await setTracking(id, it.id, state, access.user.name, String(body?.note ?? "").replace(/\s+/g, " ").trim());
  return NextResponse.json({ chart });
}
