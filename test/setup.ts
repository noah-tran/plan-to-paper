// Runs before every test file (`setupFiles` in vitest.config.mts): the plugin takes its timers from `window`, and Node has none, so each
// test starts with the stand-in of test/support/window.ts. A test that needs another `window` (or none) stubs or unstubs it itself.
import { beforeEach } from "vitest";
import { stubWindowTimers } from "./support/window";

beforeEach(stubWindowTimers);
