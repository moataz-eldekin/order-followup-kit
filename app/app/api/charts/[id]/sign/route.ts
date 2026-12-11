import { NextResponse } from "next/server";
import { requireChartAccess } from "@/lib/auth";
import { errorResponse } from "@/lib/http";
import { signList } from "@/lib/pipeline";

/** POST /api/charts/[id]/sign: staff sign the worklist. Every open item needs a decision first. */
export async function POST(_request: Request, ctx: RouteContext<"/api/charts/[id]/sign">) {
  const access = await requireChartAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const plan = access.chart.plan;
  if (!plan) return errorResponse({ title: "Nothing to sign", message: "Read the visit first." }, 409);
  const left = plan.items.filter((r) => r.standing === "open" && !r.decision);
  if (left.length) return errorResponse({ title: "Decide every item", message: `${left.length} item${left.length === 1 ? " has" : "s have"} no decision yet: ${left.slice(0, 5).map((r) => r.name).join(", ")}${left.length > 5 ? " ..." : ""}.` }, 409);
  return NextResponse.json({ chart: await signList(access.chart.id, access.user.name) });
}
