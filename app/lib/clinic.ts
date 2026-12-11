import { readFileSync } from "node:fs";
import { CLINIC_FILE } from "./config";

export type Clinic = { name: string; address?: string; phone?: string; fax?: string };

/** The letterhead: practice name, address, phone and fax from config/clinic.json. */
export function getClinic(): Clinic {
  try {
    const c = JSON.parse(readFileSync(CLINIC_FILE, "utf8")) as Partial<Clinic>;
    return { name: c.name || "Your practice", address: c.address || undefined, phone: c.phone || undefined, fax: c.fax || undefined };
  } catch {
    return { name: "Your practice" };
  }
}
