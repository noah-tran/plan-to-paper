// The built-in templates, as data. Each file is a template spec; `loadTemplate` checks it.
import { parseTemplate, type ExtraKind, type TemplateSet, type TemplateSpec } from "../layout/spec";
import dayStandard from "./day.standard.json";
import extraDotted from "./extra.dotted.json";
import extraGrid from "./extra.grid.json";
import extraLined from "./extra.lined.json";
import indexStandard from "./index.standard.json";
import monthStandard from "./month.standard.json";
import weekColumns from "./week.columns.json";
import weekStandard from "./week.standard.json";

const BUILT_IN: Readonly<Record<string, unknown>> = {
  "index.standard": indexStandard,
  "month.standard": monthStandard,
  "week.standard": weekStandard,
  "week.columns": weekColumns,
  "day.standard": dayStandard,
  "extra.lined": extraLined,
  "extra.dotted": extraDotted,
  "extra.grid": extraGrid,
};

/** The ids of the built-in templates. */
export const TEMPLATE_IDS: readonly string[] = Object.keys(BUILT_IN);

/** The built-in template with this id, validated. */
export function loadTemplate(id: string): TemplateSpec {
  const raw = BUILT_IN[id];
  if (raw === undefined) throw new Error(`Unknown template "${id}". Built-in templates: ${Object.keys(BUILT_IN).join(", ")}`);
  return parseTemplate(raw);
}

/** The template ids of a set: one for each kind of page, and one for each kind of extra page. */
interface SetIds {
  readonly index: string;
  readonly month: string;
  readonly week: string;
  readonly day: string;
  readonly extra: Readonly<Record<ExtraKind, string>>;
}

const SETS: Readonly<Record<string, SetIds>> = {
  standard: {
    index: "index.standard",
    month: "month.standard",
    week: "week.standard",
    day: "day.standard",
    extra: { lined: "extra.lined", dotted: "extra.dotted", grid: "extra.grid" },
  },
};

/** The ids of the built-in template sets. */
export const BUILT_IN_SET_IDS: readonly string[] = Object.keys(SETS);

/** Template ids that replace the default of a set for a kind of page (the layout variants). */
export type TemplateVariants = Partial<Omit<SetIds, "extra">> & { readonly extra?: Partial<Record<ExtraKind, string>> };

/** The built-in template set with this id, validated. `variants` swaps single templates by id, for example `{ week: "week.columns" }`. */
export function loadTemplateSet(id: string, variants: TemplateVariants = {}): TemplateSet {
  const ids = SETS[id];
  if (ids === undefined) throw new Error(`Unknown template set "${id}". Built-in sets: ${Object.keys(SETS).join(", ")}`);
  const load = (templateId: string, kind: TemplateSpec["kind"]): TemplateSpec => {
    const spec = loadTemplate(templateId);
    if (spec.kind !== kind) throw new Error(`Template "${templateId}" is a ${spec.kind} template and cannot be used for ${kind} pages`);
    return spec;
  };
  return {
    id,
    index: load(variants.index ?? ids.index, "index"),
    month: load(variants.month ?? ids.month, "month"),
    week: load(variants.week ?? ids.week, "week"),
    day: load(variants.day ?? ids.day, "day"),
    extra: {
      lined: load(variants.extra?.lined ?? ids.extra.lined, "extra"),
      dotted: load(variants.extra?.dotted ?? ids.extra.dotted, "extra"),
      grid: load(variants.extra?.grid ?? ids.extra.grid, "extra"),
    },
  };
}
