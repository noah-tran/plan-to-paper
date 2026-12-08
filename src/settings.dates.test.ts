// The date format of the daily notes: which formats are valid, what they write and read, the example that the
// settings tab shows, and the round trip that the vault reader depends on (every day's file name reads back as that day).
import { describe, expect, it } from "vitest";
import { strings } from "./core/i18n";
import { dayNumber, fromDayNumber, type ISODate } from "./core/model/dates";
import { checkDateFormat, DATE_FORMAT_TOKENS, DEFAULT_DATE_FORMAT, formatDate, parseDate, SAMPLE_DAY } from "./settings";

/** Formats that are valid, and the name each gives to Monday 5 January 2026 (the first week of January, small numbers). */
const VALID: readonly (readonly [format: string, name: string])[] = [
  ["YYYY-MM-DD", "2026-01-05"],
  ["YYYY-M-D", "2026-1-5"],
  ["DD.MM.YYYY", "05.01.2026"],
  ["D/M/YYYY", "5/1/2026"],
  ["YYYYMMDD", "20260105"],
  ["YY-MM-DD", "26-01-05"],
  ["YYYY-MM-DD dddd", "2026-01-05 Monday"],
  ["ddd, D MMM YYYY", "Mon, 5 Jan 2026"],
  ["dddd D MMMM YYYY", "Monday 5 January 2026"],
  ["MMMM D, YYYY", "January 5, 2026"],
  ["[Daily] YYYY-MM-DD", "Daily 2026-01-05"],
  ["[Day of YYYY] YYYY-MM-DD", "Day of YYYY 2026-01-05"],
  ["YYYY/MM/YYYY-MM-DD", "2026/01/2026-01-05"],
  ["YYYY/MMMM/DD ddd", "2026/January/05 Mon"],
  ["YYYY-MM-DD YY", "2026-01-05 26"],
];

describe("DATE_FORMAT_TOKENS and the defaults", () => {
  it("lists the supported tokens, and the default format is the core plugin's", () => {
    expect([...DATE_FORMAT_TOKENS].sort()).toEqual(["D", "DD", "M", "MM", "MMM", "MMMM", "YY", "YYYY", "ddd", "dddd"].sort());
    expect(DEFAULT_DATE_FORMAT).toBe("YYYY-MM-DD");
    expect(SAMPLE_DAY).toBe("2026-12-07");
  });
});

describe("formatDate", () => {
  it.each(VALID)("%s writes %s", (format, name) => {
    expect(formatDate(format, "2026-01-05")).toBe(name);
  });

  it("writes the names of months and weekdays that the string table has", () => {
    const text = strings();
    expect(formatDate("YYYY-D MMMM", "2026-12-07")).toBe(`2026-7 ${text.monthName(12, "long")}`);
    expect(formatDate("YYYY-D MMM", "2026-12-07")).toBe(`2026-7 ${text.monthName(12, "short")}`);
    expect(formatDate("YYYY-MM-DD dddd", "2026-12-07")).toBe(`2026-12-07 ${text.weekdayName(1, "long")}`);
    expect(formatDate("YYYY-MM-DD ddd", "2026-12-06")).toBe(`2026-12-06 ${text.weekdayName(0, "short")}`);
    expect(formatDate("YYYY-MM-DD MMMM dddd", "2026-12-07")).toBe("2026-12-07 December Monday");
  });

  it("pads and cuts the year and the numbers", () => {
    expect(formatDate("YYYY-MM-DD", "1000-01-01")).toBe("1000-01-01");
    expect(formatDate("YY-MM-DD", "2009-12-31")).toBe("09-12-31");
    expect(formatDate("YYYY-M-D", "2026-12-31")).toBe("2026-12-31");
    expect(formatDate("D M YYYY", "2026-02-09")).toBe("9 2 2026");
  });

  it("throws for a format that is not valid and for a date that is not a day", () => {
    expect(() => formatDate("HH:mm", "2026-01-05")).toThrow(/Invalid date format "HH:mm"/);
    expect(() => formatDate("YYYY-MM-DD", "2026-02-30")).toThrow(/not an ISO date/);
    expect(() => formatDate("YYYY-MM-DD", "tomorrow")).toThrow(/not an ISO date/);
  });
});

describe("parseDate", () => {
  it.each(VALID)("%s reads %s", (format, name) => {
    expect(parseDate(format, name)).toBe("2026-01-05");
  });

  it("reads a name with a folder in front, and no .md ending", () => {
    expect(parseDate("YYYY/MM/YYYY-MM-DD", "2026/12/2026-12-07")).toBe("2026-12-07");
    expect(parseDate("YYYY/MM/YYYY-MM-DD", "2026/12/2026-12-07.md")).toBeNull();
  });

  it("returns null for text that is not a day of the format", () => {
    expect(parseDate("YYYY-MM-DD", "")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "notes")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "2026-12-07 ")).toBeNull();
    expect(parseDate("YYYY-MM-DD", " 2026-12-07")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "2026-12-07-extra")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "2026-12-7")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "12-07-2026")).toBeNull();
  });

  it("returns null for a day that does not exist", () => {
    expect(parseDate("YYYY-MM-DD", "2026-02-30")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "2027-02-29")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "2026-13-01")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "2026-00-10")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "2026-04-31")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "0999-01-01")).toBeNull(); // before the first year that the date utilities support
    expect(parseDate("YYYY-MM-DD", "2028-02-29")).toBe("2028-02-29");
  });

  it("reads the name only as written: the padding and the case of the format", () => {
    expect(parseDate("YYYY-M-D", "2026-01-05")).toBeNull();
    expect(parseDate("YYYY-MM-DD", "2026-1-5")).toBeNull();
    expect(parseDate("D MMMM YYYY", "7 december 2026")).toBeNull();
    expect(parseDate("D MMMM YYYY", "7 December 2026")).toBe("2026-12-07");
    expect(parseDate("D MMM YYYY", "7 Dec 2026")).toBe("2026-12-07");
  });

  it("returns null when a second reading of the day disagrees with the first", () => {
    // A weekday name that is not the day's weekday.
    expect(parseDate("YYYY-MM-DD dddd", "2026-12-07 Monday")).toBe("2026-12-07");
    expect(parseDate("YYYY-MM-DD dddd", "2026-12-07 Tuesday")).toBeNull();
    expect(parseDate("YYYY-MM-DD ddd", "2026-12-07 Mon")).toBe("2026-12-07");
    expect(parseDate("YYYY-MM-DD ddd", "2026-12-07 Sun")).toBeNull();
    // A month name that is not the month number, and a short year that is not the year.
    expect(parseDate("YYYY-MM-DD MMMM", "2026-12-07 December")).toBe("2026-12-07");
    expect(parseDate("YYYY-MM-DD MMMM", "2026-12-07 November")).toBeNull();
    expect(parseDate("YYYY-MM-DD YY", "2026-12-07 26")).toBe("2026-12-07");
    expect(parseDate("YYYY-MM-DD YY", "2026-12-07 27")).toBeNull();
    // The folder repeats the month, and it must be the same month.
    expect(parseDate("YYYY/MM/YYYY-MM-DD", "2026/11/2026-12-07")).toBeNull();
    expect(parseDate("YYYY/MM/YYYY-MM-DD", "2025/12/2026-12-07")).toBeNull();
  });

  it("reads a two-digit year as 2000 to 2099 (decision: YY is accepted, with that window)", () => {
    expect(parseDate("YY-MM-DD", "26-12-07")).toBe("2026-12-07");
    expect(parseDate("YY-MM-DD", "00-01-01")).toBe("2000-01-01");
    expect(parseDate("YY-MM-DD", "99-12-31")).toBe("2099-12-31");
    // With YYYY in the format as well, the four digits decide and YY must agree.
    expect(parseDate("YYYY YY-MM-DD", "1999 99-12-31")).toBe("1999-12-31");
  });

  it("returns null for a format that is not valid, and never throws", () => {
    expect(parseDate("HH:mm", "10:30")).toBeNull();
    expect(parseDate("", "")).toBeNull();
    expect(parseDate("YYYY-MM", "2026-12")).toBeNull();
    expect(parseDate("[", "[")).toBeNull();
  });

  it("is not fooled by characters that mean something in a regular expression", () => {
    expect(parseDate("[(YYYY)] MM.DD", "(YYYY) 12.07")).toBeNull(); // no year token outside the brackets
    expect(parseDate("[a.b] YYYY-MM-DD", "a.b 2026-12-07")).toBe("2026-12-07");
    expect(parseDate("[a.b] YYYY-MM-DD", "aXb 2026-12-07")).toBeNull();
    expect(parseDate("YYYY+MM+DD", "2026+12+07")).toBe("2026-12-07");
    expect(parseDate("YYYY+MM+DD", "2026-12-07")).toBeNull();
  });
});

/** Formats whose round trip is checked over every day of a century. */
const ROUND_TRIP_FORMATS = VALID.map(([format]) => format).concat([
  "D MMMM YYYY, dddd",
  "[Week of] ddd D MMM YYYY",
  "DD-MM-YYYY",
  "MM/DD/YYYY",
  "YYYY.M.D",
  "dddd/YYYY/MMMM/D",
]);
/** A two-digit year reads as 2000 to 2099, so these hold for those years only. */
const SHORT_YEAR_ONLY = (format: string): boolean => !format.includes("YYYY");

/** About three seconds alone; the whole suite runs files in parallel, so the limit is generous. */
const SLOW = 120_000;

describe("the round trip", () => {
  const first = dayNumber("2000-01-01");
  const last = dayNumber("2099-12-31");

  it("reads back the name of every day from 2000 to 2099, for every valid format", () => {
    expect(new Set(ROUND_TRIP_FORMATS).size).toBe(ROUND_TRIP_FORMATS.length);
    expect(ROUND_TRIP_FORMATS).toHaveLength(21);
    for (const format of ROUND_TRIP_FORMATS) {
      expect(checkDateFormat(format).ok, format).toBe(true);
      const names = new Set<string>();
      for (let n = first; n <= last; n++) {
        const date = fromDayNumber(n);
        const name = formatDate(format, date);
        const back = parseDate(format, name);
        if (back !== date) expect(back, `${format}: ${date} written as "${name}"`).toBe(date);
        names.add(name);
      }
      // A format that identifies the day gives every day a different name, except where it drops the year (YY wraps in 2100).
      expect(names.size, `${format}: every day has its own name`).toBe(last - first + 1);
    }
  }, SLOW);

  it("reads back the days of other centuries, for the formats with a four-digit year", () => {
    const years = [1000, 1582, 1600, 1899, 1900, 2100, 2400, 3000, 9999];
    for (const format of ROUND_TRIP_FORMATS.filter((f) => !SHORT_YEAR_ONLY(f))) {
      for (const year of years) {
        for (let n = dayNumber(`${year}-01-01`); n <= dayNumber(`${year}-12-31`); n += 7) {
          const date = fromDayNumber(n);
          expect(parseDate(format, formatDate(format, date)), `${format}: ${date}`).toBe(date);
        }
        for (const date of [`${year}-12-31`, `${year}-03-01`] as const) {
          expect(parseDate(format, formatDate(format, date)), `${format}: ${date}`).toBe(date);
        }
      }
    }
  });

  it("covers the leap days that the calendar skips and keeps", () => {
    for (const year of [1900, 2000, 2100, 2024]) {
      const hasLeapDay = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
      expect(parseDate("YYYY-MM-DD", `${year}-02-29`), String(year)).toBe(hasLeapDay ? `${year}-02-29` : null);
    }
  });

  it("holds for the subfolder format that the daily notes of many vaults use", () => {
    for (let n = dayNumber("2026-01-01"); n <= dayNumber("2027-12-31"); n++) {
      const date = fromDayNumber(n);
      const name = formatDate("YYYY/MM/YYYY-MM-DD", date);
      expect(name).toBe(`${date.slice(0, 4)}/${date.slice(5, 7)}/${date}`);
      expect(parseDate("YYYY/MM/YYYY-MM-DD", name)).toBe(date);
    }
  });
});

describe("checkDateFormat: valid formats", () => {
  it("gives the note that the sample day (7 December 2026) gets", () => {
    expect(checkDateFormat("YYYY-MM-DD")).toEqual({ ok: true, example: "2026-12-07.md" });
    expect(checkDateFormat("DD.MM.YYYY")).toEqual({ ok: true, example: "07.12.2026.md" });
    expect(checkDateFormat("dddd, D MMMM YYYY")).toEqual({ ok: true, example: "Monday, 7 December 2026.md" });
    expect(checkDateFormat("YYYY/MM/YYYY-MM-DD")).toEqual({ ok: true, example: "2026/12/2026-12-07.md" });
    expect(checkDateFormat("YY-M-D")).toEqual({ ok: true, example: "26-12-7.md" });
  });

  it("puts the folder of the daily notes in front of the example", () => {
    expect(checkDateFormat("YYYY-MM-DD", "Daily")).toEqual({ ok: true, example: "Daily/2026-12-07.md" });
    expect(checkDateFormat("YYYY/MM/YYYY-MM-DD", "Journal/Daily")).toEqual({ ok: true, example: "Journal/Daily/2026/12/2026-12-07.md" });
    expect(checkDateFormat("YYYY-MM-DD", "")).toEqual({ ok: true, example: "2026-12-07.md" });
  });

  it("accepts every valid format of the list above", () => {
    for (const [format] of VALID) expect(checkDateFormat(format).ok, format).toBe(true);
  });
});

describe("checkDateFormat: invalid formats", () => {
  const text = strings();
  const message = (format: string): string => {
    const check = checkDateFormat(format);
    if (check.ok) throw new Error(`"${format}" should not be valid`);
    return check.message;
  };

  it("says which token is not supported, by its text", () => {
    for (const token of ["HH", "mm", "ww", "Q", "Do", "A", "SSS", "dd", "d", "YYYYY", "MMMMM", "DDD", "Z", "x", "X"]) {
      expect(message(`YYYY-MM-DD ${token}`), token).toBe(text.ui("dateFormatUnsupported", { token: `"${token}"`, tokens: DATE_FORMAT_TOKENS.join(", ") }));
      expect(message(`YYYY-MM-DD ${token}`)).toContain(`"${token}"`);
    }
    expect(message("YYYY-MM-DD HH:mm")).toContain('"HH"');
    expect(message("Do MMMM YYYY")).toContain('"Do"');
  });

  it("lists the supported tokens in the message", () => {
    for (const token of DATE_FORMAT_TOKENS) expect(message("HH"), token).toContain(token);
  });

  it("treats letters that are not English as text that must be in brackets", () => {
    expect(message("YYYY年MM月DD日")).toContain('"年"');
    expect(checkDateFormat("YYYY[年]MM[月]DD[日]").ok).toBe(true);
    expect(parseDate("YYYY[年]MM[月]DD[日]", "2026年12月07日")).toBe("2026-12-07");
  });

  it("asks for the year, the month and the day of the month", () => {
    expect(message("MM-DD")).toBe(text.ui("dateFormatNeedsYear"));
    expect(message("YYYY-DD")).toBe(text.ui("dateFormatNeedsMonth"));
    expect(message("YYYY-MM")).toBe(text.ui("dateFormatNeedsDay"));
    expect(message("YYYY-MMMM")).toBe(text.ui("dateFormatNeedsDay"));
    expect(message("dddd")).toBe(text.ui("dateFormatNeedsYear"));
    expect(message("[YYYY-MM-DD]")).toBe(text.ui("dateFormatNeedsYear")); // in brackets it is only text
    // The weekday and the month name do not stand in for a day of the month.
    expect(message("YYYY MMMM dddd")).toBe(text.ui("dateFormatNeedsDay"));
  });

  it("refuses an empty format and one that is too long", () => {
    expect(message("")).toBe(text.ui("dateFormatEmpty"));
    expect(message("   ")).toBe(text.ui("dateFormatEmpty"));
    expect(message(`YYYY-MM-DD${"-".repeat(100)}`)).toBe(text.ui("dateFormatTooLong", { max: 100 }));
    expect(checkDateFormat(`YYYY-MM-DD${"-".repeat(89)}`).ok).toBe(true); // 100 characters
  });

  it("refuses unmatched brackets", () => {
    expect(message("YYYY-MM-DD [note")).toBe(text.ui("dateFormatBrackets"));
    expect(message("YYYY-MM-DD ]")).toBe(text.ui("dateFormatBrackets"));
    expect(message("[YYYY-MM-DD")).toBe(text.ui("dateFormatBrackets"));
  });

  it("refuses M and D next to another number, where the digits cannot be told apart", () => {
    expect(message("YYYYMD")).toBe(text.ui("dateFormatAdjacent", { first: "YYYY", second: "M" }));
    expect(message("YYYY-MD")).toBe(text.ui("dateFormatAdjacent", { first: "M", second: "D" }));
    expect(message("YYYYMMD")).toBe(text.ui("dateFormatAdjacent", { first: "MM", second: "D" }));
    expect(message("DMYYYY")).toBe(text.ui("dateFormatAdjacent", { first: "D", second: "M" }));
    expect(message("YYYYMMD")).toContain("separator");
    expect(checkDateFormat("YYYYMMDD").ok).toBe(true); // all fixed width
    expect(checkDateFormat("YYYY-M-D").ok).toBe(true);
    expect(checkDateFormat("MMMD YYYY").ok).toBe(true); // a name and a number are told apart by their characters
    expect(checkDateFormat("YYYY[M]D-M").ok).toBe(true);
  });

  it("refuses characters that a file name cannot hold, also inside brackets", () => {
    for (const char of ["\\", ":", "*", "?", '"', "<", ">", "|"]) {
      expect(message(`YYYY-MM-DD${char}`), char).toBe(text.ui("dateFormatBadCharacter", { char }));
      expect(message(`YYYY-MM-DD [${char}]`), char).toBe(text.ui("dateFormatBadCharacter", { char }));
    }
    expect(message("YYYY-MM-DD\t")).toContain("cannot be used in a file name");
    expect(message("YYYY:MM:DD")).toContain(":");
  });

  it("refuses parts of the path that are empty, hidden or end in a dot or a space", () => {
    const bad = text.ui("dateFormatBadPart");
    for (const format of ["/YYYY-MM-DD", "YYYY//MM/DD", "YYYY/MM/DD/", ".YYYY-MM-DD", "../YYYY-MM-DD", "YYYY/.MM/DD", "YYYY-MM-DD.", "YYYY/MM./DD", "YYYY-MM-DD "]) {
      expect(message(format), format).toBe(bad);
    }
    expect(checkDateFormat("YYYY.MM.DD").ok).toBe(true); // dots inside a name are fine
  });

  it("shows what the default format would give, so there is always a way out", () => {
    expect(checkDateFormat("HH")).toMatchObject({ ok: false, example: "2026-12-07.md" });
    expect(checkDateFormat("HH", "Daily")).toMatchObject({ ok: false, example: "Daily/2026-12-07.md" });
    expect(checkDateFormat("")).toMatchObject({ ok: false, example: "2026-12-07.md" });
    // That example is itself a valid format's output: the default format writes it.
    expect(formatDate(DEFAULT_DATE_FORMAT, SAMPLE_DAY)).toBe("2026-12-07");
  });
});

describe("formats whose digits cannot be told apart", () => {
  const text = strings();
  const adjacent = (first: string, second: string) => ({ ok: false, message: text.ui("dateFormatAdjacent", { first, second }), example: "2026-12-07.md" });

  it("refuses M or D next to a digit of the literal text, on either side", () => {
    // Both 2026-01-11 and 2026-11-01 would be written 2026-1111 by YYYY-M1D.
    expect(checkDateFormat("YYYY-M1D")).toEqual(adjacent("M", '"1"'));
    expect(checkDateFormat("YYYY-M[1]D")).toEqual(adjacent("M", '"1"'));
    expect(checkDateFormat("YYYY-D1M")).toEqual(adjacent("D", '"1"'));
    expect(checkDateFormat("YYYY/M1D")).toEqual(adjacent("M", '"1"'));
    expect(checkDateFormat("YYYY-1M-D")).toEqual(adjacent('"1"', "M"));
    expect(checkDateFormat("YYYY[0]D-M")).toEqual(adjacent('"0"', "D"));
    expect(checkDateFormat("YYYY-M[]D")).toEqual(adjacent("M", "D"));
    for (const format of ["YYYY-M1D", "YYYY-M[1]D", "YYYY-D1M", "YYYY/M1D"]) {
      expect(checkDateFormat(format).ok, format).toBe(false);
      expect(parseDate(format, "2026-1111"), format).toBeNull();
      expect(() => formatDate(format, "2026-01-11")).toThrow(/Invalid date format/);
    }
  });

  // The two checks of what comes AFTER a one-or-two-digit token. Each has its own test, with a format that no other check
  // catches (the token before it is a separator), so removing either check fails exactly one of them.
  it("refuses M or D followed by a fixed-width number token: YYYY-MDD", () => {
    expect(checkDateFormat("YYYY-MDD")).toEqual(adjacent("M", "DD"));
    expect(checkDateFormat("YYYY-DMM")).toEqual(adjacent("D", "MM"));
  });

  it("refuses M or D followed by literal text that starts with a digit and goes on with a letter: YYYY-MM-D[1x]", () => {
    expect(checkDateFormat("YYYY-MM-D[1x]")).toEqual(adjacent("D", '"1"'));
  });

  it("keeps the formats whose digits are told apart by a separator or a letter", () => {
    for (const format of ["YYYY-M-D", "YYYY[M]D-M", "YYYY-M[x]D", "YYYY.M.D", "M/D/YYYY", "D[d]M[m]YYYY", "YYYY-MM[1]DD", "YYYY[1]-M-D"]) {
      expect(checkDateFormat(format).ok, format).toBe(true);
    }
    expect(parseDate("YYYY[M]D-M", "2026M11-1")).toBe("2026-01-11");
    expect(parseDate("YYYY[M]D-M", "2026M1-11")).toBe("2026-11-01");
    expect(parseDate("YYYY-M-D", "2026-1-11")).toBe("2026-01-11");
    expect(parseDate("YYYY-M-D", "2026-11-1")).toBe("2026-11-01");
  });

  it("refuses a format that is longer than 100 characters, with a message that names the limit", () => {
    const format = `YYYY-MM-DD${"-".repeat(90)}`;
    expect(format).toHaveLength(100);
    expect(checkDateFormat(format).ok).toBe(true);
    const tooLong = `${format}-`;
    const check = checkDateFormat(tooLong);
    expect(check).toMatchObject({ ok: false, message: text.ui("dateFormatTooLong", { max: 100 }) });
    expect(check.ok ? "" : check.message).toContain("100");
    expect(parseDate(tooLong, "2026-12-07")).toBeNull();
  });

  it("reads a name in time in proportion to its length, also in the worst case", () => {
    // A valid format of the longest allowed length with as many one-or-two-digit tokens as fit.
    const worst = `YYYY-${"M-D-".repeat(23)}M-D`;
    expect(worst).toHaveLength(100);
    expect(checkDateFormat(worst).ok).toBe(true);
    const name = formatDate(worst, "2026-11-11");
    const nearlyRight = `${name.slice(0, -1)}x`; // fails at the very end, after everything else matched
    const tooManyDigits = `2026-${"111-".repeat(23)}111`; // a digit too many in every token
    // The refused kind of the report: a 100-character format like this used to take seconds per call.
    const refused = `YYYY-${"M1D-".repeat(23)}M1D`;
    const started = performance.now();
    expect(parseDate(worst, name)).toBe("2026-11-11");
    expect(parseDate(worst, nearlyRight)).toBeNull();
    expect(parseDate(worst, tooManyDigits)).toBeNull();
    expect(parseDate(worst, "9".repeat(299))).toBeNull();
    expect(parseDate(worst, "9".repeat(5000))).toBeNull();
    expect(checkDateFormat(refused).ok).toBe(false);
    expect(parseDate(refused, "2026-1111")).toBeNull();
    expect(performance.now() - started).toBeLessThan(50);
  });
});

/**
 * A small fuzz: random formats made of tokens and literal text, and for each one that is accepted, every day of 2026 and
 * 2028-02-29 must read back as itself, with a different name for every day. Set FUZZ_FORMATS to run more formats (the
 * suite runs a sample).
 */
describe("a fuzz of generated formats", () => {
  const COUNT = Number(process.env.FUZZ_FORMATS ?? 150);
  const PIECES: readonly string[] = [
    ...DATE_FORMAT_TOKENS,
    "YYYY", "MM", "DD", "M", "D", // the number tokens count double: they are where the digits can clash
    "-", "/", " ", ".", "_", ",", "1", "0", "[1]", "[a]", "[M]", "[ ]", "[-1-]", "[x1]", "[]",
  ];
  let seed = 20261207;
  const next = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const days: ISODate[] = [];
  for (let n = dayNumber("2026-01-01"); n <= dayNumber("2026-12-31"); n++) days.push(fromDayNumber(n));
  days.push("2028-02-29");

  it("reads back every day, under a different name each, for every accepted format", () => {
    let accepted = 0;
    let refused = 0;
    const failed: string[] = [];
    for (let i = 0; i < COUNT * 50 && accepted < COUNT; i++) {
      const length = 3 + Math.floor(next() * 7);
      const format = Array.from({ length }, () => PIECES[Math.floor(next() * PIECES.length)]).join("");
      if (!checkDateFormat(format).ok) {
        refused++;
        continue;
      }
      accepted++;
      const names = new Set<string>();
      for (const day of days) {
        const name = formatDate(format, day);
        names.add(name);
        if (parseDate(format, name) !== day) failed.push(`${format}: ${day} written as "${name}" reads as ${String(parseDate(format, name))}`);
      }
      if (names.size !== days.length) failed.push(`${format}: ${days.length - names.size} days share a name`);
    }
    if (process.env.FUZZ_FORMATS) {
      process.stdout.write(`fuzz: ${accepted} accepted formats, ${refused} refused, ${accepted * days.length} days read back, ${failed.length} failures\n`);
    }
    expect(accepted).toBe(COUNT);
    expect(failed.slice(0, 5)).toEqual([]);
  }, SLOW);
});

describe("many formats", () => {
  it("keeps working after more formats than the cache holds", () => {
    for (let i = 0; i < 200; i++) {
      const format = `YYYY-MM-DD [n${i}]`;
      expect(parseDate(format, formatDate(format, "2026-12-07"))).toBe("2026-12-07");
    }
    expect(parseDate("YYYY-MM-DD", "2026-12-07")).toBe("2026-12-07");
  });
});

// A date from the string table's point of view: the vault reader maps daily-note file names to ISO dates with parseDate.
describe("as the vault reader will use it", () => {
  it("maps the file names of a folder to dates, and leaves other notes out", () => {
    const format = "YYYY-MM-DD";
    const names = ["2026-12-05", "2026-12-06", "Shopping list", "2026-12-0", "2026-12-07 draft", "2026-02-30"];
    const dates = names.map((name) => parseDate(format, name)).filter((d): d is ISODate => d !== null);
    expect(dates).toEqual(["2026-12-05", "2026-12-06"]);
  });
});
