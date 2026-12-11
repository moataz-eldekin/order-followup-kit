import { NextResponse } from "next/server";
import { requireChartAccess } from "@/lib/auth";
import { errorResponse } from "@/lib/http";
import { toFhirBundle } from "@/lib/fhir";

/** GET /api/charts/[id]/fhir: the decided items as a FHIR R4 Bundle (ServiceRequest, MedicationRequest, Task). No Sully call. */
export async function GET(_request: Request, ctx: RouteContext<"/api/charts/[id]/fhir">) {
  const access = await requireChartAccess((await ctx.params).id);
  if (access instanceof NextResponse) return access;
  if (!access.chart.plan) return errorResponse({ title: "Nothing yet", message: "Read the visit first." }, 409);
  return new NextResponse(JSON.stringify(toFhirBundle(access.chart), null, 2), {
    headers: { "content-type": "application/fhir+json", "content-disposition": `attachment; filename="orders-${access.chart.id.slice(0, 8)}.json"` },
  });
}
