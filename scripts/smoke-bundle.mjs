// Smoke test for the built plugin bundle (run `npm run build` first, then `npm run test:bundle`).
//
// Unit tests run PDFKit's Node build; the plugin ships PDFKit's browser build inside main.js. This script
// loads the real main.js in a V8 context that has no Node globals (no process, Buffer, global, setImmediate,
// __dirname, no real require), with a stub "obsidian" module, loads the settings (nothing is written back), checks that
// the commands, the ribbon icon and the settings tab are registered, and then runs the plugin end to end:
//   1. the quick command "Create planner for this week" with no saved choices (defaults), reading the PDF that the plugin
//      hands to vault.createBinary back with pdf.js (the engine behind Obsidian's PDF viewer);
//   2. the same command again: the file is in the way, the overwrite dialog opens (a stub that dismisses it) and the run is cancelled;
//   3. the create dialog: opened with "Create planner…", its controls driven through the stub (range, page size, extra pages), Generate
//      pressed; the choices are saved as the last used ones and the planner has the pages that the choices call for;
//   4. the quick command again: it uses the choices that were just saved (page size, extra pages) with this week as the range;
//   5. a prefilled planner: a plugin whose data.json says that the last used mode is "prefilled" runs the quick command over a vault with one
//      daily note (a task and an excerpt under its Notes heading, listed through the stubs of vault.getMarkdownFiles, vault.cachedRead and
//      metadataCache.getFileCache). The notice says what was placed and the PDF holds the text of the task and of the excerpt. The runs of
//      steps 1 to 4 were blank: none of them read a note.
//   6. the create dialog with Mode = Prefilled: the Daily-note folder and Date format rows appear, the warning for a vault with no daily note
//      (in the vault root) shows and goes when the folder is typed, the count says "Found 1 daily note in range.", the privacy line shows;
//      Generate saves the folder as the setting and the mode as a last used choice, the reader looks in that folder, and the PDF holds the
//      task and the link to the daily note in it.
//   7. cancel from the progress window: the create dialog with a year and 10 extra pages after every day (a run of many seconds), Generate
//      pressed, the progress window ("Creating planner") opens by itself about 500 ms later, its Cancel button is pressed; the run ends
//      within a second with the cancelled notice, nothing written, the window closed. The context has no MessageChannel, so this also
//      runs the yields of the bundle through the setTimeout fallback.
//   8. the preview strip: the create dialog shows a placeholder for each kind of page at once (Contents, Month, Week, Day), and
//      about 300 ms later the strip gives way to the short note, because this context has no pdf.js (the stub has no loadPdfJs, as an old
//      app would not): the strip is hidden, the note is shown, and Generate still makes the planner. The switch is remembered (saved in the
//      settings) and turning it off and on again tries again.
// Every step awaits the promise of the command or of the Generate button (step 7 polls for the progress window, which opens on a timer).
//
// Usage: node scripts/smoke-bundle.mjs [path/to/main.js]   (default: main.js)
// Exit code 0 when every check passes. The vm context is a stand-in for the WebView, not the same thing.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const bundle = process.argv[2] ?? "main.js";
const VAULT_NAME = "Planner Vault Ünï";

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${message}`);
  if (!ok) failures++;
};

// A stub of the parts of the Obsidian API that the plugin touches.
const commands = {};
const ribbon = [];
const notices = [];
const written = [];
const folders = [];
const savedData = [];
const settingTabs = [];
const requested = [];
const opened = [];
class TFile {
  constructor(path) {
    this.path = path;
    this.stat = { mtime: Date.now() };
  }
}
class TFolder {
  constructor(path) {
    this.path = path;
  }
}
// The part of the vault that the output writer uses: a map of what exists, like Obsidian's file index.
const entries = new Map();
// The notes of the vault, for the reader (step 5): the calls that the reader makes of the public API, counted.
const noteCalls = { list: 0, read: 0, cache: 0 };
const noteFile = { path: "", basename: "" };
const NOTE_TEXT = "- [ ] Smoke task for the week\n\n## Notes\nSmoke excerpt line\n";
const at = (line) => ({ start: { line, col: 0, offset: 0 }, end: { line, col: 0, offset: 0 } });
const vault = {
  getName: () => VAULT_NAME,
  getMarkdownFiles: () => {
    noteCalls.list++;
    return noteFile.path === "" ? [] : [noteFile];
  },
  cachedRead: async (file) => {
    noteCalls.read++;
    if (file !== noteFile) throw new Error("not a note of this vault");
    return NOTE_TEXT;
  },
  getAbstractFileByPath: (path) => entries.get(path) ?? null,
  createFolder: async (path) => {
    if (entries.has(path)) throw new Error("Folder already exists.");
    folders.push(path);
    entries.set(path, new TFolder(path));
    return entries.get(path);
  },
  createBinary: async (path, data) => {
    if (entries.has(path)) throw new Error("File already exists.");
    written.push({ path, data });
    entries.set(path, new TFile(path));
    return entries.get(path);
  },
  modifyBinary: async (file, data) => void written.push({ path: file.path, data }),
  // The file system, which the writer asks when the index does not list a path (it lists everything here).
  adapter: {
    exists: async (path) => entries.has(path),
    stat: async (path) => (entries.has(path) ? { type: entries.get(path) instanceof TFolder ? "folder" : "file", mtime: 1, ctime: 1, size: 1 } : null),
    writeBinary: async (path, data) => void written.push({ path, data }),
  },
};

// The dialogs. `open()` runs `onOpen()`; the overwrite confirmation is dismissed as soon as it is open (like pressing Escape: its
// buttons are never clicked), the create dialog stays open and its controls are driven by the script, and so does the progress window
// (a run closes it itself, or the script presses its Cancel). A dialog tells them apart by its title. The progress window is kept apart
// (`progressWindows`, with its own rows and lines): it opens in the middle of a run and must not disturb the create dialog's.
const dialogs = [];
const progressWindows = [];
const rows = []; // the rows (Setting) of the create dialog that is open
const lines = []; // the lines of text (div elements) that the create dialog that is open added under its rows
const CREATE_TITLE = "Create planner";
const PROGRESS_TITLE = "Creating planner";
const fakeElement = (tag = "div") => {
  const element = {
    tag,
    className: "",
    textContent: "",
    hidden: false,
    children: [],
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    append(...nodes) {
      this.children.push(...nodes);
    },
    empty() {
      this.children.length = 0;
    },
    // Obsidian's helpers: make an element, add it as the last child and return it.
    createEl(childTag, info = {}) {
      const child = fakeElement(childTag);
      child.className = Array.isArray(info.cls) ? info.cls.join(" ") : (info.cls ?? "");
      child.textContent = info.text ?? "";
      child.parent = this;
      this.children.push(child);
      return child;
    },
    // Obsidian's helper: takes the element off its parent.
    detach() {
      const siblings = this.parent?.children; // in place: the dialog's children are the shared `lines`
      if (siblings?.includes(this)) siblings.splice(siblings.indexOf(this), 1);
      this.parent = undefined;
    },
    createDiv(info) {
      return this.createEl("div", info);
    },
  };
  return element;
};
const component = (extra = {}) => {
  const control = {
    options: [],
    value: undefined,
    disabled: false,
    handler: () => undefined,
    inputEl: { type: "", setAttribute() {} },
    addOption(value) {
      this.options.push(value);
      return this;
    },
    setValue(value) {
      this.value = value;
      return this;
    },
    getValue() {
      return this.value;
    },
    onChange(handler) {
      this.handler = handler;
      return this;
    },
    setPlaceholder(placeholder) {
      this.placeholder = placeholder;
      return this;
    },
    setButtonText(label) {
      this.label = label;
      return this;
    },
    setCta() {
      return this;
    },
    setWarning() {
      return this;
    },
    setDisabled(disabled) {
      this.disabled = disabled;
      return this;
    },
    onClick(handler) {
      this.handler = handler;
      return this;
    },
    ...extra,
  };
  return control;
};
const obsidian = {
  TFile,
  TFolder,
  Modal: class {
    constructor(app) {
      this.app = app;
      this.titleEl = {};
      // The children of the dialog are the shared `lines`; `empty()` leaves them (the dialog's rows are kept for the checks after closing).
      this.contentEl = Object.assign(fakeElement(), { ownerDocument: { createElement: fakeElement }, children: lines, empty() {} });
    }
    open() {
      const kept = { rows: rows.slice(), lines: lines.slice() };
      rows.length = 0;
      lines.length = 0;
      this.onOpen();
      if (this.titleEl.textContent === PROGRESS_TITLE) {
        // The progress window stays open until the run or the script closes it; the rows of the dialog that is open are put back.
        this.rows = rows.slice();
        this.lines = lines.slice();
        rows.splice(0, rows.length, ...kept.rows);
        lines.splice(0, lines.length, ...kept.lines);
        progressWindows.push(this);
        return;
      }
      dialogs.push(this);
      if (this.titleEl.textContent !== CREATE_TITLE) this.close();
    }
    close() {
      // Stub-only bookkeeping (the real Modal has no such field; a name of the plugin's own modal classes must not be reused here).
      this.stubClosed = true;
      this.onClose();
    }
  },
  PluginSettingTab: class {
    constructor(app, plugin) {
      this.app = app;
      this.plugin = plugin;
    }
  },
  Setting: class {
    constructor() {
      this.name = "";
      this.settingEl = { className: "" };
      this.controls = [];
      rows.push(this);
    }
    setName(name) {
      this.name = name;
      return this;
    }
    setDesc() {
      return this;
    }
    addDropdown(callback) {
      const control = component();
      this.controls.push(control);
      callback(control);
      return this;
    }
    addText(callback) {
      const control = component();
      this.controls.push(control);
      callback(control);
      return this;
    }
    addToggle(callback) {
      const control = component();
      this.controls.push(control);
      callback(control);
      return this;
    }
    addButton(callback) {
      const control = component();
      this.controls.push(control);
      callback(control);
      return this;
    }
  },
  Plugin: class {
    constructor() {
      this.app = {
        vault,
        // The cache of the note: its list items (with the task character) and its headings, lines counted from 0.
        metadataCache: {
          getFileCache: (file) => {
            noteCalls.cache++;
            if (file !== noteFile) return null;
            return { listItems: [{ task: " ", parent: -1, position: at(0) }], headings: [{ heading: "Notes", level: 2, position: at(2) }], sections: [] };
          },
        },
        workspace: { getLeaf: () => ({ openFile: async (file) => void opened.push(file.path) }) },
      };
    }
    addCommand(command) {
      commands[command.id] = command;
    }
    addRibbonIcon(icon, title, callback) {
      ribbon.push({ icon, title, callback });
    }
    addSettingTab(tab) {
      settingTabs.push(tab);
    }
    // No data.json yet: loadData() gives null, like Obsidian does on the first run.
    async loadData() {
      return null;
    }
    async saveData(data) {
      savedData.push(structuredClone(data));
    }
  },
  Notice: class {
    constructor(message, duration) {
      this.message = message;
      this.duration = duration;
      this.hidden = false;
      notices.push(this);
    }
    hide() {
      this.hidden = true;
    }
  },
};

// `createFragment` is a global that Obsidian provides: a fragment with `createSpan` and `createEl`, here recording what is put in it.
const createFragment = (callback) => {
  const fragment = {
    spans: [],
    buttons: [],
    createSpan({ text }) {
      this.spans.push(text);
    },
    createEl(tag, { text, cls }) {
      const button = { tag, text, cls, listeners: {} };
      this.buttons.push(button);
      return { addEventListener: (type, handler) => void (button.listeners[type] = handler) };
    },
  };
  callback?.(fragment);
  return fragment;
};
const textOf = (notice) => (typeof notice.message === "string" ? notice.message : notice.message.spans.join(" "));

// Only APIs that a WebView has as well. Nothing from Node, and require() answers for "obsidian" only.
const sandbox = {
  module: { exports: {} },
  console,
  queueMicrotask,
  performance, // the reader's clock (a WebView has it)
  setTimeout,
  clearTimeout,
  atob,
  btoa,
  URL,
  TextDecoder,
  createFragment,
  require: (id) => {
    requested.push(id);
    if (id === "obsidian") return obsidian;
    throw new Error(`require("${id}") is not available in the plugin runtime`);
  },
};
sandbox.exports = sandbox.module.exports;
vm.createContext(sandbox);
// In Obsidian `window` is the global object, and the plugin takes its timers from it (`window.setTimeout`).
vm.runInContext("globalThis.window = globalThis; globalThis.devicePixelRatio = 1;", sandbox);
// Typed arrays made in this realm are not instances of the context's Uint8Array; give the plugin the context's own.
const ContextUint8Array = vm.runInContext("Uint8Array", sandbox);
const encoder = new TextEncoder();
sandbox.TextEncoder = class {
  encode(text = "") {
    return new ContextUint8Array(encoder.encode(text));
  }
};

const missing = vm.runInContext(
  "['process','Buffer','global','setImmediate','__dirname','__filename'].filter((n) => eval('typeof ' + n) !== 'undefined')",
  sandbox,
);
check(missing.length === 0, `no Node globals in the plugin context (found: ${missing.join(", ") || "none"})`);

let started = performance.now();
vm.runInContext(readFileSync(bundle, "utf8"), sandbox, { filename: bundle });
const plugin = new sandbox.module.exports.default();
await plugin.onload();
console.log(`load + onload: ${(performance.now() - started).toFixed(1)} ms`);
const NAMES = {
  "create-planner": "Create planner…",
  "create-planner-this-week": "Create planner for this week",
  "create-planner-next-week": "Create planner for next week",
};
for (const [id, name] of Object.entries(NAMES)) check(commands[id]?.name === name, `command "${id}" is registered, named "${name}" by the string table`);
check(Object.keys(commands).length === 3, `no other command (got ${Object.keys(commands).join(", ")})`);
check(ribbon.length === 1 && ribbon[0].title === "Create planner…", "the ribbon icon is registered");
check(settingTabs.length === 1, "the settings tab is registered");
check(plugin.settings?.output?.folder === "Planners" && plugin.settings?.page?.profile === "a5", "no stored data: the settings are the defaults");
check(plugin.settings?.lastUsed === undefined, "no stored data: no last used choices");
check(savedData.length === 0, "loading the settings writes nothing");
// Each module of the bundle that imports "obsidian" (main.ts, the dialogs) requires it once, so it may be asked for more than once.
check(requested.length > 0 && requested.every((id) => id === "obsidian"), `only "obsidian" was required while loading (got ${JSON.stringify(requested)})`);

// ---------------------------------------------------------------------------------------------------------------------
// Dates, worked out here and not by the plugin: a Monday-start week, and the page count of a planner for a range.
const pad = (n) => String(n).padStart(2, "0");
const iso = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const DAY = 86_400_000;
const now = new Date();
const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
const mondayOf = (ms) => ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY;
const thisMonday = mondayOf(todayMs);
const thisWeek = { start: iso(thisMonday), end: iso(thisMonday + 6 * DAY) };
const nextMonthFirst = Date.UTC(now.getFullYear(), now.getMonth() + 1, 1);
const nextMonthLast = Date.UTC(now.getFullYear(), now.getMonth() + 2, 0);
const nextMonth = { start: iso(nextMonthFirst), end: iso(nextMonthLast) };
/** Pages of a Monday-week planner: contents, months, weeks, days, and `extra` pages after each week (or day). */
function pagesOf(range, extra = 0, after = "week") {
  const first = Date.parse(`${range.start}T00:00:00Z`);
  const last = Date.parse(`${range.end}T00:00:00Z`);
  const days = (last - first) / DAY + 1;
  const weeks = Math.floor((last - mondayOf(first)) / (7 * DAY)) + 1;
  const a = new Date(first);
  const b = new Date(last);
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1;
  return 1 + months + weeks + days + extra * (after === "week" ? weeks : days);
}
const countOf = (notice) => Number(/^Planner created: (\d+) pages\./.exec(textOf(notice))?.[1]);

/** Reads a PDF that the plugin wrote: its page count, info, text of the pages, links and raw text. */
async function readWritten(entry) {
  const bytes = new Uint8Array(entry.data); // a copy in this realm
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  const pdf = await task.promise;
  const meta = await pdf.getMetadata();
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const lines = (await page.getTextContent()).items.map((item) => item.str).filter((str) => str !== "");
    const links = (await page.getAnnotations()).filter((a) => a.subtype === "Link");
    pages.push({ lines, links, width: page.view[2] });
  }
  return { pdf, task, meta, pages, raw: Buffer.from(bytes).toString("latin1"), size: bytes.byteLength };
}

// ---------------------------------------------------------------------------------------------------------------------
// 1. The quick command, with no saved choices.
started = performance.now();
await commands["create-planner-this-week"].callback(); // returns the run's promise: it ends with the notice
console.log(`quick command: ${(performance.now() - started).toFixed(1)} ms; notices: ${JSON.stringify(notices.map(textOf))}`);
const expectedName = `Planners/planner-${thisWeek.start}_${thisWeek.end}-a5.pdf`;
const expectedPages = pagesOf(thisWeek);
check(notices.length === 1, "the quick command ends with one notice");
check(countOf(notices[0]) === expectedPages, `the notice says "Planner created: ${expectedPages} pages." (got ${JSON.stringify(textOf(notices[0]))})`);
check(textOf(notices[0]).includes("Created the folder Planners."), "the notice says that the output folder was created");
check(textOf(notices[0]).endsWith("No choices were saved yet, so the default settings were used."), "the notice says that the defaults were used");
check(notices[0].message.buttons?.length === 1 && notices[0].message.buttons[0].text === "Open", "the notice has an Open button");
check(folders.length === 1 && folders[0] === "Planners", "the missing output folder was created, once");
check(written.length === 1 && written[0].path === expectedName, `one file was written, named from the pattern of the settings: ${expectedName} (got ${written.map((w) => w.path)})`);
check(opened.length === 0, "nothing was opened before the user pressed Open");
check(savedData.length === 0 && plugin.settings.lastUsed === undefined, "a quick command saves nothing");
check(requested.every((id) => id === "obsidian"), `only "obsidian" was required while running (got ${JSON.stringify(requested)})`);
if (written.length !== 1) {
  console.log("cannot read the PDF back");
  process.exit(1);
}

// Open: the button opens the file and dismisses the notice.
notices[0].message.buttons[0].listeners.click();
check(opened.length === 1 && opened[0] === expectedName && notices[0].hidden, "Open opens the new file and dismisses the notice");

const first = await readWritten(written[0]);
console.log(`PDF: ${first.size} bytes, ${first.pdf.numPages} pages`);
check(Object.prototype.toString.call(written[0].data) === "[object ArrayBuffer]", "createBinary received an ArrayBuffer");
check(first.pdf.numPages === expectedPages, `the file has ${expectedPages} pages (index, months, week, days), as the notice said (got ${first.pdf.numPages})`);
check(first.meta.info.Title === `Planner ${thisWeek.start} to ${thisWeek.end}`, `title says the range (got ${JSON.stringify(first.meta.info.Title)})`);
check(first.meta.info.Producer === "Plan to Paper" && first.meta.info.Creator === "Plan to Paper", "producer and creator are Plan to Paper");
check(first.pages[0].lines.includes("Contents"), "the first page is the contents page");
check(Math.round(first.pages[0].width) === 420, `pages are A5 portrait (width ${first.pages[0].width})`);
// Every internal link goes to a page of the file, with an explicit /Fit destination; there are links to the daily notes of the vault.
const internal = first.pages.flatMap((p) => p.links).filter((a) => Array.isArray(a.dest));
let badTargets = 0;
for (const link of internal) {
  const target = await first.pdf.getPageIndex(link.dest[0]);
  if (!(target >= 0 && target < first.pdf.numPages) || link.dest[1]?.name !== "Fit") badTargets++;
}
check(internal.length > 0 && badTargets === 0, `${internal.length} internal links, every one to a page of the file with /Fit`);
const noteUri = `obsidian://open?vault=${encodeURIComponent(VAULT_NAME)}&file=${encodeURIComponent(`${thisWeek.start}.md`)}`;
const uris = first.pages.flatMap((p) => p.links).map((a) => a.url ?? a.unsafeUrl).filter(Boolean);
check(uris.includes(noteUri), `a day page links to its daily note: ${noteUri}`);
check(uris.every((u) => u.startsWith("obsidian://open?vault=") && /^[\x20-\x7e]*$/.test(u)), "every URI link is an ASCII obsidian:// URI");
const named = await first.pdf.getDestinations();
check((named instanceof Map ? named.size : Object.keys(named ?? {}).length) === 0, "no named destinations");
const fonts = [...first.raw.matchAll(/\/BaseFont \/([A-Z]{6}\+[\w-]+)/g)].map((m) => m[1]);
// Each subset appears twice (its Type0 wrapper and its CID font), so count distinct names.
check(new Set(fonts).size === 2, `two embedded font subsets: ${[...new Set(fonts)].join(", ")}`);
check(/\/FontFile2 \d+ 0 R/.test(first.raw), "TrueType font program embedded (/FontFile2)");
check(!/\/Helvetica/.test(first.raw), "no standard Helvetica font object");
check(/\/Lang \(en-US\)/.test(first.raw), "catalog /Lang (en-US)");
check(!first.raw.includes("PDFKit"), "no library name in the file");
await first.task.destroy();

// ---------------------------------------------------------------------------------------------------------------------
// 2. The same command again: the file is in the way. The overwrite dialog opens, dismissing it is Cancel. Nothing may be written, and
// nothing may go on to draw: a wrong "return" after the cancel notice would end in a second, failure notice.
const before = { notices: notices.length, written: written.length, folders: folders.length, opened: opened.length };
await commands["create-planner-this-week"].callback(); // a run that went on to draw after the cancel would not be over yet, and would add a notice
check(dialogs.length === 1, "the second run opens the overwrite dialog");
check(notices.length === before.notices + 1 && textOf(notices[notices.length - 1]) === "Planner not created (cancelled).", `dismissing the dialog ends the run with the cancel notice and nothing else (got ${JSON.stringify(notices.slice(before.notices).map(textOf))})`);
check(written.length === before.written && folders.length === before.folders && opened.length === before.opened, "nothing was written, created or opened by the cancelled run");
check(plugin.settings.lastUsed === undefined, "a cancelled quick command still saves nothing");

// ---------------------------------------------------------------------------------------------------------------------
// 3. The create dialog, driven through the stub.
const row = (name) => {
  const found = rows.find((r) => r.name === name);
  if (!found) throw new Error(`no row "${name}" in the create dialog: ${rows.map((r) => r.name).join(", ")}`);
  return found;
};
const pick = (name, value) => {
  const control = row(name).controls[0];
  control.value = value;
  control.handler(value);
};
commands["create-planner"].callback();
check(dialogs.length === 2 && rows.length > 0, "the command opens the create dialog");
check(row("Range").controls[0].value === "thisWeek" && row("Page size").controls[0].value === "a5", "the dialog opens with the defaults: this week, A5");
check(["nextMonth", "thisQuarter", "nextQuarter", "custom"].every((preset) => row("Range").controls[0].options.includes(preset)), "the range offers the presets, the quarters and Custom");
pick("Range", "nextMonth");
pick("Page size", "a4");
pick("Extra pages", "1");
pick("Add them", "week");
const generate = rows[rows.length - 1].controls[0]; // the Generate button
check(generate.label === "Generate" && !generate.disabled, "Generate is enabled for a valid range");
const monthPages = pagesOf(nextMonth, 1, "week");
const countBefore = notices.length;
started = performance.now();
await generate.handler(); // the click handler returns the run's promise
console.log(`dialog run: ${(performance.now() - started).toFixed(1)} ms`);
const monthName = `Planners/planner-${nextMonth.start}_${nextMonth.end}-a4.pdf`;
check(notices.length === countBefore + 1 && countOf(notices[notices.length - 1]) === monthPages, `the dialog run ends with "Planner created: ${monthPages} pages." (got ${JSON.stringify(notices.slice(countBefore).map(textOf))})`);
check(!textOf(notices[notices.length - 1]).includes("default settings"), "the dialog run does not mention defaults");
check(written.length === 2 && written[1].path === monthName, `the file is named ${monthName} (got ${written.map((w) => w.path)})`);
check(savedData.length === 1, "Generate saved the settings once");
const saved = savedData[0]?.lastUsed;
check(saved?.rangePreset === "nextMonth" && saved?.profile === "a4" && saved?.extraPages?.count === 1 && saved?.extraPages?.after === "week", `the choices were saved as the last used ones (got ${JSON.stringify(saved)})`);
check(savedData[0]?.output?.folder === "Planners", "the other settings were saved with them");
const month = await readWritten(written[1]);
check(month.pdf.numPages === monthPages, `the next-month planner has ${monthPages} pages: contents, month, weeks, days and a lined page after each week (got ${month.pdf.numPages})`);
check(Math.round(month.pages[0].width) === 595, `its pages are A4 (width ${month.pages[0].width})`);
await month.task.destroy();

// ---------------------------------------------------------------------------------------------------------------------
// 4. The quick command now uses the saved choices: A4, a lined page after each week, with this week as the range.
const countAfter = notices.length;
await commands["create-planner-this-week"].callback();
const weekA4 = `Planners/planner-${thisWeek.start}_${thisWeek.end}-a4.pdf`;
const weekA4Pages = pagesOf(thisWeek, 1, "week");
check(notices.length === countAfter + 1 && countOf(notices[notices.length - 1]) === weekA4Pages, `the quick command uses the last used choices: ${weekA4Pages} pages with the extra page (got ${JSON.stringify(notices.slice(countAfter).map(textOf))})`);
check(!textOf(notices[notices.length - 1]).includes("default settings"), "it does not say that the defaults were used");
check(written.length === 3 && written[2].path === weekA4, `the file is named ${weekA4} (got ${written.map((w) => w.path)})`);
check(savedData.length === 1, "the quick command saved nothing more");
const again = await readWritten(written[2]);
check(again.pdf.numPages === weekA4Pages && Math.round(again.pages[0].width) === 595, "the file has the last used page size and extra pages");
await again.task.destroy();
check(noteCalls.list === 1 && noteCalls.read === 0 && noteCalls.cache === 0, `the blank runs did not read or look up a note; only the dialog listed the paths of the vault, once (got ${JSON.stringify(noteCalls)})`);

// ---------------------------------------------------------------------------------------------------------------------
// 5. A prefilled planner. A second plugin instance loads a data.json whose last used choices have the mode "prefilled" (Letter, no extra
// pages, so that the file has a name of its own), and the quick command for this week reads the vault: one daily note of the week.
noteFile.path = `${thisWeek.start}.md`;
noteFile.basename = thisWeek.start;
const stored = structuredClone(plugin.settings);
stored.lastUsed = { ...stored.lastUsed, mode: "prefilled", profile: "letter", extraPages: { kind: "lined", after: "day", count: 0 } };
const prefilledPlugin = new sandbox.module.exports.default();
prefilledPlugin.loadData = async () => stored;
await prefilledPlugin.onload(); // its commands replace the ones of the first instance
check(prefilledPlugin.settings.lastUsed?.mode === "prefilled", "the stored last used mode is read back as prefilled");
const savedBefore = savedData.length;
const noticesBefore = notices.length;
const writtenBefore = written.length;
const callsBefore = { ...noteCalls };
started = performance.now();
await commands["create-planner-this-week"].callback();
console.log(`prefilled quick command: ${(performance.now() - started).toFixed(1)} ms; notices: ${JSON.stringify(notices.slice(noticesBefore).map(textOf))}`);
const letterPages = pagesOf(thisWeek);
const letterName = `Planners/planner-${thisWeek.start}_${thisWeek.end}-letter.pdf`;
check(notices.length === noticesBefore + 1, "the prefilled quick command ends with one notice");
check(textOf(notices[notices.length - 1]) === `Planner created: ${letterPages} pages. Placed 1 task and 0 events.`, `the notice says "Placed 1 task and 0 events." (got ${JSON.stringify(textOf(notices[notices.length - 1]))})`);
check(notices[notices.length - 1].message.buttons?.length === 1 && notices[notices.length - 1].message.buttons[0].text === "Open", "no skipped note and no missing character: the notice has an Open button and no Details button");
check(
  noteCalls.list === callsBefore.list + 1 && noteCalls.read === callsBefore.read + 1 && noteCalls.cache === callsBefore.cache + 1,
  `the reader listed the notes once and read and looked up the one note once (got ${JSON.stringify(noteCalls)} after ${JSON.stringify(callsBefore)})`,
);
check(written.length === writtenBefore + 1 && written[written.length - 1].path === letterName, `the file is named ${letterName} (got ${written.map((w) => w.path)})`);
check(savedData.length === savedBefore, "the prefilled quick command saves nothing");
const prefilled = await readWritten(written[written.length - 1]);
check(prefilled.pdf.numPages === letterPages && Math.round(prefilled.pages[0].width) === 612, `the file has ${letterPages} Letter pages (got ${prefilled.pdf.numPages} pages, width ${prefilled.pages[0].width})`);
const allText = prefilled.pages.flatMap((p) => p.lines);
check(allText.some((line) => line.includes("Smoke task for the week")), "the PDF holds the text of the task");
check(allText.some((line) => line.includes("Smoke excerpt line")), "the PDF holds the text of the excerpt");
const dayPages = prefilled.pages.filter((p) => p.lines.some((line) => line.includes("Smoke task for the week")));
check(dayPages.length >= 1, `the task is on a page of the planner (found on ${dayPages.length} page(s))`);
await prefilled.task.destroy();

// ---------------------------------------------------------------------------------------------------------------------
// 6. The create dialog with Mode = Prefilled. A third plugin instance loads the settings of the first one (last used mode: blank, no daily-note
// folder). The vault now holds its one daily note in the folder "Journal", so with the folder of the settings (the vault root) none is found.
noteFile.path = `Journal/${thisWeek.start}.md`;
noteFile.basename = thisWeek.start;
const thirdPlugin = new sandbox.module.exports.default();
const storedBlank = structuredClone(plugin.settings);
thirdPlugin.loadData = async () => storedBlank;
await thirdPlugin.onload(); // its commands replace the ones of the second instance
const dialogsBefore = dialogs.length;
const listedBefore = noteCalls.list;
check(thirdPlugin.settings.dailyNotes.folder === "", "the settings have the vault root as the daily-note folder");
commands["create-planner"].callback();
check(dialogs.length === dialogsBefore + 1 && rows.length > 0, "the command opens the create dialog again");
check(noteCalls.list === listedBefore + 1 && noteCalls.read === callsBefore.read + 1, "opening the dialog lists the paths of the vault once and reads no note");
const lineWith = (cls) => lines.find((l) => l.className.split(" ").includes(cls));
const rowNames = rows.map((r) => r.name);
check(rowNames.indexOf("Mode") === rowNames.indexOf("Left-handed layout") + 1, "the Mode row comes right after Left-handed layout");
check(row("Mode").controls[0].value === "blank" && row("Mode").controls[0].options.join() === "blank,prefilled", "the dialog opens in Blank mode, and offers Blank and Prefilled");
check(row("Daily-note folder").settingEl.hidden === true && row("Date format").settingEl.hidden === true, "in Blank mode the folder and format rows are hidden");
check(lineWith("plan-to-paper-privacy").hidden === false && lineWith("plan-to-paper-privacy").textContent.startsWith("The links to daily notes put the name of this vault"), "the privacy line is shown in Blank mode while the link is on");
pick("Mode", "prefilled");
check(row("Daily-note folder").settingEl.hidden === false && row("Date format").settingEl.hidden === false, "in Prefilled mode the folder and format rows are shown");
check(row("Daily-note folder").controls[0].value === "" && row("Date format").controls[0].value === "YYYY-MM-DD", "they hold the settings: the vault root and YYYY-MM-DD");
check(lineWith("plan-to-paper-warning").hidden === false && lineWith("plan-to-paper-warning").textContent === "No daily notes found in the vault root with the format YYYY-MM-DD.", `the vault root has no daily note: the warning shows (got ${JSON.stringify(lineWith("plan-to-paper-warning").textContent)})`);
pick("Range", "thisWeek");
pick("Page size", "eink-10in-3x4");
pick("Extra pages", "0");
const dialogGenerate = rows[rows.length - 1].controls[0];
check(dialogGenerate.label === "Generate" && !dialogGenerate.disabled, "Generate is enabled in Prefilled mode for the settings as they are");
pick("Date format", "HH:mm");
check(dialogGenerate.disabled, "a date format that cannot be used disables Generate");
check(lines.some((l) => l.className.split(" ").includes("plan-to-paper-daily-error") && !l.hidden && l.textContent !== ""), "and its message shows under the row");
pick("Date format", "YYYY-MM-DD");
check(!dialogGenerate.disabled, "a valid format enables it again");
pick("Daily-note folder", "Journal");
check(lineWith("plan-to-paper-warning").hidden === true, "with the folder of the note the warning goes");
check(lineWith("plan-to-paper-daily-found").textContent === "Found 1 daily note in range.", `the dialog counts the daily note of the range (got ${JSON.stringify(lineWith("plan-to-paper-daily-found").textContent)})`);
const savedBeforeDialog = savedData.length;
const noticesBeforeDialog = notices.length;
const writtenBeforeDialog = written.length;
started = performance.now();
await dialogGenerate.handler();
console.log(`prefilled dialog run: ${(performance.now() - started).toFixed(1)} ms; notices: ${JSON.stringify(notices.slice(noticesBeforeDialog).map(textOf))}`);
const einkName = `Planners/planner-${thisWeek.start}_${thisWeek.end}-eink-10in-3x4.pdf`;
check(notices.length === noticesBeforeDialog + 1 && textOf(notices[notices.length - 1]) === `Planner created: ${letterPages} pages. Placed 1 task and 0 events.`, `the dialog run says "Placed 1 task and 0 events." (got ${JSON.stringify(notices.slice(noticesBeforeDialog).map(textOf))})`);
check(written.length === writtenBeforeDialog + 1 && written[written.length - 1].path === einkName, `the file is named ${einkName} (got ${written.map((w) => w.path)})`);
check(savedData.length === savedBeforeDialog + 1, "Generate saved the settings once");
const savedDialog = savedData[savedData.length - 1];
check(savedDialog.dailyNotes?.folder === "Journal" && savedDialog.dailyNotes?.dateFormat === "YYYY-MM-DD", `the folder and format were saved as the settings (got ${JSON.stringify(savedDialog.dailyNotes)})`);
check(savedDialog.lastUsed?.mode === "prefilled" && savedDialog.lastUsed?.profile === "eink-10in-3x4" && !("dailyNotes" in savedDialog.lastUsed), `the mode was saved with the last used choices, without the daily-note settings (got ${JSON.stringify(savedDialog.lastUsed)})`);
const fromDialog = await readWritten(written[written.length - 1]);
check(fromDialog.pages.flatMap((pg) => pg.lines).some((line) => line.includes("Smoke task for the week")), "the PDF holds the task of the note in the folder that was typed in the dialog");
const journalUri = `obsidian://open?vault=${encodeURIComponent(VAULT_NAME)}&file=${encodeURIComponent(`Journal/${thisWeek.start}.md`)}`;
check(fromDialog.pages.flatMap((pg) => pg.links).some((a) => (a.url ?? a.unsafeUrl) === journalUri), `a day page links to the daily note in that folder: ${journalUri}`);
await fromDialog.task.destroy();
check(requested.every((id) => id === "obsidian"), `only "obsidian" was required in the whole run (got ${JSON.stringify(requested)})`);

// ---------------------------------------------------------------------------------------------------------------------
// 7. Cancel from the progress window. The create dialog again (of the third plugin), with a year and 10 extra pages after every day: a
// planner of about 4,000 pages that takes seconds to make, so the window surely opens (500 ms after the run's first report) and Cancel
// comes long before the end. The run must stop within a second of the press, write nothing and say so.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
commands["create-planner"].callback();
pick("Mode", "blank");
pick("Range", "custom");
const bigYear = now.getFullYear() + 1;
pick("Start date", `${bigYear}-01-01`);
pick("End date", `${bigYear}-12-31`);
pick("Extra pages", "10");
pick("Add them", "day");
const bigGenerate = rows[rows.length - 1].controls[0];
check(bigGenerate.label === "Generate" && !bigGenerate.disabled, "Generate is enabled for a year with 10 extra pages after each day");
const stateBefore = { notices: notices.length, written: written.length, windows: progressWindows.length, dialogs: dialogs.length };
const bigStarted = performance.now();
const bigRun = bigGenerate.handler();
let ended = false;
void bigRun.then(() => void (ended = true));
while (progressWindows.length === stateBefore.windows && !ended && performance.now() - bigStarted < 15_000) await sleep(5);
const openedAfter = performance.now() - bigStarted;
const win = progressWindows[progressWindows.length - 1];
check(progressWindows.length === stateBefore.windows + 1 && !ended && win !== undefined, `the progress window opens by itself while the run is going (after ${openedAfter.toFixed(0)} ms)`);
check(openedAfter >= 450, `it does not open before the 500 ms are over (opened after ${openedAfter.toFixed(0)} ms)`);
check(dialogs.length === stateBefore.dialogs && notices.length === stateBefore.notices, "it is not a dialog of its own and no notice was shown yet");
if (win === undefined || ended) {
  console.log("no progress window to cancel");
  process.exit(1);
}
check(win.titleEl.textContent === "Creating planner" && !win.stubClosed, "the window is titled Creating planner and is open");
check(/^(Preparing the planner|Drawing page [\d,]+ of [\d,]+|Saving)/.test(win.lines[0]?.textContent ?? ""), `it says what the run is doing: ${JSON.stringify(win.lines[0]?.textContent)}`);
const cancelButton = win.rows[0]?.controls[0];
check(cancelButton?.label === "Cancel" && !cancelButton.disabled, "its Cancel button is enabled");
const cancelPressed = performance.now();
cancelButton.handler();
check(cancelButton.label === "Cancelling…" && !cancelButton.disabled, "after the press the button reads Cancelling... and stays enabled");
await bigRun;
const latency = performance.now() - cancelPressed;
console.log(`cancel: window opened after ${openedAfter.toFixed(0)} ms; the run ended ${latency.toFixed(1)} ms after Cancel was pressed`);
check(latency < 1000, `the run stops within a second of Cancel (${latency.toFixed(1)} ms)`);
check(notices.length === stateBefore.notices + 1 && textOf(notices[notices.length - 1]) === "Planner not created (cancelled).", `the cancelled notice is shown, and nothing else (got ${JSON.stringify(notices.slice(stateBefore.notices).map(textOf))})`);
// The output folder exists since step 1, so only the count of written files proves that nothing was written.
check(written.length === stateBefore.written, "nothing was written");
check(win.stubClosed === true, "the progress window is closed when the run has stopped");
check(progressWindows.length === stateBefore.windows + 1, "no second progress window was opened");
check(requested.every((id) => id === "obsidian"), `only "obsidian" was required in the whole run (got ${JSON.stringify(requested)})`);

// ---------------------------------------------------------------------------------------------------------------------
// 8. The preview strip. This context has no pdf.js (a WebView of an app without `loadPdfJs` looks the same to the plugin): the strip must
// show placeholders, then hide itself with the short note, and Generate must still make the planner. Nothing of it may be fatal.
const nextMonday = thisMonday + 7 * DAY;
const nextWeek = { start: iso(nextMonday), end: iso(nextMonday + 6 * DAY) };
commands["create-planner"].callback();
pick("Mode", "blank");
pick("Range", "nextWeek");
pick("Page size", "a5");
pick("Extra pages", "0");
const strip = () => lines.find((l) => l.className === "plan-to-paper-preview");
const note = () => lines.find((l) => l.className.split(" ").includes("plan-to-paper-preview-note"));
const captionsOf = () => strip().children.map((figure) => figure.children[1]?.textContent);
check(row("Preview").controls[0].value === true, "the dialog has the Preview switch, on by default");
check(strip() !== undefined && note() !== undefined, "the dialog has a preview strip and its note");
check(!strip().hidden && strip().attributes["aria-busy"] === "true" && note().hidden, "the strip shows placeholders at once, and the note is hidden");
check(JSON.stringify(captionsOf()) === JSON.stringify(["Contents", "Month", "Week", "Day"]), `one placeholder for each kind of page: ${JSON.stringify(captionsOf())}`);
check(strip().attributes.role === "group" && strip().attributes["aria-label"] === "Preview of the first page of each kind", "the strip is a labelled group");
const previewGenerate = rows[rows.length - 1].controls[0];
check(!previewGenerate.disabled, "Generate is enabled while the preview is still being drawn");
const waitFor = async (condition, limit) => {
  const from = performance.now();
  while (!condition() && performance.now() - from < limit) await sleep(10);
  return performance.now() - from;
};
const failedAfter = await waitFor(() => !note().hidden, 10_000);
console.log(`preview: the note showed ${failedAfter.toFixed(0)} ms after the last change (no pdf.js in this context)`);
check(!note().hidden && strip().hidden && strip().children.length === 0, "with no pdf.js the strip is hidden and empty, and the note is shown");
check(note().textContent === "The preview is not available here. You can still generate the planner.", `the note is short and says that generating still works (got ${JSON.stringify(note().textContent)})`);
check(!previewGenerate.disabled, "Generate is still enabled");
// The switch: off hides everything and is saved; on tries again.
const savedBeforeSwitch = savedData.length;
row("Preview").controls[0].handler(false);
check(strip().hidden && note().hidden, "switched off: no strip and no note");
check(savedData.length === savedBeforeSwitch + 1 && savedData[savedData.length - 1].preview?.enabled === false, `the switch was saved (got ${JSON.stringify(savedData[savedData.length - 1]?.preview)})`);
row("Preview").controls[0].handler(true);
check(!strip().hidden && note().hidden && strip().children.length === 4, "switched on again: placeholders, as at the start");
check(savedData[savedData.length - 1].preview?.enabled === true, "and that was saved too");
await waitFor(() => !note().hidden, 10_000);
check(!note().hidden && strip().hidden, "and with no pdf.js the note comes back");
// Generate, with the preview in that state.
const previewNotices = notices.length;
const previewWritten = written.length;
await previewGenerate.handler();
const nextWeekName = `Planners/planner-${nextWeek.start}_${nextWeek.end}-a5.pdf`;
check(notices.length === previewNotices + 1 && countOf(notices[notices.length - 1]) === pagesOf(nextWeek), `Generate makes the planner with a failed preview (got ${JSON.stringify(notices.slice(previewNotices).map(textOf))})`);
check(written.length === previewWritten + 1 && written[written.length - 1].path === nextWeekName, `the file is named ${nextWeekName} (got ${written.map((w) => w.path)})`);
// A dialog that is closed by Generate while its preview is still pending leaves nothing behind: no preview note appears for the dialog
// that is gone. A new dialog with a choice that makes a new file (Letter), Generate pressed at once (the preview has not failed yet), then
// a wait longer than the debounce and the failure of the preview: the strip and the note of the closed dialog must be as they were before.
commands["create-planner"].callback();
pick("Mode", "blank");
pick("Range", "nextWeek");
pick("Page size", "letter");
pick("Extra pages", "0");
const pendingNote = note();
const pendingStrip = strip();
const pendingState = () => JSON.stringify([pendingNote.hidden, pendingNote.textContent, pendingStrip.hidden, pendingStrip.attributes["aria-busy"], pendingStrip.children.length]);
check(!pendingStrip.hidden && pendingStrip.attributes["aria-busy"] === "true" && pendingNote.hidden, "the new dialog's preview is pending: placeholders shown, no note");
const stateBeforeGenerate = pendingState();
const letterNotices = notices.length;
const letterWritten = written.length;
await rows[rows.length - 1].controls[0].handler();
const nextWeekLetterName = `Planners/planner-${nextWeek.start}_${nextWeek.end}-letter.pdf`;
check(notices.length === letterNotices + 1 && written.length === letterWritten + 1 && written[written.length - 1].path === nextWeekLetterName, `Generate with a pending preview makes ${nextWeekLetterName} (got ${JSON.stringify(written.slice(letterWritten).map((w) => w.path))})`);
await sleep(1000);
check(pendingNote.hidden && pendingState() === stateBeforeGenerate, `after the dialog closed, its note and strip did not change (before Generate ${stateBeforeGenerate}, later ${pendingState()})`);
check(requested.every((id) => id === "obsidian"), `only "obsidian" was required in the whole run (got ${JSON.stringify(requested)})`);

console.log(failures === 0 ? "smoke-bundle: all checks passed" : `smoke-bundle: ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
