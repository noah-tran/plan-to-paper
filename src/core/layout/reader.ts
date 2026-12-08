// A small checked reader over untyped template data. Every problem it finds throws a TemplateError that names the
// template id and the field path ("columns[1].blocks[0].rows"), so no validation library is needed.
import { TemplateError } from "./errors";
import { numericPlaceholder, unknownPlaceholders } from "./text";

type Data = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Data => typeof value === "object" && value !== null && !Array.isArray(value);

const describe = (value: unknown): string => (typeof value === "string" ? JSON.stringify(value) : String(value));

/** A whole-number hour, or a numeric placeholder such as "{settings.startHour}" that is resolved when a page is drawn. */
export type HourParam = number | string;

export class Reader {
  private readonly seen = new Set<string>();

  private constructor(
    readonly templateId: string,
    /** Path of this object, "" for the root. */
    readonly path: string,
    private readonly data: Data,
  ) {}

  /** Reader for a template's root object. `fallbackId` names the template when it has no usable `id` yet. */
  static root(raw: unknown, fallbackId: string): Reader {
    const id = isObject(raw) && typeof raw.id === "string" && raw.id !== "" ? raw.id : fallbackId;
    if (!isObject(raw)) throw new TemplateError(id, "(root)", "must be an object");
    return new Reader(id, "", raw);
  }

  field(key: string): string {
    return this.path === "" ? key : `${this.path}.${key}`;
  }

  fail(key: string, problem: string): never {
    throw new TemplateError(this.templateId, this.field(key), problem);
  }

  private take(key: string): unknown {
    this.seen.add(key);
    return this.data[key];
  }

  has(key: string): boolean {
    return this.data[key] !== undefined;
  }

  /** True when the field holds exactly `value`; does not count as reading the field. */
  is(key: string, value: unknown): boolean {
    return this.data[key] === value;
  }

  /** The field must hold exactly the number `expected` (the schema version). */
  exactly(key: string, expected: number): void {
    const value = this.take(key);
    if (value !== expected) this.fail(key, `must be ${expected} (got ${describe(value)})`);
  }

  /** A string that is not scanned for placeholders (ids, enum-like values). */
  string(key: string): string {
    const value = this.take(key);
    return typeof value === "string" && value !== "" ? value : this.fail(key, "must be a non-empty string");
  }

  /** Display text. May hold placeholders; unknown ones are rejected here. Absent is `fallback` when given. */
  text(key: string, fallback?: string): string {
    const value = this.take(key) ?? fallback;
    if (typeof value !== "string") return this.fail(key, "must be a string");
    const unknown = unknownPlaceholders(value)[0];
    return unknown === undefined ? value : this.fail(key, `uses the unknown placeholder {${unknown}}`);
  }

  /** An integer of at least `min`. Absent is `fallback` when given. */
  int(key: string, min: number, fallback?: number): number {
    const value = this.take(key) ?? fallback;
    if (typeof value === "number" && Number.isInteger(value) && value >= min) return value;
    return this.fail(key, min === 1 ? "must be a positive integer" : `must be an integer of at least ${min}`);
  }

  /** An integer from `min` to `max`. Absent is `fallback` when given. */
  intBetween(key: string, min: number, max: number, fallback?: number): number {
    const value = this.take(key) ?? fallback;
    if (typeof value === "number" && Number.isInteger(value) && value >= min && value <= max) return value;
    return this.fail(key, `must be an integer from ${min} to ${max} (got ${describe(value)})`);
  }

  /** A number of at least `min`. Absent is `fallback` when given. */
  number(key: string, min: number, fallback?: number): number {
    const value = this.take(key) ?? fallback;
    if (typeof value === "number" && Number.isFinite(value) && value >= min) return value;
    return this.fail(key, `must be a number of at least ${min}`);
  }

  boolean(key: string, fallback: boolean): boolean {
    const value = this.take(key) ?? fallback;
    return typeof value === "boolean" ? value : this.fail(key, "must be true or false");
  }

  /** One of `values`. Absent is `fallback` when given. */
  oneOf<T extends string>(key: string, values: readonly T[], fallback?: T): T {
    const value = this.take(key) ?? fallback;
    const found = values.find((candidate) => candidate === value);
    return found ?? this.fail(key, `must be one of ${values.join(", ")} (got ${describe(value)})`);
  }

  /** A list whose entries are each one of `values`. */
  oneOfList<T extends string>(key: string, values: readonly T[]): T[] {
    const value = this.take(key);
    if (!Array.isArray(value)) return this.fail(key, "must be a list");
    return value.map((entry, i) => {
      const found = values.find((candidate) => candidate === entry);
      return found ?? this.fail(`${key}[${i}]`, `must be one of ${values.join(", ")} (got ${describe(entry)})`);
    });
  }

  /** An hour from 0 to 24, or a numeric placeholder. */
  hour(key: string): HourParam {
    const value = this.take(key);
    if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 24) return value;
    if (typeof value === "string" && numericPlaceholder(value) !== undefined) return value;
    return this.fail(key, 'must be an integer from 0 to 24 or a placeholder such as "{settings.startHour}"');
  }

  /** A reader for an object-valued field. */
  object(key: string): Reader {
    const value = this.take(key);
    return isObject(value) ? new Reader(this.templateId, this.field(key), value) : this.fail(key, "must be an object");
  }

  /** Readers for the entries of a non-empty list of objects ("columns[0]", "columns[1]", ...). */
  objects(key: string): Reader[] {
    const value = this.take(key);
    if (!Array.isArray(value) || value.length === 0) return this.fail(key, "must be a non-empty list");
    return value.map((entry, i) =>
      isObject(entry) ? new Reader(this.templateId, this.field(`${key}[${i}]`), entry) : this.fail(`${key}[${i}]`, "must be an object"),
    );
  }

  /** Call last: fields nobody read are typos. */
  done(): void {
    for (const key of Object.keys(this.data)) {
      if (!this.seen.has(key)) this.fail(key, "is not a known field");
    }
  }
}
