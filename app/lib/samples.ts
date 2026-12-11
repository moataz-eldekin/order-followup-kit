/**
 * Sample visits in test-data/charts/<slug>/:
 *   chart.json         title, description, patient, visit date and setting, and which pages are scans
 *   pages.md           every page's text, each after a "===== PAGE n =====" line
 *   scans/page-<n>.png the scanned pages as images: loading the sample reads them with OCR,
 *                      so the OCR path runs on every sample
 *   expected.json      the open items, the items that are not orders, the flags and excluded pages each visit was built to test
 *   demo-results.json  a recorded live run (the read and M1's lines), replayed
 *                      in demo mode and when the live cap is used up
 *
 * All synthetic. No real patient data.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { TEST_DATA_DIR } from "./config";
import { markPages, ocr, splitText } from "./pages";
import type { Page } from "./types";

export type SampleChart = {
  slug: string;
  title: string;
  description: string;
  patient: { name: string; dob?: string; sex?: string };
  /** The visit date and what the visit was. */
  visit: { date: string; setting: string };
  scanned?: number[];
  pageCount: number;
};

export type DemoResults = {
  /** Raw Text to JSON output per chunk, keyed by the chunk's hash, or by its page numbers ("1,2,3"). */
  chunks: Record<string, unknown>;
  /** A live run's M1 steps JSON, keyed by stepsKey(open items, flags). */
  notes: Record<string, unknown>;
};

const DIR = path.join(TEST_DATA_DIR, "charts");
const SAFE = /^[a-z0-9-]+$/;

export async function listSamples(): Promise<SampleChart[]> {
  let slugs: string[] = [];
  try {
    slugs = await fs.readdir(DIR);
  } catch {
    return [];
  }
  const out: SampleChart[] = [];
  for (const slug of slugs.filter((s) => SAFE.test(s)).sort()) {
    try {
      const c = JSON.parse(await fs.readFile(path.join(DIR, slug, "chart.json"), "utf8"));
      const pages = splitText(await fs.readFile(path.join(DIR, slug, "pages.md"), "utf8"));
      out.push({ ...c, slug, pageCount: pages.length });
    } catch {
      // not a sample folder
    }
  }
  return out;
}

/** The sample's pages. Scanned pages are read from their image by OCR, as an upload would be. */
export async function loadSample(slug: string): Promise<{ chart: SampleChart; pages: Page[]; images: Map<number, Buffer> } | undefined> {
  if (!SAFE.test(slug)) return undefined;
  try {
    const dir = path.join(DIR, slug);
    const texts = splitText(await fs.readFile(path.join(dir, "pages.md"), "utf8"));
    const chart = { ...JSON.parse(await fs.readFile(path.join(dir, "chart.json"), "utf8")), slug, pageCount: texts.length } as SampleChart;
    const images = new Map<number, Buffer>();
    const pages: Page[] = [];
    for (const [i, text] of texts.entries()) {
      const n = i + 1;
      const png = chart.scanned?.includes(n) ? await fs.readFile(path.join(dir, "scans", `page-${n}.png`)).catch(() => undefined) : undefined;
      if (png) {
        const r = await ocr(png);
        images.set(n, png);
        pages.push({ n, text: r.text, source: "ocr", confidence: r.confidence, image: true, status: "ok" });
      } else {
        pages.push({ n, text, source: "text", status: "ok" });
      }
    }
    return { chart, pages: markPages(pages), images };
  } catch {
    return undefined;
  }
}

export async function demoResults(slug: string | undefined): Promise<DemoResults | undefined> {
  if (!slug || !SAFE.test(slug)) return undefined;
  try {
    const r = JSON.parse(await fs.readFile(path.join(DIR, slug, "demo-results.json"), "utf8")) as Partial<DemoResults>;
    return { chunks: r.chunks ?? {}, notes: r.notes ?? {} };
  } catch {
    return undefined;
  }
}
