// `Strings.number`: digits in groups of three with the table's separator, written out (no `Intl`), for the counters of the progress window.
import { describe, expect, it } from "vitest";
import { strings } from ".";

const { number } = strings("en");

describe("Strings.number", () => {
  it("groups the digits of a whole number in threes", () => {
    expect(number(0)).toBe("0");
    expect(number(7)).toBe("7");
    expect(number(999)).toBe("999");
    expect(number(1000)).toBe("1,000");
    expect(number(1204)).toBe("1,204");
    expect(number(3500)).toBe("3,500");
    expect(number(12345)).toBe("12,345");
    expect(number(100000)).toBe("100,000");
    expect(number(1234567)).toBe("1,234,567");
    expect(number(1000000)).toBe("1,000,000");
  });

  it("keeps the sign and the fraction, and groups only the whole part", () => {
    expect(number(-1204)).toBe("-1,204");
    expect(number(-999)).toBe("-999");
    expect(number(1234.5678)).toBe("1,234.5678");
    expect(number(0.12345)).toBe("0.12345");
    expect(number(-0)).toBe("0");
  });

  it("leaves a number that is not finite, or that String writes with an exponent, as String writes it", () => {
    expect(number(Number.NaN)).toBe("NaN");
    expect(number(Number.POSITIVE_INFINITY)).toBe("Infinity");
    expect(number(1e21)).toBe("1e+21");
    expect(number(1e-7)).toBe("1e-7");
  });

  it("writes the same separator whatever the runtime's locale is", () => {
    // Guard of the test itself: a locale-aware formatter gives another separator in this locale.
    expect((1204).toLocaleString("de-DE")).not.toBe("1,204");
    expect(number(1204)).toBe("1,204");
  });
});
