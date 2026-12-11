import { NextResponse } from "next/server";
import { requireChartAccess } from "@/lib/auth";
import { errorResponse, readJsonBody } from "@/lib/http";
import { setDecision } from "@/lib/pipeline";
import type { DecisionAction } from "@/lib/types";

const ACTIONS: DecisionAction[] = ["accept", "not_an_order", "ask"];

/**
 * PUT /api/charts/[id]/items/[item]: staff's decision on one open item.
 *   {action, due?, owner?, note?}   action is accept, not_an_order or ask; due is YYYY-MM-DD
 * DELETE clears it. Any change clears the sign-off. Owner only. No Sully call.
 */
export async function PUT(request: Request, ctx: RouteContext<"/api/charts/[id]/items/[item]">) {
  const { id, item } = await ctx.params;
  const access = await requireChartAccess(id, true);
  if (access instanceof NextResponse) return access;
  const it = access.chart.plan?.items.find((r) => r.id === item);
  if (!it) return errorResponse({ title: "Not found", message: "That item is not on this worklist." }, 404);
  if (it.standing !== "open") return errorResponse({ title: "Not an open item", message: "Only open items get a decision." }, 409);
  const body = await readJsonBody(request);
  const action = String(body?.action ?? "") as DecisionAction;
  if (!ACTIONS.includes(action)) return errorResponse({ title: "Pick a decision", message: "Choose accept, not an order or ask the clinician." });
  const dueRaw = String(body?.due ?? "").trim();
  const due = /^\d{4}-\d{2}-\d{2}$/.test(dueRaw) ? dueRaw : null;
  if (dueRaw && !due) return errorResponse({ title: "Check the date", message: "Write the due date as YYYY-MM-DD." });
  if (action === "accept" && !due && !it.due.date && !it.condition && !["prescription", "equipment", "task"].includes(it.kind)) return errorResponse({ title: "Add a due date", message: "This item has no date. Set one before you accept it." });
  const owner = String(body?.owner ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || it.owner;
  const note = String(body?.note ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  const chart = await setDecision(id, it.id, { action, due: due ?? it.due.date, owner, note, by: access.user.name });
  return NextResponse.json({ chart });
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/charts/[id]/items/[item]">) {
  const { id, item } = await ctx.params;
  const access = await requireChartAccess(id, true);
  if (access instanceof NextResponse) return access;
  const chart = await setDecision(id, item, null);
  return NextResponse.json({ chart });
}
