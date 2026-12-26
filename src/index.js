import { Notice, Plugin, TFile, normalizePath } from "obsidian";
import { createDailyNote, getDailyNoteSettings } from "obsidian-daily-notes-interface";
import UndoModal from "./ui/UndoModal";
import RolloverSettingTab from "./ui/RolloverSettingTab";
import { addTodos, takeTodos } from "./carry-over";
import { redundantVersion } from "./conflict";
import LiveSync from "./livesync";
import { isUntouched } from "./note";

const DEFAULT_SETTINGS = {
  todoHeading: "",
  ignoredHeadings: "",
  deleteOnComplete: false,
  removeEmptyTodos: false,
  rolloverOnFileCreate: true,
  createNote: false,
  openOnStartup: false,
  doneStatusMarkers: "xX-",
};

// A new note is written in several steps: created empty, then filled from the
// template, then given its properties. It counts as finished when it has not
// changed for this long.
const QUIET_MS = 1500;
const MAX_WAIT_MS = 15000;
const CHECK_INTERVAL_MS = 60 * 1000;
const SYNC_TIMEOUT_MS = 30 * 1000;
const UNDO_MS = 2 * 60 * 1000;
const LAST_ROLLOVER = "rollover-daily-todos-structured:last";

// Options of Journals: ask nothing.
const UNATTENDED = { confirm: false, prompt: false };

const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

export default class RolloverTodosPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.undoHistory = null;
    this.queue = Promise.resolve();
    this.addSettingTab(new RolloverSettingTab(this.app, this));

    this.liveSync = new LiveSync(this.app);
    this.register(() => this.liveSync.release());
    const isStartup = !this.app.workspace.layoutReady;

    // Before the layout is ready, "create" fires for every file of the vault.
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(
        this.app.vault.on("create", (file) => {
          if (file.path === this.todayPath()) this.checkToday();
        })
      );
      // Today's note may have been created on an earlier day, on another
      // device or before this plugin was loaded.
      this.checkToday(isStartup);
      // Also notices a new day. Every device does so at another second, so
      // usually the first one creates the note and the others receive it.
      this.registerInterval(window.setInterval(() => this.checkToday(), CHECK_INTERVAL_MS));
      this.registerDomEvent(document, "visibilitychange", () => {
        if (!document.hidden) this.checkToday();
      });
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

  isRolloverDue() {
    return (
      this.settings.rolloverOnFileCreate &&
      this.todayNote() &&
      this.app.loadLocalStorage(LAST_ROLLOVER) !== this.todayPath()
    );
  }

  /** Once per day and start, so that a note deleted on purpose stays deleted. */
  isCreationDue() {
    return this.settings.createNote && !this.todayNote() && this.createdPath !== this.todayPath();
  }

  /**
   * Creates today's note and rolls over by itself, each at most once per day
   * and device. Another device may have done so already, so it syncs first.
   */
  async checkToday(isStartup = false) {
    this.liveSync.handleConflicts((path, left, right) =>
      this.isDailyNote(path) ? redundantVersion(left, right, this.settings) : null
    );
    if (this.isChecking) return;
    this.isChecking = true;
    try {
      const path = this.todayPath();
      const shouldOpen = isStartup && this.settings.openOnStartup;
      const isThere = Boolean(this.todayNote());
      if (shouldOpen && isThere) await this.openToday();
      if (!this.isCreationDue() && !this.isRolloverDue()) return;

      const activeFile = this.app.workspace.getActiveFile();
      const isSynced = await this.sync(!isThere);
      if (path !== this.todayPath()) return;
      if (this.isCreationDue()) await this.createToday();
      this.createdPath = path;
      // Whoever opened something else in the meantime wants to stay there.
      if (shouldOpen && !isThere && this.app.workspace.getActiveFile() === activeFile) {
        await this.openToday();
      }

      // Without a sync, the previous note here may be an old one whose todos
      // were finished or moved elsewhere. The next check tries again.
      if (!isSynced || !this.isRolloverDue()) return;
      await this.enqueue(async () => {
        await this.untilQuiet(this.todayNote());
        if (!this.isRolloverDue() || path !== this.todayPath()) return;
        // Todos moved into a version that is dropped later would be lost.
        const previous = await this.previousNote();
        for (const conflicted of [path, previous?.file.path]) {
          if (conflicted && (await this.liveSync.hasConflict(conflicted))) return;
        }
        if (await this.rollover(false)) this.app.saveLocalStorage(LAST_ROLLOVER, path);
      });
      await this.liveSync.sync(SYNC_TIMEOUT_MS);
    } catch (error) {
      console.error("rollover-daily-todos:", error);
      new Notice(`Today's note could not be prepared: ${error.message}`, 10000);
    } finally {
      this.isChecking = false;
    }
  }

  async sync(isNoticeable) {
    const notice =
      isNoticeable && this.liveSync.isEnabled
        ? new Notice("Syncing before today's note is created…", 0)
        : null;
    try {
      return await this.liveSync.sync(SYNC_TIMEOUT_MS);
    } finally {
      notice?.hide();
    }
  }

  /* ---- Creating and opening today's note ---- */

  isDailyNote(path) {
    const { format } = getDailyNoteSettings();
    const folder = this.todayPath().slice(0, -`${window.moment().format(format)}.md`.length);
    const name = path.slice(folder.length, -".md".length);
    return path === `${folder}${name}.md` && window.moment(name, format, true).isValid();
  }

  /** The API of the plugin Journals and its journal for daily notes. */
  async journal() {
    const api = this.app.plugins.plugins.journals?.api;
    const notes = (await api?.notesFor({ writeType: "day" }, new Date())) ?? [];
    const note = notes.find(({ path }) => path === this.todayPath());
    return note ? { api, name: note.journal } : null;
  }

  async createToday() {
    const journal = await this.journal();
    if (journal) await journal.api.ensureNote(journal.name, new Date(), UNATTENDED);
    else await createDailyNote(window.moment());
  }

  async openToday() {
    const file = this.todayNote();
    if (file && this.app.workspace.getActiveFile() !== file) {
      await this.app.workspace.getLeaf(false).openFile(file);
    }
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
