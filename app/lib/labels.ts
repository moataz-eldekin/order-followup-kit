/** Words the screens use. No Node imports, so the browser can use them. */
import type { DecisionAction, DocKind, Flag, ItemKind, ItemStanding, Tracking } from "./types";

export const FLAG_LABELS: Record<Flag["kind"], string> = {
  urgent: "Urgent",
  timing_conflict: "Pages disagree on when",
  vague: "Not specific",
  no_timing: "No date",
  no_reason: "No reason",
  conditional: "Only if",
  other_person: "Someone else's order",
  reversed: "Changed later",
  other_patient: "Another patient",
  duplicate_page: "Repeated page",
  injection: "Ignored text",
  low_ocr: "Check the scan",
};

export const DOC_LABELS: Record<DocKind, string> = {
  visit_note: "Visit note",
  addendum: "Addendum",
  after_visit_summary: "After visit summary",
  phone_note: "Phone note",
  order_sheet: "Order sheet",
  other: "Other",
};

export const KIND_LABELS: Record<ItemKind, string> = {
  lab: "Lab",
  imaging: "Imaging",
  diagnostic: "Test",
  procedure: "Procedure",
  referral: "Referral",
  follow_up: "Follow-up",
  prescription: "Prescription",
  equipment: "Equipment",
  task: "Task",
};

export const STANDING_LABELS: Record<ItemStanding, string> = {
  open: "To do",
  done_today: "Done today",
  declined: "Declined",
  considered: "Discussed only",
  historical: "Done before",
  cancelled: "Cancelled",
  other_person: "Someone else",
};

export const DECISION_LABELS: Record<DecisionAction, string> = {
  accept: "Accept",
  not_an_order: "Not an order",
  ask: "Ask the clinician",
};

export const TRACKING_LABELS: Record<Tracking, string> = {
  to_do: "To do",
  ordered: "Ordered",
  scheduled: "Scheduled",
  done: "Done",
};
