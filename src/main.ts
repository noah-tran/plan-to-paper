import { loadPdfJs, Notice, Plugin, TFile } from "obsidian";
import { strings } from "./core/i18n";
import type { ISODate } from "./core/model/dates";
import { Generator, reportOf, type GenerateDeps, type Report, type RunControl } from "./generate";
import { DEFAULT_SETTINGS, normalizeSettings, previewEnabled, type PlanToPaperSettings } from "./settings";
import { buildRequest, checkForm, initialForm, localDate, quickForm, runDailyNotes, toLastUsed, type FormState, type QuickWeek } from "./ui/create-form";
import { CreateModal, type PreviewInit } from "./ui/create-modal";
import { DetailsModal } from "./ui/details-modal";
import { showReport } from "./ui/notice";
import { askOverwrite } from "./ui/overwrite-modal";
import { createProgressController, type ProgressController } from "./ui/progress";
import { createPreviewRender } from "./ui/preview-render";
import { openProgressWindow } from "./ui/progress-modal";
import { PlanToPaperSettingTab, type SettingsHost } from "./ui/settings";
import { fromObsidianApp } from "./vault/obsidian-reader-vault";
import { fromObsidianVault } from "./vault/obsidian-vault";
import { readVault } from "./vault/reader";
import { createYield } from "./yield";

/** The icon of the ribbon button: a plain calendar. That the icon exists in the oldest supported Obsidian is unverified (to check in M6). */
const RIBBON_ICON = "calendar";

/** How long after the create dialog opens the PDF part starts to load: a dialog that is closed again at once does not pay for it. */
const PREFETCH_DELAY_MS = 250;

/** Loads the PDF part: PDFKit's setup, the planner drawing and the font bytes, which stay out of Obsidian's startup (src/render/, src/fonts.ts). */
async function importPdfPart() {
  const [{ renderPlannerPdf }, { FONT_FILES }] = await Promise.all([import("./render/planner-pdf"), import("./fonts")]);
  return { renderPlannerPdf, FONT_FILES };
}
type PdfPart = Awaited<ReturnType<typeof importPdfPart>>;
/** The drawing of the preview strip's small PDF: its own module, so that a failure to load it cannot touch generating. */
const importPreviewPdf = () => import("./render/preview-pdf");

export default class PlanToPaperPlugin extends Plugin implements SettingsHost {
  // Obsidian 1.13 declares `settings` on Plugin (unknown); this is the same field with our type. Nothing here needs it at runtime.
  override settings: PlanToPaperSettings = DEFAULT_SETTINGS;
  /** Paths of the stored fields that were missing or not valid at load; they use their defaults until the user changes something. */
  repaired: readonly string[] = [];

  private settingTab: PlanToPaperSettingTab | undefined;
  /** One run at a time, whichever command or dialog started it. */
  private readonly generator = new Generator();
  /** The PDF part, once it is loading or loaded (one import() for every run); forgotten when it failed, so that the next run tries again. */
  private pdfPart: Promise<PdfPart> | undefined;
  private prefetch: ReturnType<typeof setTimeout> | undefined;
  /** The progress controller of the run that is going (set when the run starts, cleared when it ends): `onunload` stops that run through it. */
  private activeRun: Pick<ProgressController, "cancel" | "end"> | undefined;
  /** Set by `onunload`: a dialog that was left open can still call back, and a plugin that is turned off must not start a run. */
  private unloaded = false;

  override async onload(): Promise<void> {
    // Scaffold: nothing is logged on load.
    await this.loadSettings();
    this.settingTab = new PlanToPaperSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    const text = strings();
    this.addCommand({ id: "create-planner", name: text.ui("createCommandName"), callback: () => this.openCreateDialog() });
    // These two return the run's promise, which ends with its notice: the bundle smoke test waits for it.
    this.addCommand({ id: "create-planner-this-week", name: text.ui("createThisWeekCommandName"), callback: () => this.createQuick("thisWeek") });
    this.addCommand({ id: "create-planner-next-week", name: text.ui("createNextWeekCommandName"), callback: () => this.createQuick("nextWeek") });
    this.addRibbonIcon(RIBBON_ICON, text.ui("createCommandName"), () => this.openCreateDialog());
  }

  override onunload(): void {
    this.unloaded = true;
    clearTimeout(this.prefetch);
    // A run that is going must not outlive the plugin (a turned-off plugin must not open a window or write its file). Cancel first, then end:
    // `end()` makes `cancel()` a no-op. The run notices the flag at its next unit, ends as "cancelled" and writes nothing; a run that is
    // past its commit point is already writing and finishes (`cancel()` and `end()` do nothing then).
    this.activeRun?.cancel();
    this.activeRun?.end();
    // A change typed in the settings tab is saved a moment after the last key: do not lose it when the plugin is turned off.
    this.settingTab?.flushPending();
  }

  /** Reads data.json. It is not written back here, even when a field was repaired: only a change by the user saves. */
  private async loadSettings(): Promise<void> {
    const { settings, repaired } = normalizeSettings(await this.loadData());
    this.settings = settings;
    this.repaired = repaired;
  }

  /** Writes data.json. A failure is shown in a notice, not thrown: the callers do not wait for the write. */
  async saveSettings(): Promise<void> {
    try {
      await this.saveData(this.settings);
      this.repaired = [];
    } catch (error) {
      new Notice(strings().ui("saveFailed", { message: error instanceof Error ? error.message : String(error) }));
    }
  }

  /**
   * "Create planner…" and the ribbon button: the dialog, opened with the last used choices. The Markdown paths of the
   * vault are listed once, here, for the count and the warning of Prefilled mode (the names only, through the public API; nothing is read).
   */
  private openCreateDialog(): void {
    const { state, usingDefaults } = initialForm(this.settings);
    const paths = this.app.vault.getMarkdownFiles().map((file) => file.path);
    const init = { state, usingDefaults, today: localDate(new Date()), weekStart: this.settings.calendar.weekStart, paths, linkEnabled: this.settings.prefill.dailyNoteLink };
    new CreateModal(this.app, init, (chosen, today) => this.createFromDialog(chosen, today), this.previewInit()).open();
    // The year is always made from the dialog: start loading the PDF part while the user chooses, so the run does not pay for it.
    clearTimeout(this.prefetch);
    this.prefetch = setTimeout(() => void this.loadPdfPart().catch(() => undefined), PREFETCH_DELAY_MS);
  }

  /**
   * What the create dialog needs for its preview strip: the stored switch, the request of the choices, the drawing
   * of the thumbnails and the saving of the switch. The drawing loads the PDF part through the same memo as a run (so a dialog with a preview
   * also warms up the run), then pdf.js through `loadPdfJs()`. It never touches the generator: a preview holds no lock and starts no run.
   */
  private previewInit(): PreviewInit {
    return {
      enabled: previewEnabled(this.settings),
      request: (state, range) => buildRequest(state, range, this.settings, this.app.vault.getName()),
      render: createPreviewRender({
        loadPart: async () => {
          const [drawing, part] = await Promise.all([importPreviewPdf(), this.loadPdfPart()]);
          return { renderPreviewPdf: drawing.renderPreviewPdf, fonts: part.FONT_FILES };
        },
        loadPdfJs: () => loadPdfJs() as Promise<unknown>,
        createYield,
        now: () => performance.now(),
        pixelRatio: () => (typeof window === "undefined" ? 1 : window.devicePixelRatio),
      }),
      onEnabledChange: (enabled) => {
        // A dialog that is left open after the plugin was turned off must not write the settings.
        if (this.unloaded) return;
        this.settings = { ...this.settings, preview: { enabled } };
        void this.saveSettings();
      },
    };
  }

  /** The PDF part, loaded once. A failure is not kept: the run that asked for it reports it, and the next one loads again. */
  private loadPdfPart(): Promise<PdfPart> {
    this.pdfPart ??= importPdfPart().catch((error: unknown) => {
      this.pdfPart = undefined;
      throw error;
    });
    return this.pdfPart;
  }

  /** Generate in the dialog: the choices are remembered and the planner is made. */
  private createFromDialog(state: FormState, today: ISODate): Promise<void> {
    // The date that the dialog showed the range for: a run that starts after midnight must not make another range than the one on screen.
    return this.create(state, false, true, today);
  }

  /** "Create planner for this week" and "...for next week": no dialog, the last used choices with the range replaced. Nothing is saved. */
  private createQuick(week: QuickWeek): Promise<void> {
    const { state, usingDefaults } = quickForm(this.settings, week);
    return this.create(state, usingDefaults, false, localDate(new Date()));
  }

  /**
   * The one pipeline of the dialog and of both quick commands (src/generate.ts), and its notice. A choice that cannot be generated
   * and a run that is still going are refused before anything is saved. `remember` saves the choices as the last used ones.
   */
  private async create(state: FormState, usedDefaults: boolean, remember: boolean, today: ISODate): Promise<void> {
    // A dialog that was left open after the plugin was turned off: no run, no window, no write, no notice.
    if (this.unloaded) return;
    const check = checkForm(state, today, this.settings.calendar.weekStart);
    if (!check.ok) return this.show({ message: strings().ui("createFailed", { message: check.message }) });
    if (this.generator.busy) return this.show(reportOf({ status: "busy" }, false));
    if (remember) {
      // Generate in Prefilled mode also keeps the folder and the date format of the dialog as the settings,
      // before the request is built and the vault is read, which both look for the daily notes there. Blank mode leaves them alone.
      const dailyNotes = state.mode === "prefilled" ? runDailyNotes(state, this.settings) : this.settings.dailyNotes;
      this.settings = { ...this.settings, lastUsed: toLastUsed(state), dailyNotes };
      await this.saveSettings();
      // The save took a while: the plugin may have been turned off, and another run (a quick command) may have started meanwhile. Look
      // again, with no await between this look and `generator.run` (which takes the lock in its first line), so that a refused run
      // never becomes `activeRun` and cannot hide the run that is going from `onunload`.
      if (this.unloaded) return;
      if (this.generator.busy) return this.show(reportOf({ status: "busy" }, false));
    }
    const request = buildRequest(state, check.range, this.settings, this.app.vault.getName());
    // The run's pacing, progress window and cancel: one set for each run, made only after the checks above, so a refused second run opens
    // no window. The window is not opened here: the controller waits 500 ms from the run's first report, which comes after the overwrite
    // question is answered, so a quick run never shows it and the question never meets it.
    const yielder = createYield();
    const progress = createProgressController({
      now: () => performance.now(),
      setTimer: (callback, ms) => setTimeout(callback, ms),
      clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
      openWindow: (onCancel) => openProgressWindow(this.app, onCancel),
    });
    this.activeRun = progress;
    const control: RunControl = {
      isCancelled: progress.isCancelled,
      onProgress: progress.onProgress,
      onCommit: progress.onCommit,
      yieldNow: () => yielder.yieldNow(),
      now: () => performance.now(),
    };
    try {
      const outcome = await this.generator.run(this.deps(control), request, this.settings.output);
      // After the commit the window is closed already and this does nothing; after a cancel it closes the window before the notice shows.
      progress.end();
      this.show(reportOf(outcome, usedDefaults));
    } finally {
      // A run that threw: the window must not stay open. Whatever the outcome, the yield's channel is closed.
      progress.end();
      yielder.close();
      if (this.activeRun === progress) this.activeRun = undefined;
    }
  }

  private deps(control: RunControl): GenerateDeps {
    return {
      control,
      vault: fromObsidianVault(this.app.vault),
      ask: (info) => askOverwrite(this.app, info),
      // The reader is pure and small, so it is part of the startup; it only reads, through the public API (src/vault/obsidian-reader-vault.ts).
      read: (range, hooks) => readVault(fromObsidianApp(this.app), range, this.settings, hooks),
      render: async (request, content, checkpoint) => {
        // Loaded on first use (or by the prefetch of the dialog), so PDFKit's setup and the font bytes stay out of Obsidian's startup.
        const part = await this.loadPdfPart();
        // A cancel that came while the PDF part was loading is noticed here, before the model is built.
        const wait = checkpoint?.({ phase: "prepare", done: 0, total: 1 });
        if (wait !== undefined) await wait;
        return part.renderPlannerPdf(request, part.FONT_FILES, { ...(content === undefined ? {} : { content }), ...(checkpoint === undefined ? {} : { checkpoint }) });
      },
    };
  }

  private show(report: Report): void {
    showReport(
      report,
      (path) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) void this.app.workspace.getLeaf(true).openFile(file);
      },
      (lines) => new DetailsModal(this.app, lines).open(),
    );
  }
}
