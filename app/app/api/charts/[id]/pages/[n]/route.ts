import { NextResponse } from "next/server";
import { requireChartAccess } from "@/lib/auth";
import { getPageImage } from "@/lib/store";

/** GET /api/charts/[id]/pages/[n]: the image of a scanned page (PNG). */
export async function GET(_request: Request, ctx: RouteContext<"/api/charts/[id]/pages/[n]">) {
  const { id, n } = await ctx.params;
  const access = await requireChartAccess(id);
  if (access instanceof NextResponse) return access;
  const png = await getPageImage(access.chart.id, Number(n));
  if (!png) return NextResponse.json({ error: { title: "Not found", message: "This page has no image." } }, { status: 404 });
  return new NextResponse(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" } });
}
