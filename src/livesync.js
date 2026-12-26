// Talks to the plugin Self-hosted LiveSync, if it is there. It has no public
// API, so everything here has to cope with parts of it missing: then notes are
// handled as if there was no sync, and LiveSync asks about conflicts itself.

const PLUGIN_ID = "obsidian-livesync";
const RETRY_MS = 1000;
const POLL_MS = 200;
// Received notes are written one after the other, with short gaps between them.
const IDLE_MS = 600;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export default class LiveSync {
  constructor(app) {
    this.app = app;
  }

  /** The services of LiveSync, or null if it is off or unknown. */
  get services() {
    const services = this.app.plugins?.plugins?.[PLUGIN_ID]?.core?.services;
    const isKnown =
      typeof services?.replication?.replicate === "function" &&
      typeof services.appLifecycle?.isReady === "function";
    return isKnown ? services : null;
  }

  /** Whether LiveSync is turned on, although it may still be loading. */
  get isEnabled() {
    return this.app.plugins?.enabledPlugins?.has(PLUGIN_ID) ?? false;
  }

  /**
   * Syncs once in both directions and waits until what was received is in the
   * vault. Returns false if that did not work in time, for example offline.
   */
  async sync(timeoutMs) {
    const end = Date.now() + timeoutMs;
    while (this.isEnabled) {
      const { services } = this;
      if (services?.appLifecycle.isReady()) {
        const isDone = await Promise.race([
          Promise.resolve(services.replication.replicate(false)).catch(() => false),
          sleep(Math.max(0, end - Date.now())).then(() => false),
        ]);
        if (isDone === true) return this.untilWritten(services, end);
      } else if (!services && this.app.plugins.plugins[PLUGIN_ID]?.core) {
        console.warn("rollover-daily-todos: this version of LiveSync is unknown, not waiting for it.");
        return true;
      }
      if (Date.now() + RETRY_MS >= end) {
        // Only known at the end: while it loads, it looks like this as well.
        return services?.setting?.currentSettings?.()?.isConfigured === false;
      }
      await sleep(RETRY_MS);
    }
    return true;
  }

  /** An open conflict counts as well: its note is not the final one yet. */
  async untilWritten({ replication, conflict }, end) {
    const pending = () =>
      [
        replication.replicationResultCount,
        replication.databaseQueueCount,
        replication.storageApplyingCount,
        conflict?.conflictProcessQueueCount,
      ].some((count) => count?.value > 0);
    let idleSince = Date.now();
    while (Date.now() - idleSince < IDLE_MS) {
      if (Date.now() >= end) return false;
      await sleep(POLL_MS);
      if (pending()) idleSince = Date.now();
    }
    return true;
  }

  /**
   * Lets `choose(path, left, right)` answer conflicts before LiveSync asks. It
   * returns the side to drop, or null to leave it to the dialog. It is only
   * asked about versions that were created independently of each other: with a
   * shared history, a missing line can also be one that was deleted on purpose.
   */
  handleConflicts(choose) {
    const { services } = this;
    const hook = services?.conflict?.resolveByUserInteraction;
    if (this.hook === hook) return;
    this.release();
    if (typeof hook?.addHandler !== "function") return;

    const handler = async (path, { left, right }) => {
      const loser = choose(path, left, right);
      if (!loser || (await this.haveSharedHistory(services, path, left, right))) return false;
      await services.conflict.resolveByDeletingRevision(path, loser.rev, "daily note");
      await services.replication.replicate(false);
      await services.conflict.queueCheckFor(path);
      return true;
    };
    hook.addHandler(handler, -10);
    this.hook = hook;
    this.release = () => {
      hook.removeHandler(handler);
      this.hook = undefined;
      this.release = () => {};
    };
  }

  release() {}

  /** Whether the user still has to choose between versions of a note. */
  async hasConflict(path) {
    const { services } = this;
    if (!services) return false;
    try {
      const id = await services.path.path2id(path);
      const database = services.database.localDatabase.localDatabase;
      return (await database.get(id, { conflicts: true }))._conflicts?.length > 0;
    } catch {
      return false; // Not synced yet, or an unknown version of LiveSync
    }
  }

  async haveSharedHistory(services, path, left, right) {
    const id = await services.path.path2id(path);
    const [ours, theirs] = await Promise.all(
      [left, right].map(async ({ rev }) => {
        const database = services.database.localDatabase.localDatabase;
        const { _revisions } = await database.get(id, { rev, revs: true });
        return _revisions.ids.map((hash, i) => `${_revisions.start - i}-${hash}`);
      })
    );
    return ours.some((rev) => theirs.includes(rev));
  }
}
