import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Every test starts with the `window` stand-in of test/support/window.ts (the plugin takes its timers from `window`; Node has none).
    setupFiles: ["test/setup.ts"],
    // `vi.stubGlobal` is undone after each test.
    unstubGlobals: true,
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    coverage: {
      reportsDirectory: "coverage",
    },
  },
});
