// The stand-in for fflate's async `unzlib` (src/shims/png-inflate.ts): same results, no worker, callback after the call returns.
import { zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { unzlib, unzlibSync } from "./png-inflate";

type Result = { error: Error | null; data: Uint8Array | null };
const inflate = (input: Uint8Array): Promise<Result> =>
  new Promise((resolve) => unzlib(input, (error, data) => resolve({ error, data })));

describe("png-inflate", () => {
  const original = new Uint8Array(Array.from({ length: 5000 }, (_, i) => (i * 7) % 251));

  it("re-exports the synchronous inflate", () => {
    expect(unzlibSync(zlibSync(original))).toEqual(original);
  });

  it("inflates what zlibSync made, with or without an options argument", async () => {
    const packed = zlibSync(original);
    const plain = await inflate(packed);
    expect(plain.error).toBeNull();
    expect(plain.data).toEqual(original);

    const withOptions = await new Promise<Result>((resolve) => unzlib(packed, {}, (error, data) => resolve({ error, data })));
    expect(withOptions.error).toBeNull();
    expect(withOptions.data).toEqual(original);
  });

  it("calls back after the call has returned, as fflate's does", async () => {
    const order: string[] = [];
    const done = new Promise<void>((resolve) =>
      unzlib(zlibSync(original), () => {
        order.push("callback");
        resolve();
      }),
    );
    order.push("returned");
    await done;
    expect(order).toEqual(["returned", "callback"]);
  });

  it("gives a corrupt input to the callback as an Error, and throws nothing", async () => {
    let thrown: unknown;
    let pending: Promise<Result> | undefined;
    try {
      pending = inflate(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeUndefined();
    const result = await (pending as Promise<Result>);
    expect(result.error).toBeInstanceOf(Error);
    expect(result.data).toBeNull();
  });

  it("returns a function that stops nothing and can be called", () => {
    const stop = unzlib(zlibSync(original), () => undefined);
    expect(typeof stop).toBe("function");
    expect(stop()).toBeUndefined();
  });
});
