import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { isDemoMode, MAX_UPLOAD_BYTES } from "@/lib/config";
import { todayIso } from "@/lib/dates";
import { errorResponse } from "@/lib/http";
import { ingestFiles, markPages, splitText } from "@/lib/pages";
import { loadSample } from "@/lib/samples";
import { getProvider, saveChart } from "@/lib/store";
import type { Chart, Page } from "@/lib/types";

export const maxDuration = 300;

const day = (v: unknown) => {
  const s = String(v ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
};

/**
 * POST /api/charts: add one visit's documents (providers only).
 *   JSON {sample: "<slug>"}                  loads a sample chart from test-data/charts/
 *   JSON {text, patientName, dob?, sex?, title?, visitDate?}   pasted documents
 *   multipart: file (one or more) + the same fields   a PDF, TIFF, PNG/JPG pages or a text file
 * Pages are read here (text layer or OCR). Nothing is sent to Sully until the provider presses Read the plan.
 */
export async function POST(request: Request) {
  const user = await requireApiUser("provider");
  if (user instanceof NextResponse) return user;
  const provider = await getProvider(user.id);
  if (!provider) return errorResponse({ title: "Not allowed", message: "Only providers can add charts." }, 403);

  let fields: Record<string, unknown> = {};
  let pages: Page[];
  let images = new Map<number, Buffer>();
  let sourceName = "";
  let sample: string | undefined;
  const type = request.headers.get("content-type") ?? "";

  try {
    if (type.includes("multipart/form-data")) {
      const form = await request.formData();
      fields = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string"));
      const files = form.getAll("file").filter((f): f is File => typeof f !== "string" && f.size > 0);
      if (!files.length) return errorResponse({ title: "No file", message: "Choose a file first." });
      if (files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES) return errorResponse({ title: "File too large", message: `Uploads can be at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` });
      const read = await ingestFiles(await Promise.all(files.map(async (f) => Buffer.from(await f.arrayBuffer()))));
      pages = read.pages;
      images = read.images;
      sourceName = files.map((f) => f.name).join(", ").slice(0, 160);
    } else {
      fields = ((await request.json().catch(() => null)) as Record<string, unknown>) ?? {};
      if (typeof fields.sample === "string") {
        const loaded = await loadSample(fields.sample);
        if (!loaded) return errorResponse({ title: "Not found", message: "That sample visit does not exist." }, 404);
        const c = loaded.chart;
        fields = { patientName: c.patient.name, dob: c.patient.dob, sex: c.patient.sex, title: c.visit?.setting ?? c.title, visitDate: c.visit?.date };
        pages = loaded.pages;
        images = loaded.images;
        sample = c.slug;
        sourceName = `Sample visit: ${c.title}`;
      } else {
        const text = String(fields.text ?? "").replace(/\r\n/g, "\n").trim();
        if (text.length < 80) return errorResponse({ title: "Check the form", message: "Paste the visit note (at least a few lines), or upload a file." });
        if (text.length > 400_000) return errorResponse({ title: "Too long", message: "Paste at most 400,000 characters, or upload the file." });
        pages = markPages(splitText(text).map((t, i) => ({ n: i + 1, text: t, source: "text" as const, status: "ok" as const })));
        sourceName = `Pasted text, ${pages.length} page${pages.length === 1 ? "" : "s"}`;
      }
    }
  } catch (err) {
    return errorResponse({ title: "Could not read the file", message: err instanceof Error ? err.message : String(err) });
  }

  const name = String(fields.patientName ?? "").trim().slice(0, 120);
  if (!name) return errorResponse({ title: "Check the form", message: "Add the patient's name. Pages naming anyone else are excluded." });
  const now = new Date().toISOString();
  // The visit date: as entered, else today. Every "in 3 months" counts from it.
  const visitDay = day(fields.visitDate) ?? todayIso();
  if (visitDay > todayIso()) return errorResponse({ title: "Check the form", message: "The visit date cannot be in the future." });
  const chart: Chart = {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    demo: isDemoMode(),
    provider: { id: provider.id, name: provider.name, credentials: provider.credentials, specialty: provider.specialty },
    patient: { name, dob: day(fields.dob), sex: String(fields.sex ?? "").trim().slice(0, 20) || undefined },
    title: String(fields.title ?? "").trim().slice(0, 120) || "Visit",
    visitDate: visitDay,
    pages,
    sample,
    sourceName,
    read: { status: "idle" },
    calls: [],
  };
  await saveChart(chart, images);
  return NextResponse.json({ id: chart.id }, { status: 201 });
}
