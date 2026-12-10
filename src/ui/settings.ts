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

// The shapes of `getSettingDefinitions()` that the tab uses, written here so that the code names no type newer than the minimum
// Obsidian version; the compiler still checks them against Obsidian's own types through the override.
type NoteDefinition = { name: string; desc: string; searchable: boolean };
type FieldDefinition = { name: string; desc: string; render: (setting: Setting) => void };
type SectionDefinition = { type: "group"; heading: string; items: FieldDefinition[] };

interface Feedback {
  readonly hint: HTMLElement;
  readonly error: HTMLElement;
}

// Obsidian 1.13.0 and later build the tab from `getSettingDefinitions()`, which also puts the fields in the settings search; each
// field is drawn by the same code as before through a `render` callback. Older versions (down to the minimum, 1.4.0) never call
// that method and use `display()`.
export class PlanToPaperSettingTab extends PluginSettingTab {
  private saveTimer: number | undefined;
  /** What each text box holds now, valid or not, to keep the live lines in step with it. */
  private readonly typed = new Map<string, string>();
  private readonly refreshers: (() => void)[] = [];

  constructor(app: App, private readonly host: SettingsHost) {
    super(app, host);
  }

  override getSettingDefinitions(): (NoteDefinition | FieldDefinition | SectionDefinition)[] {
    this.typed.clear();
    this.refreshers.length = 0;
    const text = strings();
    const items: (NoteDefinition | FieldDefinition | SectionDefinition)[] = [];
    const note = repairedNoteText(this.host.repaired);
    if (note !== undefined) items.push({ name: "", desc: note, searchable: false });
    for (const section of SETTINGS_SECTIONS) {
      items.push({
        type: "group",
        heading: text.ui(section.heading),
        items: section.fields.map((field) => {
          const { name, desc } = fieldTexts(field);
          return { name, desc, render: (setting: Setting) => this.fillField(setting, field) };
        }),
      });
    }
    return items;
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
      for (const field of section.fields) this.fillField(new Setting(containerEl), field);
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

  private fillField(setting: Setting, field: SettingsField): void {
    const { name, desc } = fieldTexts(field);
    setting.setName(name).setDesc(desc);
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
