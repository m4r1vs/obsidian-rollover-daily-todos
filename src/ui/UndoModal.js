import { Modal, Notice, Setting } from "obsidian";

export default class UndoModal extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
  }

  onOpen() {
    const { contentEl, plugin } = this;
    this.setTitle("Undo last rollover");
    contentEl.createEl("p", { text: "These notes go back to how they were before the rollover:" });
    const list = contentEl.createEl("ul");
    for (const { file } of plugin.undoHistory.changes) list.createEl("li", { text: file.path });
    new Setting(contentEl).addButton((button) =>
      button
        .setButtonText("Undo rollover")
        .setCta()
        .onClick(async () => {
          this.close();
          await this.undo();
        })
    );
  }

  async undo() {
    const { vault } = this.app;
    const { changes } = this.plugin.undoHistory;
    // All or nothing: undoing only one of the notes would lose todos.
    for (const { file, after } of changes) {
      if ((await vault.read(file)) !== after) {
        new Notice(`${file.basename} was changed since the rollover. Nothing was undone.`, 10000);
        return;
      }
    }
    // The previous note comes first, so that the todos are never gone.
    for (const { file, before, after } of [...changes].reverse())
      await vault.process(file, (content) => (content === after ? before : content));
    this.plugin.undoHistory = null;
  }

  onClose() {
    this.contentEl.empty();
  }
}
