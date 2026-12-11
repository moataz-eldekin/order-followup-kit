/**
 * The order catalog (config/orders.json), read by plain code: what a written item is, its clean name,
 * its LOINC code when it is a lab the catalog knows, and the plain words the patient's list may use.
 */
import fs from "node:fs";
import path from "node:path";
import type { ItemKind } from "./types";

type Named = { aliases: string[]; plain: string; abbr: string[] };
type Lab = Named & { loinc: [string, string] };
export type Catalog = {
  labs: Record<string, Lab>;
  vague: Record<string, string[]>;
  imaging: { modalities: Record<string, string[]>; parts: Record<string, string[]> };
  diagnostics: Record<string, Named>;
  procedures: Record<string, Named>;
  specialties: Record<string, Named>;
  allowedAbbreviations: string[];
  owners: Record<string, string>;
  followUpWords: string[];
};

let cached: Catalog | null = null;
export function catalog(): Catalog {
  if (cached) return cached;
  cached = JSON.parse(fs.readFileSync(path.join(process.cwd(), "config", "orders.json"), "utf8")) as Catalog;
  return cached;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** A whole-word, case-blind pattern for an alias ("pt" must not match "patient"). */
const wordRe = (alias: string) => new RegExp(`(?<![a-z0-9])${esc(alias.toLowerCase())}(?![a-z0-9])`, "i");

export const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[“”"']/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The longest alias in a table that the text contains, as [key, alias]. */
function bestMatch(text: string, table: Record<string, { aliases: string[] } | string[]>): [string, string] | null {
  let best: [string, string] | null = null;
  for (const [key, v] of Object.entries(table)) {
    for (const a of Array.isArray(v) ? v : v.aliases) {
      if (wordRe(a).test(text) && (!best || a.length > best[1].length)) best = [key, a];
    }
  }
  return best;
}

export type Identified = {
  key: string;
  name: string;
  code: { system: string; code: string; display: string } | null;
  /** True when the words name no specific test, body part or specialty. */
  vague: boolean;
  /** Imaging only: true when no body part is named. */
  noPart?: boolean;
};

const IMAGING_EXTRAS: Array<[RegExp, string]> = [
  [/\b(?:w\/?\s*and\s*w\/?o|with\s+and\s+without)\s+(?:iv\s+)?contrast\b/i, "with and without contrast"],
  [/\b(?:w\/?o|without)\s+(?:iv\s+)?contrast\b/i, "without contrast"],
  [/\b(?:w\/|with)\s+(?:iv\s+)?contrast\b/i, "with contrast"],
];
const SIDES: Array<[RegExp, string]> = [
  [/\b(?:bilateral|both|b\/l)\b/i, "both sides"],
  [/\b(?:right|rt\.?|r)\b(?=\s+(?:knee|hip|shoulder|ankle|foot|wrist|hand|breast|eye|ear))/i, "right"],
  [/\b(?:left|lt\.?|l)\b(?=\s+(?:knee|hip|shoulder|ankle|foot|wrist|hand|breast|eye|ear))/i, "left"],
];

/** What a written plan item is, by its kind. Falls back to a cleaned version of the words. */
export function identify(kind: ItemKind, written: string, details: string | null, specialty: string | null): Identified {
  const c = catalog();
  const text = `${written} ${details ?? ""}`;
  const plainName = clean(written).replace(/^(?:order|obtain|get|check|schedule|refer(?:ral)? to|referral|repeat|send)\s+/, "").slice(0, 80);
  // The name as written, keeping its capitals ("Ohio", "Dr. Patel"), with the same leading verbs removed.
  const shown = written.trim().replace(/\s+/g, " ").replace(/[.;:,]+$/, "").replace(/^(?:order|obtain|get|check|schedule|refer(?:ral)? to|referral|repeat|send)\s+/i, "").slice(0, 80);
  const isVague = (k: string) => (c.vague[k] ?? []).some((v) => clean(written) === v || clean(written) === `${v} ordered`);

  if (kind === "lab") {
    const m = bestMatch(text, c.labs);
    if (m) {
      const lab = c.labs[m[0]];
      return { key: m[0], name: titleCase(m[0]), code: { system: "http://loinc.org", code: lab.loinc[0], display: lab.loinc[1] }, vague: false };
    }
    const bare = plainName.replace(/^(?:(?:more|some|additional|other|further|routine|basic|fasting|the|usual|follow-up)\s+)+/, "");
    return { key: plainName, name: sentenceCase(plainName), code: null, vague: isVague("lab") || /^(?:labs?|lab work|labwork|blood ?work|blood tests?|bloods)$/i.test(bare) };
  }
  if (kind === "imaging") {
    const mod = bestMatch(text, c.imaging.modalities);
    const part = bestMatch(text, c.imaging.parts);
    if (mod) {
      const extras = [...SIDES.filter(([re]) => re.test(text)).map(([, w]) => w).slice(0, 1)];
      const contrast = IMAGING_EXTRAS.find(([re]) => re.test(text))?.[1];
      const modName = mod[0] === "mri" || mod[0] === "ct" ? mod[0].toUpperCase() : mod[0] === "dexa" ? "DEXA scan" : mod[0] === "x-ray" ? "X-ray" : mod[0];
      const partName = mod[0] === "dexa" || mod[0] === "mammogram" ? (part?.[0] && part[0] !== "breast" ? part[0] : "") : part?.[0] ?? "";
      const name = [modName, extras[0], partName, contrast].filter(Boolean).join(" ");
      return { key: clean([mod[0], partName, extras[0]].filter(Boolean).join(" ")), name: sentenceCase(name), code: null, vague: false, noPart: !part && mod[0] !== "dexa" && mod[0] !== "mammogram" };
    }
    return { key: plainName, name: sentenceCase(plainName), code: null, vague: isVague("imaging") };
  }
  if (kind === "diagnostic") {
    const m = bestMatch(text, c.diagnostics);
    if (m) return { key: m[0], name: sentenceCase(m[0]), code: null, vague: false };
    return { key: plainName, name: sentenceCase(plainName), code: null, vague: isVague("diagnostic") };
  }
  if (kind === "procedure") {
    const m = bestMatch(text, c.procedures);
    if (m) return { key: m[0], name: sentenceCase(m[0]), code: null, vague: false };
    return { key: plainName, name: sentenceCase(plainName), code: null, vague: false };
  }
  if (kind === "referral") {
    // The specialty field names who it goes to ("Home health"); the written words may name a service inside it ("for physical therapy").
    const m = (specialty ? bestMatch(specialty, c.specialties) : null) ?? bestMatch(`${specialty ?? ""} ${text}`, c.specialties);
    if (m) return { key: m[0], name: `Referral to ${m[0]}`, code: null, vague: false };
    const vague = !specialty || isVague("referral") || /\bspecialist\b/i.test(specialty ?? "");
    const k = clean(specialty ?? plainName);
    return { key: k, name: `Referral to ${k}`, code: null, vague };
  }
  if (kind === "follow_up") {
    const nurse = /\bnurse\b|\b(?:bp|blood pressure)\s+check\b|\bweight check\b|\bshot visit\b/i.test(text);
    const tele = /\b(?:video|telehealth|virtual|phone visit)\b/i.test(text);
    return { key: nurse ? "nurse visit" : "follow-up visit", name: nurse ? "Nurse visit" : tele ? "Follow-up visit (video)" : "Follow-up visit", code: null, vague: false };
  }
  if (kind === "prescription") {
    // The key is the medicine: "Start atorvastatin 40 mg daily" is "atorvastatin".
    const rx = clean(written).replace(/^(?:start(?:ed)?|begin|new|increase(?:d)?|decrease(?:d)?|refill(?:ed)?|e-?prescribe(?:d)?|prescribe(?:d)?|rx)\s+/, "");
    const drug = rx.split(/\s+(?=\d)|,|\s+(?:at|by|to|for|daily|nightly|twice|once)\b/)[0].trim() || rx;
    const rxShown = shown.replace(/^(?:start(?:ed)?|begin|new|increase(?:d)?|decrease(?:d)?|refill(?:ed)?|e-?prescribe(?:d)?|prescribe(?:d)?|rx)\s+/i, "");
    return { key: drug.slice(0, 60), name: sentenceCase(rxShown || rx.slice(0, 80)), code: null, vague: false };
  }
  return { key: plainName, name: sentenceCase(shown || plainName), code: null, vague: false };
}

/** Every name the catalog knows, for the "names" check on the patient list: [pattern, key]. */
let allNames: Array<[RegExp, string]> | null = null;
export function catalogNames(): Array<[RegExp, string]> {
  if (allNames) return allNames;
  const c = catalog();
  const out: Array<[RegExp, string]> = [];
  const add = (key: string, words: string[]) => {
    for (const w of words) if (w.length >= 3) out.push([wordRe(w), key]);
  };
  for (const [k, v] of Object.entries(c.labs)) add(k, [k, ...v.aliases.filter((a) => a.length >= 4)]);
  for (const [k, v] of Object.entries(c.diagnostics)) add(k, [k, ...v.aliases.filter((a) => a.length >= 4)]);
  for (const [k, v] of Object.entries(c.procedures)) add(k, [k, ...v.aliases.filter((a) => a.length >= 4)]);
  for (const [k, v] of Object.entries(c.specialties)) add(k, [k, ...v.aliases.filter((a) => a.length >= 5)]);
  allNames = out;
  return out;
}

/** The plain words and abbreviations for a catalog key, if it has them. */
export function plainFor(key: string): { plain: string; abbr: string[] } | null {
  const c = catalog();
  const v = c.labs[key] ?? c.diagnostics[key] ?? c.procedures[key] ?? c.specialties[key];
  return v ? { plain: v.plain, abbr: v.abbr ?? [] } : null;
}

/** Every abbreviation the catalog explains, with the plain words that must go with it. */
export function abbreviations(): Map<string, string> {
  const c = catalog();
  const m = new Map<string, string>();
  for (const table of [c.labs, c.diagnostics, c.procedures, c.specialties] as Array<Record<string, Named>>)
    for (const v of Object.values(table)) for (const a of v.abbr ?? []) if (!m.has(a.toLowerCase())) m.set(a.toLowerCase(), v.plain);
  return m;
}

export function defaultOwner(kind: ItemKind, actor: "clinic" | "patient" | "other" | null): string {
  const c = catalog();
  if (actor === "patient") return c.owners.patient;
  return c.owners[kind] ?? "Front desk";
}

// Short names written in capitals (or mixed case) wherever a name is shown.
const CASED: Record<string, string> = {
  a1c: "A1c", t4: "T4", t3: "T3", tsh: "TSH", inr: "INR", bnp: "BNP", "nt-probnp": "NT-proBNP", b12: "B12", psa: "PSA", cbc: "CBC",
  bmp: "BMP", cmp: "CMP", ct: "CT", mri: "MRI", ecg: "ECG", ekg: "EKG", eeg: "EEG", emg: "EMG", dexa: "DEXA", cpap: "CPAP", ent: "ENT", gi: "GI",
};

export function sentenceCase(s: string): string {
  const t = s
    .trim()
    .replace(/[A-Za-z0-9-]+/g, (w) => CASED[w.toLowerCase()] ?? w)
    .replace(/\bvitamin d\b/gi, "vitamin D");
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}
function titleCase(s: string): string {
  if (/^[a-z]{2,4}$/.test(s)) return s.toUpperCase();
  return sentenceCase(s);
}
