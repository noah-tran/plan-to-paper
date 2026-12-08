// One run of "create a planner": the order of plan, question, drawing and write, what each answer does, the guard against a
// second run, and the text of the notices. Against the in-memory vault and a stand-in for the drawing: what the drawing
// produces is the business of the PDF tests, and the bundle smoke test runs the real thing end to end.
import { describe, expect, it, vi } from "vitest";
import { failureMessage, Generator, reportOf, type GenerateDeps, type Rendered } from "./generate";
import { request } from "./core/model/test/support";
import type { PlannerRequest } from "./core/model/types";
import type { ConflictChoice, OutputSettings } from "./vault/output";
import type { OverwriteInfo } from "./ui/overwrite-text";
import { memoryVault, recording, type TestVault } from "./vault/test/support";

const WEEK = request({ range: { start: "2026-12-07", end: "2026-12-13" } });
const OUTPUT: OutputSettings = { folder: "Planners", fileNamePattern: "planner-{start}_{end}-{profile}" };
const PATH = "Planners/planner-2026-12-07_2026-12-13-a5.pdf";
const bytes = (label: string): Uint8Array => new TextEncoder().encode(`%PDF ${label}`);
const read = (vault: TestVault, path: string): string | undefined => {
  const found = vault.read(path);
  return found === null ? undefined : new TextDecoder().decode(found);
};

interface Setup {
  readonly vault: TestVault;
  readonly deps: GenerateDeps;
  readonly asked: OverwriteInfo[];
  readonly render: ReturnType<typeof vi.fn<(request: PlannerRequest) => Promise<Rendered>>>;
  readonly read: ReturnType<typeof vi.fn<GenerateDeps["read"]>>;
  readonly ask: ReturnType<typeof vi.fn<(info: OverwriteInfo) => Promise<ConflictChoice>>>;
}
function setup(answer: ConflictChoice = "cancel", pages = 12, vault: TestVault = memoryVault(), around: GenerateDeps["vault"] = vault): Setup {
  const asked: OverwriteInfo[] = [];
  const ask = vi.fn((info: OverwriteInfo) => {
    asked.push(info);
    return Promise.resolve(answer);
  });
  const render = vi.fn<(request: PlannerRequest) => Promise<Rendered>>(() => Promise.resolve({ bytes: bytes("planner"), pages }));
  // These tests are blank runs: reading the vault is a mistake in them.
  const read = vi.fn<GenerateDeps["read"]>(() => Promise.reject(new Error("a blank run must not read the vault")));
  return { vault, deps: { vault: around, ask, render, read }, asked, render, ask, read };
}

describe("Generator.run", () => {
  it("draws and writes a planner for a free name, without asking, and says how many pages and that it made the folder", async () => {
    const { vault, deps, ask, render, read: readVault } = setup();
    const outcome = await new Generator().run(deps, WEEK, OUTPUT);
    expect(outcome).toEqual({ status: "created", path: PATH, pages: 12, extras: ["Created the folder Planners."] });
    expect(ask).not.toHaveBeenCalled();
    expect(readVault).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(1);
    // One argument: a blank run has no content.
    expect(render.mock.calls[0]).toHaveLength(1);
    expect(render).toHaveBeenCalledWith(WEEK);
    expect(read(vault, PATH)).toBe("%PDF planner");
  });

  it("says nothing about folders when the output folder was there", async () => {
    const vault = memoryVault();
    vault.seed("Planners/other.pdf", "x");
    const { deps } = setup("cancel", 12, vault);
    expect(await new Generator().run(deps, WEEK, OUTPUT)).toEqual({ status: "created", path: PATH, pages: 12, extras: [] });
  });

  it("names the file by the kind of the range: a whole week, and a range that is not one", async () => {
    const pattern = { folder: "", fileNamePattern: "{kind}-{start}" };
    const week = setup();
    expect(await new Generator().run(week.deps, WEEK, pattern)).toMatchObject({ path: "week-2026-12-07.pdf" });
    const other = setup();
    expect(await new Generator().run(other.deps, request({ range: { start: "2026-12-08", end: "2026-12-13" } }), pattern)).toMatchObject({ path: "custom-2026-12-08.pdf" });
    const year = setup();
    expect(await new Generator().run(year.deps, request({ range: { start: "2027-01-01", end: "2027-12-31" } }), pattern)).toMatchObject({ path: "year-2027-01-01.pdf" });
    const sunday = setup();
    expect(await new Generator().run(sunday.deps, request({ range: { start: "2026-12-06", end: "2026-12-12" }, weekStart: 0 }), pattern)).toMatchObject({ path: "week-2026-12-06.pdf" });
  });

  it("uses the profile and the orientation of the request in the name", async () => {
    const { deps } = setup();
    const outcome = await new Generator().run(deps, request({ profile: "eink-10in-3x4", orientation: "landscape" }), { folder: "", fileNamePattern: "{profile}-{orientation}" });
    expect(outcome).toMatchObject({ path: "eink-10in-3x4-landscape.pdf" });
  });

  describe("when the file is already there", () => {
    const withExisting = (answer: ConflictChoice) => {
      const vault = memoryVault();
      vault.seed(PATH, "%PDF old", new Date(2026, 11, 4, 9, 5).getTime());
      return { ...setup(answer, 12, vault), vault };
    };

    it("asks first, with the path, the date and the Keep both name, and draws nothing until the answer", async () => {
      const { deps, ask, render, asked, vault } = withExisting("cancel");
      ask.mockImplementationOnce((info) => {
        asked.push(info);
        // The question is asked before the drawing starts and before anything is written.
        expect(render).not.toHaveBeenCalled();
        expect(read(vault, PATH)).toBe("%PDF old");
        return Promise.resolve("cancel");
      });
      await new Generator().run(deps, WEEK, OUTPUT);
      expect(asked).toEqual([{ path: PATH, mtime: new Date(2026, 11, 4, 9, 5).getTime(), keepBothPath: "Planners/planner-2026-12-07_2026-12-13-a5 (2).pdf" }]);
    });

    it("Cancel: nothing is drawn or written, and the outcome is cancelled", async () => {
      const { deps, render, vault } = withExisting("cancel");
      const before = vault.snapshot();
      expect(await new Generator().run(deps, WEEK, OUTPUT)).toEqual({ status: "cancelled" });
      expect(render).not.toHaveBeenCalled();
      expect(vault.snapshot()).toEqual(before);
    });

    it("Replace: the file gets the new bytes, at the same path", async () => {
      const { deps, vault } = withExisting("replace");
      expect(await new Generator().run(deps, WEEK, OUTPUT)).toEqual({ status: "created", path: PATH, pages: 12, extras: [] });
      expect(read(vault, PATH)).toBe("%PDF planner");
    });

    it("Keep both: the old file is kept and the new one gets the next name", async () => {
      const { deps, vault } = withExisting("keepBoth");
      const outcome = await new Generator().run(deps, WEEK, OUTPUT);
      expect(outcome).toEqual({ status: "created", path: "Planners/planner-2026-12-07_2026-12-13-a5 (2).pdf", pages: 12, extras: [] });
      expect(read(vault, PATH)).toBe("%PDF old");
      expect(read(vault, "Planners/planner-2026-12-07_2026-12-13-a5 (2).pdf")).toBe("%PDF planner");
    });

    it("says so when the file changed while the planner was drawn: the new one is kept apart", async () => {
      const { deps, vault, render } = withExisting("replace");
      render.mockImplementationOnce(() => {
        vault.seed(PATH, "%PDF synced in", new Date(2026, 11, 5).getTime());
        return Promise.resolve({ bytes: bytes("planner"), pages: 12 });
      });
      const outcome = await new Generator().run(deps, WEEK, OUTPUT);
      expect(outcome).toMatchObject({ status: "created", path: "Planners/planner-2026-12-07_2026-12-13-a5 (2).pdf" });
      expect(outcome.status === "created" && outcome.extras.join(" ")).toContain("changed while the planner was drawn");
      expect(read(vault, PATH)).toBe("%PDF synced in");
    });
  });

  describe("failures are outcomes, and never leave the generator stuck", () => {
    it("a path that cannot be used (a file where the folder must be): fails before anything is drawn, with the message", async () => {
      const vault = memoryVault();
      vault.seed("Planners", "I am a file");
      const { deps, render } = setup("cancel", 12, vault);
      const generator = new Generator();
      const outcome = await generator.run(deps, WEEK, OUTPUT);
      expect(outcome).toEqual({ status: "failed", message: "Cannot create the folder Planners: a file with that name exists. Choose another output folder." });
      expect(render).not.toHaveBeenCalled();
      expect(generator.busy).toBe(false);
    });

    it("the drawing fails: nothing is written, and the message is the error's", async () => {
      const { deps, render, vault } = setup();
      render.mockRejectedValueOnce(new Error("font missing"));
      const generator = new Generator();
      expect(await generator.run(deps, WEEK, OUTPUT)).toEqual({ status: "failed", message: "font missing" });
      expect(vault.snapshot().size).toBe(0);
      expect(generator.busy).toBe(false);
    });

    it("the drawing runs out of memory (a RangeError): it gets the memory advice, nothing written", async () => {
      const { deps, render, vault } = setup();
      render.mockRejectedValueOnce(new RangeError("Array buffer allocation failed"));
      expect(await new Generator().run(deps, WEEK, OUTPUT)).toEqual({
        status: "failed",
        message: "The planner is too large for this device. Try a shorter range or fewer extra pages.",
      });
      expect(vault.snapshot().size).toBe(0);
    });

    it("the write fails (a full disk): the system's message, and the folder that was made is named", async () => {
      const vault = memoryVault();
      const wrapped = recording(vault, { createBinary: "ENOSPC: no space left on device" });
      const { deps } = setup("cancel", 12, vault, wrapped.vault);
      const outcome = await new Generator().run(deps, WEEK, OUTPUT);
      expect(outcome.status).toBe("failed");
      const message = outcome.status === "failed" ? outcome.message : "";
      expect(message).toContain("ENOSPC: no space left on device");
      expect(message).toContain("The folder Planners was created before the failure and was left in place.");
      expect(read(vault, PATH)).toBeUndefined();
    });

    it("something that is not an Error is turned into a message", async () => {
      const { deps, render } = setup();
      render.mockRejectedValueOnce("plain text");
      expect(await new Generator().run(deps, WEEK, OUTPUT)).toEqual({ status: "failed", message: "plain text" });
    });

    it("the question itself fails: that is a failure too", async () => {
      const vault = memoryVault();
      vault.seed(PATH, "x");
      const { deps, ask } = setup("cancel", 12, vault);
      ask.mockRejectedValueOnce(new Error("dialog broke"));
      expect(await new Generator().run(deps, WEEK, OUTPUT)).toEqual({ status: "failed", message: "dialog broke" });
    });

    it("failureMessage only calls a RangeError too large", () => {
      expect(failureMessage(new RangeError("x"))).toContain("too large");
      expect(failureMessage(new TypeError("x"))).toBe("x");
    });
  });

  describe("one run at a time", () => {
    it("refuses a second run while the first is waiting for the answer to the overwrite question, and starts nothing", async () => {
      const vault = memoryVault();
      vault.seed(PATH, "%PDF old");
      const { deps, ask, render } = setup("cancel", 12, vault);
      let answer: (choice: ConflictChoice) => void = () => undefined;
      ask.mockImplementation(() => new Promise<ConflictChoice>((resolve) => (answer = resolve)));
      const generator = new Generator();
      const first = generator.run(deps, WEEK, OUTPUT);
      await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
      expect(generator.busy).toBe(true);
      expect(await generator.run(deps, WEEK, OUTPUT)).toEqual({ status: "busy" });
      expect(ask).toHaveBeenCalledTimes(1);
      expect(render).not.toHaveBeenCalled();
      answer("replace");
      expect(await first).toMatchObject({ status: "created" });
      expect(render).toHaveBeenCalledTimes(1);
      expect(generator.busy).toBe(false);
    });

    it("refuses a second run while the first is drawing, and accepts one after it ends", async () => {
      const { deps, render } = setup();
      let finish: (value: Rendered) => void = () => undefined;
      render.mockImplementationOnce(() => new Promise<Rendered>((resolve) => (finish = resolve)));
      const generator = new Generator();
      const first = generator.run(deps, WEEK, OUTPUT);
      await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
      expect(await generator.run(deps, WEEK, OUTPUT)).toEqual({ status: "busy" });
      finish({ bytes: bytes("planner"), pages: 12 });
      expect(await first).toMatchObject({ status: "created" });
      expect(generator.busy).toBe(false);
      const again = await generator.run(deps, request({ range: { start: "2026-12-14", end: "2026-12-20" } }), OUTPUT);
      expect(again).toMatchObject({ status: "created", path: "Planners/planner-2026-12-14_2026-12-20-a5.pdf" });
      expect(render).toHaveBeenCalledTimes(2);
    });

    it("is free again after a cancel and after a failure", async () => {
      const vault = memoryVault();
      vault.seed(PATH, "x");
      const { deps, render } = setup("cancel", 12, vault);
      const generator = new Generator();
      expect(await generator.run(deps, WEEK, OUTPUT)).toEqual({ status: "cancelled" });
      expect(generator.busy).toBe(false);
      render.mockRejectedValueOnce(new Error("no"));
      const other = request({ range: { start: "2026-12-14", end: "2026-12-20" } });
      expect(await generator.run(deps, other, OUTPUT)).toMatchObject({ status: "failed" });
      expect(generator.busy).toBe(false);
      expect(await generator.run(deps, other, OUTPUT)).toMatchObject({ status: "created" });
    });

    it("does not share its guard between generators", async () => {
      const { deps, render } = setup();
      let finish: (value: Rendered) => void = () => undefined;
      render.mockImplementationOnce(() => new Promise<Rendered>((resolve) => (finish = resolve)));
      const a = new Generator();
      const first = a.run(deps, WEEK, OUTPUT);
      await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
      expect(new Generator().busy).toBe(false);
      finish({ bytes: bytes("planner"), pages: 1 });
      await first;
    });
  });
});

describe("reportOf", () => {
  it("says how many pages and offers the file to open", () => {
    expect(reportOf({ status: "created", path: PATH, pages: 431, extras: [] }, false)).toEqual({ message: "Planner created: 431 pages.", openPath: PATH });
  });

  it("adds what the write said, and, for a quick command without saved choices, that the defaults were used", () => {
    const outcome = { status: "created", path: PATH, pages: 10, extras: ["Created the folder Planners."] } as const;
    expect(reportOf(outcome, true).message).toBe("Planner created: 10 pages. Created the folder Planners. No choices were saved yet, so the default settings were used.");
    expect(reportOf(outcome, false).message).toBe("Planner created: 10 pages. Created the folder Planners.");
  });

  it("does not offer to open anything after a cancel, a failure or a refusal", () => {
    expect(reportOf({ status: "cancelled" }, false)).toEqual({ message: "Planner not created (cancelled)." });
    expect(reportOf({ status: "failed", message: "disk full" }, true)).toEqual({ message: "Could not create the planner: disk full" });
    expect(reportOf({ status: "busy" }, false)).toEqual({ message: "A planner is already being created." });
  });
});
