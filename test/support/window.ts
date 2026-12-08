// The plugin runs in Obsidian's window and asks it for its timers (`window.setTimeout`, as Obsidian's guidelines ask). Vitest runs in Node,
// which has no `window`, so a test that reaches that code puts this stand-in in place first: `beforeEach(stubWindowTimers)`.
// The timers call the global ones when they are used, so fake timers and spies installed after this still apply. The stub is removed
// after each test (`unstubGlobals` in vitest.config.mts).
import { vi } from "vitest";

export function stubWindowTimers(): void {
  vi.stubGlobal("window", {
    setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
    clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args),
    devicePixelRatio: 1,
  });
}
