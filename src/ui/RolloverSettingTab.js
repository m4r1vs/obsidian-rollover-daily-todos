import { PluginSettingTab, Setting } from "obsidian";

export default class RolloverSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    this.addText(
      "todoHeading",
      "Todo heading",
      "The heading that holds your todos, for example “# TODOs”. Its subheadings are carried over with their todos. Open todos from elsewhere in the note are collected directly below it. If empty, every todo goes below the same heading as before."
    );
    this.addText(
      "ignoredHeadings",
      "Ignored headings",
      "Todos below these headings are left alone. Separate several with commas."
    );
    this.addToggle(
      "deleteOnComplete",
      "Remove todos from the previous note",
      "Moves the todos instead of copying them, and removes headings that end up empty. A todo with finished subtodos stays behind, marked with [>], so that the day still shows what was done."
    );
    this.addToggle(
      "removeEmptyTodos",
      "Drop empty todos",
      "Checkboxes without text are not rolled over."
    );
    this.addToggle(
      "rolloverOnFileCreate",
      "Roll over automatically",
      "Once a day, as soon as today's note exists. Otherwise only with the command “Rollover todos now”."
    );
    this.addText(
      "doneStatusMarkers",
      "Done status markers",
      "Checkboxes with one of these characters are finished. [>] always counts as finished here."
    );
  }

  async set(key, value) {
    this.plugin.settings[key] = value;
    await this.plugin.saveSettings();
  }

  addText(key, name, description) {
    new Setting(this.containerEl)
      .setName(name)
      .setDesc(description)
      .addText((text) =>
        text.setValue(this.plugin.settings[key]).onChange((value) => this.set(key, value))
      );
  }

  addToggle(key, name, description) {
    new Setting(this.containerEl)
      .setName(name)
      .setDesc(description)
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings[key]).onChange((value) => this.set(key, value))
      );
  }
}
