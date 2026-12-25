import { Notice, Plugin, TFile, normalizePath } from "obsidian";
import { getDailyNoteSettings } from "obsidian-daily-notes-interface";
import UndoModal from "./ui/UndoModal";
import RolloverSettingTab from "./ui/RolloverSettingTab";
import { addTodos, takeTodos } from "./carry-over";
import { isUntouched } from "./note";

const DEFAULT_SETTINGS = {
  todoHeading: "",
  ignoredHeadings: "",
  deleteOnComplete: false,
  removeEmptyTodos: false,
  rolloverOnFileCreate: true,
  doneStatusMarkers: "xX-",
};

// A new note is written in several steps: created empty, then filled from the
// template, then given its properties. It counts as finished when it has not
// changed for this long.
const QUIET_MS = 1500;
const MAX_WAIT_MS = 15000;
const CHECK_INTERVAL_MS = 60 * 1000;
const UNDO_MS = 2 * 60 * 1000;
const LAST_ROLLOVER = "rollover-daily-todos-structured:last";

const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

export default class RolloverTodosPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.undoHistory = null;
    this.queue = Promise.resolve();
    this.addSettingTab(new RolloverSettingTab(this.app, this));

    // Before the layout is ready, "create" fires for every file of the vault.
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(
        this.app.vault.on("create", (file) => {
          if (file.path === this.todayPath()) this.rolloverOnce();
        })
      );
      // Today's note may have been created on an earlier day, on another
      // device or before this plugin was loaded.
      this.rolloverOnce();
      this.registerInterval(window.setInterval(() => this.rolloverOnce(), CHECK_INTERVAL_MS));
    });

    this.addCommand({
      id: "rollover",
      name: "Rollover todos now",
      callback: () => this.enqueue(() => this.rollover(true)),
    });
    this.addCommand({
      id: "undo",
      name: "Undo last rollover",
      checkCallback: (checking) => {
        if (!this.undoHistory || Date.now() - this.undoHistory.time > UNDO_MS) return false;
        if (!checking) new UndoModal(this).open();
        return true;
      },
    });
  }

  async onExternalSettingsChange() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  /* ---- Finding the notes ---- */

  dailyNotePath(date) {
    const { folder, format } = getDailyNoteSettings();
    return normalizePath(`${folder ?? ""}/${date.format(format)}.md`);
  }

  todayPath() {
    return this.dailyNotePath(window.moment());
  }

  todayNote() {
    const file = this.app.vault.getAbstractFileByPath(this.todayPath());
    return file instanceof TFile ? file : null;
  }

  /** The latest note before today that something was written into. */
  async previousNote() {
    const { format } = getDailyNoteSettings();
    const today = window.moment().startOf("day");
    // The format can contain folders, so the date is as long as the path.
    const folder = this.todayPath().slice(0, -`${today.format(format)}.md`.length);
    const notes = this.app.vault
      .getMarkdownFiles()
      .filter((file) => file.path.startsWith(folder))
      .map((file) => ({
        file,
        date: window.moment(file.path.slice(folder.length, -".md".length), format, true),
      }))
      .filter(({ date }) => date.isValid() && date.isBefore(today, "day"))
      .sort((a, b) => b.date.valueOf() - a.date.valueOf());
    for (const { file } of notes) {
      const content = await this.app.vault.read(file);
      if (!isUntouched(content)) return { file, content };
    }
    return null;
  }

  /* ---- Rolling over ---- */

  /** One at a time: a second run would read what the first is about to change. */
  enqueue(task) {
    this.queue = this.queue.then(task).catch((error) => {
      console.error("rollover-daily-todos:", error);
      new Notice(`Rollover of todos failed: ${error.message}`, 10000);
    });
    return this.queue;
  }

  /** Rolls over by itself, at most once per day and device. */
  rolloverOnce() {
    const isDue = () =>
      this.settings.rolloverOnFileCreate &&
      this.todayNote() &&
      this.app.loadLocalStorage(LAST_ROLLOVER) !== this.todayPath();
    if (!isDue() || this.isWaiting) return;
    this.isWaiting = true;
    this.enqueue(async () => {
      try {
        const path = this.todayPath();
        await this.untilQuiet(this.todayNote());
        if (!isDue() || path !== this.todayPath()) return;
        if (await this.rollover(false)) this.app.saveLocalStorage(LAST_ROLLOVER, path);
      } finally {
        this.isWaiting = false;
      }
    });
  }

  async untilQuiet(file) {
    const start = Date.now();
    while (file && Date.now() - start < MAX_WAIT_MS) {
      const quietSince = Math.max(file.stat.mtime, start);
      const left = quietSince + QUIET_MS - Date.now();
      if (left <= 0) return;
      await sleep(Math.min(left, QUIET_MS));
    }
  }

  /** Returns whether there is nothing left to do for today. */
  async rollover(isManual) {
    const { vault } = this.app;
    const today = this.todayNote();
    if (!today) {
      if (isManual) new Notice("There is no daily note for today yet.");
      return false;
    }
    const previous = await this.previousNote();
    const { groups, count, rest } = previous
      ? takeTodos(previous.content, this.settings)
      : { groups: [], count: 0, rest: "" };
    if (!previous || (!groups.length && rest === previous.content)) {
      if (isManual) new Notice("No open todos to roll over.");
      return true;
    }

    // First add, then remove: if anything goes wrong, a todo is there twice
    // rather than not at all.
    const undo = { time: Date.now(), changes: [] };
    this.undoHistory = undo;
    const change = async (file, edit) => {
      let before;
      const after = await vault.process(file, (content) => edit((before = content)));
      if (after !== before) undo.changes.push({ file, before, after });
    };
    await change(today, (content) => addTodos(content, groups, this.settings));

    let wasChanged = false;
    if (this.settings.deleteOnComplete) {
      await change(previous.file, (content) => {
        wasChanged = content !== previous.content;
        return wasChanged ? content : rest;
      });
    }
    if (wasChanged) {
      new Notice(
        `${previous.file.basename} was changed during the rollover, so its todos were not removed. Run "Rollover todos now" to finish.`,
        10000
      );
    } else if (count) {
      new Notice(`${count} todo${count === 1 ? "" : "s"} rolled over from ${previous.file.basename}.`);
    }
    return true;
  }
}
