// The settings tab. It draws the sections and fields of src/ui/settings-fields.ts with Obsidian's `Setting` and passes on
// what the user does; every rule (what is valid, what the message says, what the example shows) lives in src/settings.ts.
// A value that is not valid is not saved: its message shows under the control and the last valid value stays stored.
import { PluginSettingTab, Setting, type App, type Plugin } from "obsidian";
import { strings } from "../core/i18n";
import type { PlanToPaperSettings } from "../settings";
import { fieldTexts, repairedNoteText, SETTINGS_SECTIONS, type FieldResult, type SettingsField } from "./settings-fields";

/** What the tab needs from the plugin. */
export interface SettingsHost extends Plugin {
  settings: PlanToPaperSettings;
  /** Paths of the stored fields that were missing or not valid when the settings were loaded. */
  repaired: readonly string[];
  saveSettings(): Promise<void>;
}

/** Text typed in a box is saved this long after the last key, so that typing does not write the file on every key. */
const SAVE_DELAY_MS = 500;

interface Feedback {
  readonly hint: HTMLElement;
  readonly error: HTMLElement;
}

// The tab is built with `Setting` in `display()`, not with `getSettingDefinitions()`: that API is @since 1.13.0, above the minimum
// Obsidian version (1.4.0). Obsidian's scan warns about it, and the warning is accepted.
export class PlanToPaperSettingTab extends PluginSettingTab {
  private saveTimer: number | undefined;
  /** What each text box holds now, valid or not, to keep the live lines in step with it. */
  private readonly typed = new Map<string, string>();
  private readonly refreshers: (() => void)[] = [];

  constructor(app: App, private readonly host: SettingsHost) {
    super(app, host);
  }

  override display(): void {
    const { containerEl } = this;
    containerEl.replaceChildren();
    this.typed.clear();
    this.refreshers.length = 0;
    const text = strings();

    const note = repairedNoteText(this.host.repaired);
    if (note !== undefined) new Setting(containerEl).setDesc(note);
    for (const section of SETTINGS_SECTIONS) {
      new Setting(containerEl).setName(text.ui(section.heading)).setHeading();
      for (const field of section.fields) this.addField(field);
    }
  }

  override hide(): void {
    super.hide();
    this.flushPending();
  }

  /** Writes a change that is still waiting for its delay: when the tab closes, and when the plugin unloads. */
  flushPending(): void {
    if (this.saveTimer !== undefined) void this.flush();
  }

  private addField(field: SettingsField): void {
    const { name, desc } = fieldTexts(field);
    const setting = new Setting(this.containerEl).setName(name).setDesc(desc);
    const feedback: Feedback = {
      hint: setting.infoEl.createDiv({ cls: "plan-to-paper-hint" }),
      error: setting.infoEl.createDiv({ cls: "plan-to-paper-error" }),
    };
    feedback.error.setAttribute("role", "alert");
    feedback.error.hidden = true;

    switch (field.kind) {
      case "toggle":
        feedback.hint.hidden = true;
        setting.addToggle((toggle) => {
          toggle.setValue(field.read(this.host.settings));
          toggle.onChange((value) => this.apply(field.check(this.host.settings, value), feedback));
        });
        break;
      case "dropdown":
        feedback.hint.hidden = true;
        setting.addDropdown((dropdown) => {
          for (const option of field.options()) dropdown.addOption(option.value, option.label);
          dropdown.setValue(field.read(this.host.settings));
          dropdown.onChange((value) => {
            const result = field.check(this.host.settings, value);
            this.apply(result, feedback);
            // A choice that is refused goes back to the value that is stored, so the control never shows what is not used.
            if (!result.ok) dropdown.setValue(field.read(this.host.settings));
          });
        });
        break;
      case "text":
        setting.addText((input) => {
          this.typed.set(field.id, field.read(this.host.settings));
          input.setValue(field.read(this.host.settings));
          if (field.placeholder !== undefined) input.setPlaceholder(strings().ui(field.placeholder));
          const showHint = (): void => {
            const line = field.hint?.(this.host.settings, this.typed.get(field.id) ?? "");
            feedback.hint.textContent = line ?? "";
            feedback.hint.hidden = line === undefined;
          };
          showHint();
          this.refreshers.push(showHint);
          input.onChange((value) => {
            this.typed.set(field.id, value);
            const result = field.check(this.host.settings, value);
            input.inputEl.setAttribute("aria-invalid", String(!result.ok));
            this.apply(result, feedback);
          });
        });
        break;
    }
  }

  /** Keeps a valid change (and saves it soon) or shows why it was refused; either way the live lines are redrawn. */
  private apply(result: FieldResult, feedback: Feedback): void {
    if (result.ok) {
      this.host.settings = result.settings;
      feedback.error.hidden = true;
      feedback.error.textContent = "";
      this.saveSoon();
    } else {
      feedback.error.textContent = `${result.message} ${strings().ui("keptPrevious")}`;
      feedback.error.hidden = false;
    }
    for (const refresh of this.refreshers) refresh();
  }

  private saveSoon(): void {
    if (this.saveTimer !== undefined) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.flush(), SAVE_DELAY_MS);
  }

  private flush(): Promise<void> {
    if (this.saveTimer !== undefined) window.clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    return this.host.saveSettings();
  }
}
