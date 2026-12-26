import { afterEach, beforeEach, expect, test, vi } from "vitest";
import LiveSync from "./livesync";

function fakeApp({ replicate = async () => true, isReady = () => true, isConfigured = true } = {}) {
  const handlers = new Map();
  const services = {
    appLifecycle: { isReady },
    replication: { replicate: vi.fn(replicate), replicationResultCount: { value: 0 } },
    setting: { currentSettings: () => ({ isConfigured }) },
    conflict: {
      resolveByUserInteraction: {
        addHandler: (handler, priority) => handlers.set(handler, priority),
        removeHandler: (handler) => handlers.delete(handler),
      },
      resolveByDeletingRevision: vi.fn(async () => {}),
      queueCheckFor: vi.fn(async () => {}),
    },
    path: { path2id: async (path) => `id:${path}` },
    database: { localDatabase: { localDatabase: { get: async (_, { rev }) => ({ _revisions: histories[rev] }) } } },
  };
  const histories = {
    "1-a": { start: 1, ids: ["a"] },
    "2-c": { start: 2, ids: ["c", "b"] },
    "2-d": { start: 2, ids: ["d", "b"] },
  };
  const plugins = { "obsidian-livesync": { core: { services } } };
  return { app: { plugins: { plugins, enabledPlugins: new Set(Object.keys(plugins)) } }, services, handlers };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function sync(app, timeout = 30000) {
  const start = Date.now();
  const promise = new LiveSync(app).sync(timeout);
  await vi.advanceTimersByTimeAsync(timeout + 5000);
  return { result: await promise, start };
}

test("does not wait without LiveSync", async () => {
  expect(await new LiveSync({ plugins: { plugins: {}, enabledPlugins: new Set() } }).sync(30000)).toBe(true);
  expect(await new LiveSync({}).sync(30000)).toBe(true);
});

test("waits until LiveSync is ready", async () => {
  const readyAt = Date.now() + 9000;
  const { app, services } = fakeApp({ isReady: () => Date.now() >= readyAt, isConfigured: false });
  services.setting.currentSettings = () => ({ isConfigured: Date.now() >= readyAt });
  let isDone = false;
  const promise = new LiveSync(app).sync(30000).then((r) => ((isDone = true), r));
  await vi.advanceTimersByTimeAsync(8000);
  expect(isDone).toBe(false);
  expect(services.replication.replicate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(4000);
  expect(await promise).toBe(true);
});

test("waits until received notes are written", async () => {
  const { app, services } = fakeApp();
  const { replicationResultCount } = services.replication;
  replicationResultCount.value = 3;
  let isDone = false;
  const promise = new LiveSync(app).sync(30000).then((r) => ((isDone = true), r));
  await vi.advanceTimersByTimeAsync(5000);
  expect(isDone).toBe(false);
  replicationResultCount.value = 0;
  await vi.advanceTimersByTimeAsync(1000);
  expect(await promise).toBe(true);
});

test("tries again, and gives up offline", async () => {
  let attempts = 0;
  expect((await sync(fakeApp({ replicate: async () => ++attempts > 2 }).app)).result).toBe(true);
  expect((await sync(fakeApp({ replicate: async () => false }).app)).result).toBe(false);
  expect((await sync(fakeApp({ replicate: () => new Promise(() => {}) }).app)).result).toBe(false);
  expect((await sync(fakeApp({ replicate: () => Promise.reject(new Error()) }).app)).result).toBe(false);
});

test("does not block for good if LiveSync is not set up or unknown", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect((await sync(fakeApp({ isReady: () => false, isConfigured: false }).app)).result).toBe(true);
  const { app } = fakeApp();
  app.plugins.plugins["obsidian-livesync"] = { core: {} };
  expect((await sync(app)).result).toBe(true);
});

test("answers conflicts of independent versions only", async () => {
  const { app, services, handlers } = fakeApp();
  const liveSync = new LiveSync(app);
  liveSync.handleConflicts((path, left) => (path === "today.md" ? left : null));
  liveSync.handleConflicts(() => null);
  expect(handlers.size).toBe(1);
  const [[handler, priority]] = handlers;
  expect(priority).toBeLessThan(0);

  const conflict = (left, right) => ({ left: { rev: left }, right: { rev: right } });
  expect(await handler("other.md", conflict("1-a", "2-c"))).toBe(false);
  expect(await handler("today.md", conflict("2-c", "2-d"))).toBe(false);
  expect(services.conflict.resolveByDeletingRevision).not.toHaveBeenCalled();
  expect(await handler("today.md", conflict("1-a", "2-c"))).toBe(true);
  expect(services.conflict.resolveByDeletingRevision).toHaveBeenCalledWith("today.md", "1-a", "daily note");

  services.database.localDatabase.localDatabase.get = async (id) => {
    if (id === "id:new.md") throw new Error("missing");
    return id === "id:today.md" ? { _conflicts: ["1-a"] } : {};
  };
  expect(await liveSync.hasConflict("today.md")).toBe(true);
  expect(await liveSync.hasConflict("other.md")).toBe(false);
  expect(await liveSync.hasConflict("new.md")).toBe(false);

  liveSync.release();
  expect(handlers.size).toBe(0);
});
