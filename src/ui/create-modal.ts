// The create dialog. It draws the controls and passes on what the user does; every rule (what a preset
// means, what is a valid range, the page estimate, the daily-note rows of a prefilled planner, what a control hands back) lives in
// src/ui/create-form.ts. A change redraws the live lines (the range, the errors, the estimate, the lines about the vault) and the
// Generate button, which is disabled while the range, or in Prefilled mode the folder or the date format, is not valid. Closing the dialog any other way than Generate does nothing and keeps nothing; as in the overwrite dialog, the first
// answer is the answer: `close()` settles it (Generate, Cancel, Escape, the X and a click outside all call it), and a later
// Generate does nothing. On a phone `onClose` runs only after the closing animation, and a tap in that time must not start a run.
//
// The preview strip sits under the extra pages: a switch, and a row of thumbnails of the first page of each kind
// that src/ui/preview.ts draws a moment after the choices stop changing. It is not part of the answer of the dialog: Generate, Cancel and
// every other way of closing stop it, and a strip that cannot be drawn is a note, never a reason to refuse Generate.
import { Modal, Setting, type App, type ButtonComponent } from "obsidian";
import { strings } from "../core/i18n";
import type { DateRange, ISODate, WeekStart } from "../core/model/dates";
import type { PlannerRequest } from "../core/model/types";
import {
  applyChoice,
  checkForm,
  describeForm,
  extraAfterOptions,
  extraCountOptions,
  extraKindOptions,
  modeOptions,
  orientationOptions,
  presetOptions,
  profileOptions,
  templateSetOptions,
  type ChoiceField,
  type FormContext,
  type FormState,
  type Option,
} from "./create-form";
import { createPreviewController, type PreviewController, type PreviewThumb } from "./preview";
import type { PreviewRenderControl } from "./preview-render";
import { createPreviewStrip } from "./preview-strip";

/** What the dialog needs to draw the preview strip. It is the dialog's fourth argument, not part of `CreateModalInit`; without it the dialog has no strip and no switch. */
export interface PreviewInit {
  /** The strip is on when the dialog opens (the stored switch). */
  readonly enabled: boolean;
  /** The planner request of the choices and a range that `checkForm` accepted: the settings, the vault name and the daily-note link are the plugin's to add. */
  readonly request: (state: FormState, range: DateRange) => PlannerRequest;
  /** Draws the thumbnails of a request (src/ui/preview-render.ts); a rejection hides the strip. It should stop when `control.isCancelled()` says so. */
  readonly render: (request: PlannerRequest, control: PreviewRenderControl) => Promise<readonly PreviewThumb<HTMLCanvasElement>[]>;
  /** The user flipped the switch: the plugin remembers it. */
  readonly onEnabledChange: (enabled: boolean) => void;
}

/** What the dialog opens with. `paths` (every Markdown file of the vault, listed once by the plugin when it opens the dialog) and `linkEnabled` are the `FormContext`. */
export interface CreateModalInit extends FormContext {
  readonly state: FormState;
  /** Nothing was saved yet: the dialog says that it uses the default settings. */
  readonly usingDefaults: boolean;
  /** Today on the clock of the computer, for the presets. */
  readonly today: ISODate;
  readonly weekStart: WeekStart;
}

export class CreateModal extends Modal {
  private state: FormState;
  /** The dialog was answered (Generate, Cancel or dismissed): nothing more is accepted. */
  private settled = false;
  private refreshers: (() => void)[] = [];
  private preview: PreviewController<HTMLCanvasElement> | undefined;
  /** The switch of the strip, as the user left it. */
  private previewOn = true;

  /**
   * `onGenerate` gets the choices, and the date that the presets were worked out from, when the user presses Generate; the dialog is closed first. What it returns (a promise, in the
   * plugin) is what the button's click handler returns, so that a caller that clicks the button can wait for the run. `previewInit` adds the preview strip.
   */
  constructor(
    app: App,
    private readonly init: CreateModalInit,
    private readonly onGenerate: (state: FormState, today: ISODate) => unknown,
    private readonly previewInit?: PreviewInit,
  ) {
    super(app);
    this.state = init.state;
  }

  override onOpen(): void {
    const { contentEl, titleEl } = this;
    const text = strings();
    const doc = contentEl.ownerDocument;
    titleEl.textContent = text.ui("createTitle");
    this.refreshers = [];

    // A row that comes and goes. Its `hidden` attribute needs the rule of styles.css: a settings row has its own `display`.
    const toggling = (setting: Setting): Setting => {
      setting.settingEl.className = `${setting.settingEl.className} plan-to-paper-row`.trim();
      return setting;
    };
    // A canvas for the preview, made on an element of the dialog (so it belongs to the dialog's own document, which in a pop-out window
    // is not the main window's) and taken off it again: it is placed by the strip, not by the dialog.
    const makeCanvas = (parent: HTMLElement): HTMLCanvasElement => {
      const canvas = parent.createEl("canvas");
      canvas.detach();
      return canvas;
    };
    // A line of text under a row, added to the dialog at once; `more` is a second class, so that a test can tell the lines apart.
    const line = (className: string, more?: string): HTMLElement =>
      contentEl.createDiv({ cls: more === undefined ? [className] : [className, more] });
    const dailyRow = (
      name: string,
      read: () => string,
      field: "dailyFolder" | "dailyFormat",
      placeholder?: string,
    ): { setting: Setting; input: HTMLInputElement | undefined; error: HTMLElement } => {
      const setting = toggling(new Setting(contentEl).setName(name));
      let input: HTMLInputElement | undefined;
      setting.addText((control) => {
        input = control.inputEl;
        if (placeholder !== undefined) control.setPlaceholder(placeholder);
        control.setValue(read());
        control.onChange((value) => this.choose(field, value));
        this.refreshers.push(() => {
          if (control.getValue() !== read()) control.setValue(read());
        });
      });
      // The message of a value that is refused sits under its row, whatever the range says.
      const error = line("plan-to-paper-error", "plan-to-paper-daily-error");
      error.setAttribute("role", "alert");
      return { setting, input, error };
    };
    const dropdown = (name: string, options: () => readonly Option[], read: () => string, field: ChoiceField, desc?: string): Setting => {
      const setting = new Setting(contentEl).setName(name);
      if (desc !== undefined) setting.setDesc(desc);
      if (field === "extraKind" || field === "extraAfter") toggling(setting);
      setting.addDropdown((control) => {
        for (const option of options()) control.addOption(option.value, option.label);
        control.setValue(read());
        control.onChange((value) => this.choose(field, value));
        // A choice that was refused (it cannot be) goes back to what is held.
        this.refreshers.push(() => {
          control.setValue(read());
        });
      });
      return setting;
    };

    // Range: a preset, and for "Custom" the two dates. The line under it is the range in words, or why it cannot be used.
    dropdown(text.ui("createRangeName"), () => presetOptions(this.init.today), () => this.state.rangePreset, "preset");
    const dateRow = (name: string, read: () => string, field: "start" | "end"): { setting: Setting; input: HTMLInputElement | undefined } => {
      const setting = toggling(new Setting(contentEl).setName(name));
      let input: HTMLInputElement | undefined;
      setting.addText((control) => {
        input = control.inputEl;
        control.inputEl.type = "date";
        control.setValue(read());
        control.onChange((value) => this.choose(field, value));
        this.refreshers.push(() => {
          if (control.getValue() !== read()) control.setValue(read());
        });
      });
      return { setting, input };
    };
    const start = dateRow(text.ui("rangeStartName"), () => this.state.customStart, "start");
    const end = dateRow(text.ui("rangeEndName"), () => this.state.customEnd, "end");
    const summary = line("plan-to-paper-hint");
    const error = line("plan-to-paper-error");
    error.setAttribute("role", "alert");

    dropdown(text.ui("templateSetName"), templateSetOptions, () => this.state.templateSet, "templateSet");
    dropdown(text.ui("profileSettingName"), profileOptions, () => this.state.profile, "profile");
    dropdown(text.ui("orientationName"), orientationOptions, () => this.state.orientation, "orientation");
    new Setting(contentEl).setName(text.ui("leftHandedName")).addToggle((toggle) => {
      toggle.setValue(this.state.leftHanded);
      toggle.onChange((value) => {
        this.state = { ...this.state, leftHanded: value };
        this.refresh();
      });
    });

    // The mode, and for Prefilled the place and the file names of the daily notes, then what is known of the vault.
    dropdown(text.ui("modeName"), modeOptions, () => this.state.mode, "mode", text.ui("modeDesc"));
    const folder = dailyRow(text.ui("createDailyFolderName"), () => this.state.dailyNotes.folder, "dailyFolder", text.ui("folderPlaceholder"));
    const format = dailyRow(text.ui("createDateFormatName"), () => this.state.dailyNotes.dateFormat, "dailyFormat");
    const found = line("plan-to-paper-hint", "plan-to-paper-daily-found");
    const warning = line("plan-to-paper-hint", "plan-to-paper-warning");

    dropdown(text.ui("extraPagesName"), extraCountOptions, () => String(this.state.extraPages.count), "extraCount", text.ui("extraPagesDesc"));
    const extraKind = dropdown(text.ui("extraKindName"), extraKindOptions, () => this.state.extraPages.kind, "extraKind");
    const extraAfter = dropdown(text.ui("extraAfterName"), extraAfterOptions, () => this.state.extraPages.after, "extraAfter");

    // The preview strip: its switch, the row of thumbnails and the note for a strip that cannot be drawn. Only when the plugin gave a renderer.
    const previewInit = this.previewInit;
    if (previewInit !== undefined) {
      this.previewOn = previewInit.enabled;
      new Setting(contentEl)
        .setName(text.ui("previewName"))
        .setDesc(text.ui("previewDesc"))
        .addToggle((toggle) => {
          toggle.setValue(this.previewOn);
          toggle.onChange((value) => {
            this.previewOn = value;
            previewInit.onEnabledChange(value);
            this.refresh();
          });
        });
      const parts = createPreviewStrip(doc);
      contentEl.append(parts.strip, parts.note);
      this.preview = createPreviewController({
        render: (request, control) => previewInit.render(request, { ...control, createCanvas: () => makeCanvas(contentEl) }),
        onChange: (state) => parts.show(state),
        setTimer: (callback, ms) => window.setTimeout(callback, ms),
        clearTimer: (timer) => window.clearTimeout(timer as number),
      });
    }

    const estimate = line("plan-to-paper-hint");
    // The privacy statement: said in both modes, while the daily-note link is on.
    const privacy = line("plan-to-paper-hint", "plan-to-paper-privacy");
    if (this.init.usingDefaults) {
      const note = line("plan-to-paper-hint");
      note.textContent = text.ui("defaultsNote");
    }

    let generate: ButtonComponent | undefined;
    new Setting(contentEl)
      .addButton((button) => {
        generate = button;
        button.setButtonText(text.ui("createGenerate")).setCta().onClick(() => this.submit());
      })
      .addButton((button) => button.setButtonText(text.ui("createCancel")).onClick(() => this.cancel()));

    this.refreshers.push(() => {
      const view = describeForm(this.state, this.init.today, this.init.weekStart, this.init);
      start.setting.settingEl.hidden = !view.showCustom;
      end.setting.settingEl.hidden = !view.showCustom;
      extraKind.settingEl.hidden = !view.showExtraDetail;
      extraAfter.settingEl.hidden = !view.showExtraDetail;
      summary.textContent = view.summary;
      summary.hidden = view.summary === "";
      const refused = view.check.ok ? undefined : view.check;
      // The line under the range is for the range; the folder and the format have a line of their own.
      const rangeRefused = refused !== undefined && refused.field !== "folder" && refused.field !== "dateFormat" ? refused : undefined;
      error.textContent = rangeRefused?.message ?? "";
      error.hidden = rangeRefused === undefined;
      folder.setting.settingEl.hidden = !view.showDailyNotes;
      format.setting.settingEl.hidden = !view.showDailyNotes;
      folder.error.textContent = view.folderError;
      folder.error.hidden = view.folderError === "";
      format.error.textContent = view.dateFormatError;
      format.error.hidden = view.dateFormatError === "";
      folder.input?.setAttribute("aria-invalid", String(view.folderError !== ""));
      format.input?.setAttribute("aria-invalid", String(view.dateFormatError !== ""));
      found.textContent = view.found;
      found.hidden = view.found === "";
      warning.textContent = view.warning;
      warning.hidden = view.warning === "";
      privacy.textContent = view.privacy;
      privacy.hidden = view.privacy === "";
      start.input?.setAttribute("aria-invalid", String(refused?.field === "start" || refused?.field === "range"));
      end.input?.setAttribute("aria-invalid", String(refused?.field === "end" || refused?.field === "range"));
      estimate.textContent = view.estimate;
      estimate.hidden = view.estimate === "";
      generate?.setDisabled(refused !== undefined);
      if (previewInit !== undefined) {
        // The preview is blank and needs the range only: a folder or a date format of Prefilled mode that is refused does not hide it.
        const blank: FormState = { ...this.state, mode: "blank" };
        const range = checkForm(blank, this.init.today, this.init.weekStart);
        this.preview?.update({ enabled: this.previewOn, request: range.ok ? previewInit.request(blank, range.range) : undefined });
      }
    });
    this.refresh();
  }

  /** Every way of closing goes through here, and settles the dialog at once, before the closing animation has ended. */
  override close(): void {
    this.settled = true;
    // Generate, Cancel, Escape, the X and a click outside all come here: a drawing that is going stops now, and nothing is drawn after it.
    this.preview?.close();
    super.close();
  }

  override onClose(): void {
    this.settled = true;
    this.preview?.close();
    this.contentEl.empty();
  }

  private cancel(): void {
    this.close();
  }

  private choose(field: ChoiceField, value: string): void {
    this.state = applyChoice(this.state, field, value, this.init.today, this.init.weekStart);
    this.refresh();
  }

  private refresh(): void {
    for (const refresh of this.refreshers) refresh();
  }

  /** Generate: only with a valid range, and only if nothing answered the dialog before (a second click, or one after Cancel, while it is closing does nothing). */
  private submit(): unknown {
    if (this.settled || !describeForm(this.state, this.init.today, this.init.weekStart).check.ok) return undefined;
    this.close();
    return this.onGenerate(this.state, this.init.today);
  }
}
