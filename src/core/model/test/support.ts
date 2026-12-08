// Helpers for the model tests only (tsconfig.json leaves this file out of the product build).
import type { PlannerItem, PlannerModel, PlannerPage, PlannerRequest } from "../types";

export const request = (overrides: Partial<PlannerRequest> = {}): PlannerRequest => ({
  range: { start: "2027-01-01", end: "2027-12-31" },
  templateSet: "standard",
  profile: "a5",
  orientation: "portrait",
  mode: "blank",
  locale: "en",
  weekStart: 1,
  extraPages: { kind: "lined", after: "day", count: 0 },
  leftHanded: false,
  schedule: { startHour: 7, endHour: 21 },
  dailyNoteLink: { enabled: true, vault: "Test Vault", pathFor: (date) => `Daily/${date}.md` },
  ...overrides,
});

export const item = (date: string, text: string, extra: Partial<PlannerItem> = {}): PlannerItem => ({
  date,
  kind: "task",
  text,
  source: { path: "Notes/a.md" },
  ...extra,
});

export const keys = (model: PlannerModel): string[] => model.pages.map((p) => p.key);

export const countByKind = (model: PlannerModel): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const p of model.pages) counts[p.kind] = (counts[p.kind] ?? 0) + 1;
  return counts;
};

export const page = (model: Pick<PlannerModel, "byKey">, key: string): PlannerPage => {
  const found = model.byKey.get(key);
  if (!found) throw new Error(`no page ${key}`);
  return found;
};

export const linkKeys = (model: PlannerModel, key: string): string[] => page(model, key).links.map((l) => l.to);
