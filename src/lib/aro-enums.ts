// AUTO-GENERATED – run scripts/generate-aro-enums.ts to refresh
export const EVENT_TYPES = [
  "COURT_HEARING",
  "DEBT_COLLECTION",
  "LETTER_DRAFT",
  "NOTICE_PREPARATION",
  "MEETING",
  "SITE_INSPECTION",
  "FILING",
  "OTHER"
] as const;

export type EventType = typeof EVENT_TYPES[number];

export const MATTER_TYPES = [
  "CRIMINAL",
  "CIVIL",
  "CONVEYANCING",
  "PROPERTY",
  "LABOUR",
  "DEBT_COLLECTION",
  "OTHER"
] as const;

export type MatterType = typeof MATTER_TYPES[number];
