/**
 * The worklist as a FHIR R4 Bundle: one ServiceRequest per accepted item (labs with their LOINC code
 * when the catalog knows it), one MedicationRequest per accepted prescription, and a draft Task for
 * staff tasks. Items not yet decided are left out; items marked "ask the clinician" go in as draft.
 * Plain code, no Sully call. Nothing is sent anywhere: the file is for your EHR or order system.
 */
import type { Chart, Item, ItemKind } from "./types";

const CATEGORY: Partial<Record<ItemKind, { code: string; display: string }>> = {
  lab: { code: "108252007", display: "Laboratory procedure" },
  imaging: { code: "363679005", display: "Imaging" },
  diagnostic: { code: "103693007", display: "Diagnostic procedure" },
  procedure: { code: "387713003", display: "Surgical procedure" },
  referral: { code: "3457005", display: "Patient referral" },
  follow_up: { code: "390906007", display: "Follow-up encounter" },
  equipment: { code: "49062001", display: "Device" },
};
const TRACK_STATUS = { to_do: "active", ordered: "active", scheduled: "active", done: "completed" } as const;

export function toFhirBundle(chart: Chart) {
  const plan = chart.plan!;
  const byId = new Map(plan.mentions.map((x) => [x.id, x]));
  const patientRef = `urn:uuid:patient-${chart.id}`;
  const chosen = plan.items.filter((it) => it.standing === "open" && it.decision && it.decision.action !== "not_an_order");
  const entries = chosen.map((it) => resourceFor(chart, it, byId.get(it.main), patientRef));
  return {
    resourceType: "Bundle",
    type: "collection",
    timestamp: new Date().toISOString(),
    entry: [
      { fullUrl: patientRef, resource: { resourceType: "Patient", name: [{ text: chart.patient.name }], birthDate: chart.patient.dob, gender: chart.patient.sex === "female" || chart.patient.sex === "male" ? chart.patient.sex : undefined } },
      ...entries,
    ],
  };
}

function resourceFor(chart: Chart, it: Item, main: Chart["plan"] extends infer P ? (P extends { mentions: Array<infer M> } ? M | undefined : never) : never, patientRef: string) {
  const d = it.decision!;
  const draft = d.action === "ask";
  const due = d.due ?? it.due.date;
  const notes = [d.note ? { text: d.note } : null, it.condition ? { text: `Only if ${it.condition.replace(/^if\s+/i, "")}` } : null, main?.quote ? { text: `From the record, page ${main.page}: "${main.quote}"` } : null].filter(Boolean);
  const fullUrl = `urn:uuid:${it.kind}-${chart.id}-${it.id.toLowerCase()}`;
  const status = draft ? "draft" : TRACK_STATUS[it.tracking?.state ?? "to_do"];
  if (it.kind === "prescription") {
    return {
      fullUrl,
      resource: {
        resourceType: "MedicationRequest",
        status: draft ? "draft" : "active",
        intent: "order",
        medicationCodeableConcept: { text: main?.written ?? it.name },
        subject: { reference: patientRef, display: chart.patient.name },
        authoredOn: chart.visitDate,
        dosageInstruction: main?.details ? [{ text: main.details }] : undefined,
        note: notes.length ? notes : undefined,
      },
    };
  }
  if (it.kind === "task") {
    return {
      fullUrl,
      resource: {
        resourceType: "Task",
        status: draft ? "draft" : it.tracking?.state === "done" ? "completed" : "requested",
        intent: "order",
        description: main?.written ?? it.name,
        for: { reference: patientRef, display: chart.patient.name },
        authoredOn: chart.visitDate,
        restriction: due ? { period: { end: due } } : undefined,
        owner: { display: d.owner },
        note: notes.length ? notes : undefined,
      },
    };
  }
  const cat = CATEGORY[it.kind];
  return {
    fullUrl,
    resource: {
      resourceType: "ServiceRequest",
      status,
      intent: "order",
      priority: it.urgency === "stat" ? "stat" : it.urgency === "urgent" ? "urgent" : "routine",
      category: cat ? [{ coding: [{ system: "http://snomed.info/sct", code: cat.code, display: cat.display }] }] : undefined,
      code: { coding: it.code ? [it.code] : undefined, text: it.name },
      subject: { reference: patientRef, display: chart.patient.name },
      authoredOn: chart.visitDate,
      occurrencePeriod: due ? { start: chart.visitDate, end: it.due.until && !d.due ? it.due.until : due } : undefined,
      performer: main?.to ? [{ display: main.to }] : undefined,
      reasonCode: main?.reason ? [{ text: main.reason }] : undefined,
      asNeededBoolean: it.condition ? true : undefined,
      note: notes.length ? notes : undefined,
    },
  };
}
