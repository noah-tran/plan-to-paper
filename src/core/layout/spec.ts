// The template spec and its loader. A spec is plain data, as in a JSON file; `parseTemplate` checks it
// and every problem it finds names the template id and the field.
import { fillsHeight, parseBlock, type BlockSpec } from "./blocks";
import { CRUMB_NAMES, type HeaderBlock } from "./blocks/header";
import { Reader } from "./reader";
import type { ExtraKind } from "../model/types";
import { ORIENTATIONS, type Orientation } from "../profiles";
import type { PageKind } from "./types";

export const SCHEMA_VERSION = 1;

export const TEMPLATE_KINDS = ["index", "month", "week", "day", "extra"] as const satisfies readonly PageKind[];

export interface ColumnSpec {
  /** Share of the width left after the gaps; the shares of all columns add up to 1. */
  readonly width: number;
  /** Stacked top to bottom. */
  readonly blocks: readonly BlockSpec[];
}

export interface TemplateSpec {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly id: string;
  /** The kind of page the template draws. */
  readonly kind: PageKind;
  /** The page orientations the template is meant for and tested on; a page of another one is refused. */
  readonly orientations: readonly Orientation[];
  readonly header: HeaderBlock;
  readonly columns: readonly ColumnSpec[];
  /** Drawn across the bottom of the page. */
  readonly footer?: BlockSpec;
}

/** The header links a page of each kind has. */
const CRUMBS_BY_KIND: Readonly<Record<PageKind, readonly (typeof CRUMB_NAMES)[number][]>> = {
  index: [],
  month: ["index"],
  week: ["month", "index"],
  day: ["week", "month", "index"],
  extra: ["parent", "index"],
};

/** Blocks that read data only one kind of page has. Every other block can go on any page. */
const BLOCK_KIND: Readonly<Partial<Record<BlockSpec["type"], PageKind>>> = {
  monthGrid: "month",
  weekRows: "week",
  contents: "index",
  schedule: "day",
  dailyNoteLink: "day",
  textExcerpt: "day",
};

/** Column widths may be off by this much from a sum of 1 (decimal rounding in a JSON file). */
const WIDTH_TOLERANCE = 0.01;

/** What a template that does not say gets: portrait only. */
const DEFAULT_ORIENTATIONS: readonly Orientation[] = ["portrait"];

/** The `orientations` field: a non-empty list of orientations without repeats. */
function parseOrientations(root: Reader): Orientation[] {
  const list = root.oneOfList("orientations", ORIENTATIONS);
  if (list.length === 0) root.fail("orientations", `must list at least one of ${ORIENTATIONS.join(", ")}`);
  list.forEach((name, i) => {
    if (list.indexOf(name) !== i) root.fail(`orientations[${i}]`, `must not repeat "${name}"`);
  });
  return list;
}

export function parseTemplate(raw: unknown): TemplateSpec {
  const root = Reader.root(raw, "(unnamed)");
  root.exactly("schemaVersion", SCHEMA_VERSION);
  const id = root.string("id");
  const kind = root.oneOf("kind", TEMPLATE_KINDS);
  const orientations = root.has("orientations") ? parseOrientations(root) : DEFAULT_ORIENTATIONS;

  const headerReader = root.object("header");
  const header = parseBlock(headerReader);
  if (header.type !== "header") return headerReader.fail("type", `must be "header" (got "${header.type}")`);
  header.crumbs.forEach((name, i) => {
    if (!CRUMBS_BY_KIND[kind].includes(name)) {
      root.fail(`header.crumbs[${i}]`, `must be one of ${CRUMBS_BY_KIND[kind].join(", ") || "(none)"} on ${kind} pages (got "${name}")`);
    }
  });

  const checkKind = (block: BlockSpec, field: string): void => {
    const only = BLOCK_KIND[block.type];
    if (only !== undefined && only !== kind) root.fail(`${field}.type`, `"${block.type}" is for ${only} templates, but the kind of this template is "${kind}"`);
  };

  const columns = root.objects("columns").map((column, c): ColumnSpec => {
    const width = column.number("width", 0.05);
    const blocks = column.objects("blocks").map((reader, b) => {
      const block = parseBlock(reader);
      checkKind(block, `columns[${c}].blocks[${b}]`);
      return block;
    });
    column.done();
    return { width, blocks };
  });
  const total = columns.reduce((sum, column) => sum + column.width, 0);
  if (Math.abs(total - 1) > WIDTH_TOLERANCE) root.fail("columns", `must have widths that add up to 1 (got ${Number(total.toFixed(4))})`);

  const footer = root.has("footer") ? parseBlock(root.object("footer")) : undefined;
  if (footer) checkKind(footer, "footer");
  if (footer && fillsHeight(footer)) root.fail("footer", `must have a fixed height, but this ${footer.type} block fills`);
  root.done();
  return { schemaVersion: SCHEMA_VERSION, id, kind, orientations, header, columns, ...(footer ? { footer } : {}) };
}

export type { ExtraKind };

/** The template for each kind of page: what a planner is drawn with. */
export interface TemplateSet {
  readonly id: string;
  readonly index: TemplateSpec;
  readonly month: TemplateSpec;
  readonly week: TemplateSpec;
  readonly day: TemplateSpec;
  readonly extra: Readonly<Record<ExtraKind, TemplateSpec>>;
}
