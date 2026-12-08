// The yield of a run: a MessageChannel when there is one, setTimeout(0) when there is not, in order, and closed at the end.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createYield, type Yield } from "./yield";

const opened: Yield[] = [];
const make = (): Yield => {
  const made = createYield();
  opened.push(made);
  return made;
};
afterEach(() => {
  for (const made of opened.splice(0)) made.close(); // an open port would keep Node alive
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A MessageChannel that counts what is made and closed, over the real one. */
function countingChannel() {
  const counts = { made: 0, closed: 0 };
  const Real = MessageChannel;
  class Counting extends Real {
    constructor() {
      super();
      counts.made++;
      const close1 = this.port1.close.bind(this.port1);
      this.port1.close = () => {
        counts.closed++;
        close1();
      };
    }
  }
  vi.stubGlobal("MessageChannel", Counting);
  return counts;
}

describe("createYield with a MessageChannel", () => {
  it("resolves in a later task, not in the same one: what was queued before runs first", async () => {
    const yielder = make();
    const order: string[] = [];
    const waiting = yielder.yieldNow().then(() => order.push("yield"));
    queueMicrotask(() => order.push("microtask"));
    await waiting;
    expect(order).toEqual(["microtask", "yield"]);
  });

  it("resolves every yield, each in its own turn and in the order they were asked for", async () => {
    const yielder = make();
    const order: number[] = [];
    await Promise.all([1, 2, 3].map((n) => yielder.yieldNow().then(() => order.push(n))));
    expect(order).toEqual([1, 2, 3]);
    await yielder.yieldNow(); // and it can be used again after that
  });

  it("makes one channel for the run, however many yields, and closes it with close()", async () => {
    const counts = countingChannel();
    const yielder = make();
    for (let i = 0; i < 5; i++) await yielder.yieldNow();
    expect(counts).toEqual({ made: 1, closed: 0 });
    yielder.close();
    expect(counts).toEqual({ made: 1, closed: 1 });
  });

  it("makes no channel until the first yield (a run that never yields opens nothing)", () => {
    const counts = countingChannel();
    make().close();
    expect(counts.made).toBe(0);
  });

  it("a yield after close() opens no new channel (a closed run leaks nothing)", async () => {
    const counts = countingChannel();
    const yielder = make();
    await yielder.yieldNow();
    yielder.close();
    vi.useFakeTimers();
    const after = yielder.yieldNow();
    vi.advanceTimersByTime(0);
    await after;
    expect(counts.made).toBe(1);
  });

  it("close() lets a yield that is still waiting go, and a yield asked for after it falls back to setTimeout (nothing hangs)", async () => {
    const yielder = make();
    const pending = yielder.yieldNow();
    yielder.close();
    await pending;
    vi.useFakeTimers();
    const after = yielder.yieldNow();
    const done = vi.fn();
    void after.then(done);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    await after;
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("closing twice is harmless", () => {
    const yielder = make();
    void yielder.yieldNow();
    yielder.close();
    expect(() => yielder.close()).not.toThrow();
  });
});

describe("createYield without a MessageChannel (the plain context of the bundle smoke test)", () => {
  it("falls back to setTimeout(0): the yield resolves when the timer fires", async () => {
    vi.stubGlobal("MessageChannel", undefined);
    vi.useFakeTimers();
    const spy = vi.spyOn(globalThis, "setTimeout");
    const yielder = make();
    const done = vi.fn();
    const waiting = yielder.yieldNow().then(done);
    expect(spy).toHaveBeenCalledWith(expect.any(Function), 0);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    await waiting;
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("takes its timer from window, as Obsidian asks, and not from the bare global", async () => {
    vi.stubGlobal("MessageChannel", undefined);
    const windowTimer = vi.fn((callback: () => void, delay: number) => {
      callback();
      return delay;
    });
    vi.stubGlobal("window", { setTimeout: windowTimer, clearTimeout });
    const bare = vi.spyOn(globalThis, "setTimeout");
    await make().yieldNow();
    expect(windowTimer).toHaveBeenCalledWith(expect.any(Function), 0);
    expect(bare).not.toHaveBeenCalled();
    bare.mockRestore();
  });

  it("works one yield after the other, and close() has nothing to close", async () => {
    vi.stubGlobal("MessageChannel", undefined);
    const yielder = make();
    await yielder.yieldNow();
    await yielder.yieldNow();
    expect(() => yielder.close()).not.toThrow();
  });
});
