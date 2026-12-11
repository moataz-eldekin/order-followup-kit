import path from "node:path";

/** Local JSON store for accounts, charts, page images and API call logs (gitignored). */
export const DATA_DIR = path.join(process.cwd(), "data");

/** Sample charts shipped with the kit. */
export const TEST_DATA_DIR = path.join(process.cwd(), "test-data");

/** A chart can have at most this many pages. */
export const MAX_PAGES = 120;
/** Upload size limit. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/**
 * Text to JSON accepts up to 50,000 characters per request. Pages are sent in chunks of
 * whole pages up to this size, so a long chart is several requests ($0.05 each).
 */
export const CHUNK_CHARS = 5_000;
/** How many chunks are read at the same time. */
export const PARALLEL_CHUNKS = 6;

/** Pages with fewer characters than this in the PDF text layer are treated as scans and read by OCR. */
export const MIN_TEXT_CHARS = 40;
/** OCR pages below this mean confidence are flagged for the reader. */
export const LOW_OCR_CONFIDENCE = 75;

/** PDF pages are rendered at this resolution for OCR. */
export const RENDER_DPI = 200;
export const TESSDATA_DIR = path.join(process.cwd(), "node_modules", "@tesseract.js-data", "eng", "4.0.0_best_int");

/** The letterhead on the printed summary (fixed app text). */
export const CLINIC_FILE = path.join(process.cwd(), "config", "clinic.json");

export type SullyConfig = {
  accountId: string;
  apiKey: string;
  baseUrl: string;
  demo: boolean;
};

/** Reads Sully settings from .env.local. Without an API key the app runs in demo mode. */
export function getSullyConfig(): SullyConfig {
  const apiKey = (process.env.SULLY_API_KEY ?? "").trim();
  const accountId = (process.env.SULLY_ACCOUNT_ID ?? "").trim();
  const baseUrl = ((process.env.SULLY_API_BASE_URL ?? "").trim() || "https://api.sully.ai").replace(/\/+$/, "");
  return { accountId, apiKey, baseUrl, demo: apiKey === "" };
}

export function isDemoMode(): boolean {
  return getSullyConfig().demo;
}
