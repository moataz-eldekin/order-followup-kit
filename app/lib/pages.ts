/**
 * Step 1 of the pipeline: turn an upload into numbered pages of text.
 *
 *   PDF          each page's own text layer, read with pdfjs. A page with almost no text
 *                (a scan inside the PDF) is rendered at 200 dpi and read by OCR.
 *   TIFF/PNG/JPG read by OCR, one image per page (multi-page TIFF is split).
 *   Text         split on "===== PAGE n =====" lines or form feeds; pasted text without
 *                markers is split into pages of about 3,000 characters at paragraph breaks.
 *
 * Sully M1 does not read images, so OCR runs here with tesseract.js: local, free, and
 * nothing leaves the server. Then plain code marks blank pages and pages that are word
 * for word the same as an earlier page (a fax sent twice), so they are not read twice.
 */
import sharp from "sharp";
import { createWorker, type Worker } from "tesseract.js";
import { MAX_PAGES, MIN_TEXT_CHARS, RENDER_DPI, TESSDATA_DIR } from "./config";
import type { Page } from "./types";

export type Ingested = { pages: Page[]; images: Map<number, Buffer> };
type Kind = "pdf" | "tiff" | "image" | "text";

/** Works out the file type from its first bytes, never from the name alone. */
export function sniff(buf: Buffer): Kind | null {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  const head = buf.subarray(0, 4).toString("hex");
  if (head === "49492a00" || head === "4d4d002a") return "tiff";
  if (buf.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image";
  if (buf.subarray(0, 3).toString("hex") === "ffd8ff") return "image";
  // Plain text: no NUL bytes in the first 4 KB.
  if (!buf.subarray(0, 4096).includes(0)) return "text";
  return null;
}

/** Reads every uploaded file, in order, into one list of pages. */
export async function ingestFiles(files: Buffer[]): Promise<Ingested> {
  const pages: Array<Omit<Page, "n" | "status">> = [];
  const images = new Map<number, Buffer>();
  const room = () => MAX_PAGES - pages.length;
  for (const buf of files) {
    const kind = sniff(buf);
    if (!kind) throw new Error("This file type is not supported. Upload a PDF, TIFF, PNG, JPG or text file.");
    if (kind === "text") {
      for (const text of splitText(buf.toString("utf8"))) pages.push({ text, source: "text" });
    } else if (kind === "pdf") {
      const read = await readPdf(buf, room());
      for (const p of read) {
        if (p.image) images.set(pages.length + 1, p.image);
        pages.push({ text: p.text, source: p.source, confidence: p.confidence, image: Boolean(p.image) });
      }
    } else {
      const imgs = kind === "tiff" ? await tiffPages(buf) : [buf];
      for (const img of imgs) {
        const png = await gray(img);
        const r = await ocr(png);
        images.set(pages.length + 1, png);
        pages.push({ text: r.text, source: "ocr", confidence: r.confidence, image: true });
      }
    }
    if (pages.length > MAX_PAGES) throw new Error(`A chart can have at most ${MAX_PAGES} pages.`);
  }
  if (!pages.length) throw new Error("The file has no pages.");
  return { pages: markPages(pages.map((p, i) => ({ ...p, n: i + 1, status: "ok" as const }))), images };
}

/** Text with page markers, form feeds, or neither. */
export function splitText(raw: string): string[] {
  const text = raw.replace(/\r\n/g, "\n");
  const marked = text.split(/^\s*=+\s*PAGE\s+\d+\s*=+\s*$/im);
  if (marked.length > 1) return marked.slice(1).map((p) => p.trim());
  if (text.includes("\f")) return text.split("\f").map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  let cur = "";
  for (const para of text.split(/\n\s*\n/)) {
    if (cur && cur.length + para.length > 3000) {
      out.push(cur.trim());
      cur = "";
    }
    cur += `${para}\n\n`;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * A fax or copy stamp line: a transmission header (date, time, FROM/TO, P.002/003), "Page 2 of 3",
 * "Received", a Bates number. A page re-sent later gets a new stamp, so these lines are left out
 * when pages are compared.
 */
const STAMP = /^(?:.*\b(?:from|to)\s*:.*\bp\.?\s*\d+\s*\/\s*\d+.*|.*\bfax\b.*\b\d{1,2}:\d{2}\b.*|\s*page\s+\d+\s+of\s+\d+\s*|\s*(?:received|rec'?d)\s*:?.*\d{1,2}\/\d{1,2}\/\d{2,4}.*|\s*[A-Z]{2,6}[-_ ]?\d{4,8}\s*)$/i;
const body = (t: string) =>
  norm(
    t
      .split("\n")
      .filter((l) => !STAMP.test(l.trim()))
      .join("\n"),
  );

/** Blank pages, and repeats of an earlier page (word for word once fax and copy stamps are left out). Plain code. */
export function markPages(pages: Page[]): Page[] {
  const seen = new Map<string, number>();
  const seenBody = new Map<string, number>();
  return pages.map((p) => {
    const t = norm(p.text);
    if (t.length < 20 || (t.length < 250 && /intentionally (left )?blank/.test(t))) return { ...p, status: "blank", note: "No clinical text on this page." };
    const first = seen.get(t);
    if (first && t.length > 100) return { ...p, status: "duplicate", duplicateOf: first, note: `Word for word the same as page ${first}. Not read again.` };
    seen.set(t, p.n);
    const b = body(p.text);
    const same = seenBody.get(b);
    if (same && b.length > 200) return { ...p, status: "duplicate", duplicateOf: same, note: `The same as page ${same} apart from the fax or copy stamp. Not read again.` };
    if (!seenBody.has(b)) seenBody.set(b, p.n);
    return p;
  });
}

// ---------- PDF ----------

type PdfPage = { text: string; source: "text" | "ocr"; confidence?: number; image?: Buffer };

async function readPdf(buf: Buffer, room: number): Promise<PdfPage[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true }).promise;
  if (doc.numPages > room) throw new Error(`A chart can have at most ${MAX_PAGES} pages.`);
  const out: PdfPage[] = [];
  let renderer: Awaited<ReturnType<typeof import("pdf-to-img").pdf>> | undefined;
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = linesFrom(content.items as Array<{ str?: string; hasEOL?: boolean; transform?: number[] }>);
      if (text.replace(/\s/g, "").length >= MIN_TEXT_CHARS) {
        out.push({ text, source: "text" });
        continue;
      }
      // A scanned page: render it and read it with OCR.
      renderer ??= await (await import("pdf-to-img")).pdf(buf, { scale: RENDER_DPI / 72 });
      const png = await gray(await renderer.getPage(i));
      const r = await ocr(png);
      out.push({ text: r.text, source: "ocr", confidence: r.confidence, image: png });
    }
  } finally {
    await renderer?.destroy().catch(() => undefined);
    await doc.cleanup().catch(() => undefined);
    await doc.loadingTask?.destroy().catch(() => undefined);
  }
  return out;
}

/** Joins pdfjs text items into lines, using each item's end-of-line mark and its y position. */
function linesFrom(items: Array<{ str?: string; hasEOL?: boolean; transform?: number[] }>): string {
  let out = "";
  let lastY: number | null = null;
  for (const it of items) {
    if (typeof it.str !== "string") continue;
    const y = it.transform?.[5] ?? null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && !out.endsWith("\n")) out += "\n";
    out += it.str;
    if (it.hasEOL) out += "\n";
    lastY = y;
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------- Images and OCR ----------

async function tiffPages(buf: Buffer): Promise<Buffer[]> {
  const meta = await sharp(buf).metadata();
  const out: Buffer[] = [];
  for (let i = 0; i < (meta.pages ?? 1); i++) out.push(await sharp(buf, { page: i }).png().toBuffer());
  return out;
}

async function gray(buf: Buffer): Promise<Buffer> {
  return sharp(buf).flatten({ background: "#ffffff" }).grayscale().png().toBuffer();
}

// One OCR worker per server process; starting one takes about a second.
const holder = globalThis as unknown as { __ocr?: Promise<Worker>; __ocrQueue?: Promise<unknown> };
function worker(): Promise<Worker> {
  holder.__ocr ??= createWorker("eng", 1, { langPath: TESSDATA_DIR, gzip: true, cachePath: TESSDATA_DIR }).catch((err) => {
    holder.__ocr = undefined;
    throw err;
  });
  return holder.__ocr;
}
// tesseract.js reads one page at a time per worker; queue callers so pages never mix.
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const prev = holder.__ocrQueue ?? Promise.resolve();
  const next = prev.then(fn, fn);
  holder.__ocrQueue = next.catch(() => undefined);
  return next;
}

/** Reads one page image. Returns its text and the mean confidence (0-100). */
export async function ocr(png: Buffer): Promise<{ text: string; confidence: number }> {
  const w = await worker();
  const { data } = await serial(() => w.recognize(png));
  const text = (data.text ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { text, confidence: Math.round(data.confidence ?? 0) };
}
