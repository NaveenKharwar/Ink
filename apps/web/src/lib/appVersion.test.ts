import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  consumeReloadHandoff,
  createVersionMonitor,
  fetchReleaseNotes,
  flushAndReload,
  parseConfigVersion,
  saveReloadHandoff
} from "./appVersion";
import type { BufferedPiece } from "./buffer";

test("parseConfigVersion extracts the version from both dev and container config.js", () => {
  assert.equal(parseConfigVersion('window.__INK_CONFIG__ = { version: "development" };'), "development");
  assert.equal(
    parseConfigVersion(
      'window.__INK_CONFIG__ = Object.freeze({\n  supabaseUrl: "https://x.supabase.co",\n  supabaseAnonKey: "abc",\n  version: "0.3.0"\n});'
    ),
    "0.3.0"
  );
  assert.equal(parseConfigVersion("window.__INK_CONFIG__ = {};"), null);
});

test("version monitor skips offline checks, backs off on failures, and keeps an update available", async () => {
  let online = false;
  let calls = 0;
  let readyVersion: string | null = null;

  const monitor = createVersionMonitor({
    currentVersion: "0.2.0",
    isOnline: () => online,
    baseIntervalMs: 1000,
    fetchVersion: async () => {
      calls++;
      if (calls <= 2) throw new Error("network down");
      if (calls === 3) return "0.3.0";
      throw new Error("later outage");
    },
    onUpdateReady: (v) => {
      readyVersion = v;
    }
  });

  // Offline: skipped.
  assert.equal(await monitor.check(), null);
  assert.equal(calls, 0);

  // Online failures: exponential backoff.
  online = true;
  await monitor.check();
  assert.equal(monitor.failureCount(), 1);
  assert.equal(monitor.nextDelayMs(), 2000);

  await monitor.check();
  assert.equal(monitor.failureCount(), 2);
  assert.equal(monitor.nextDelayMs(), 4000);

  // Recovers and detects newer version.
  await monitor.check();
  assert.equal(monitor.failureCount(), 0);
  assert.equal(monitor.nextDelayMs(), 1000);
  assert.equal(readyVersion, "0.3.0");
  assert.equal(monitor.detectedVersion(), "0.3.0");

  // Later outage does not clear the already-detected update.
  await monitor.check();
  assert.equal(monitor.detectedVersion(), "0.3.0");
});

test("flushAndReload waits until locally buffered writing is saved before reloading", async () => {
  const piece: BufferedPiece = {
    key: "u1:p1",
    userId: "u1",
    id: "p1",
    state: new Uint8Array([1, 2]),
    serverVector: null,
    updatedAt: 1
  };
  let buffered: BufferedPiece[] = [piece];
  let reloaded = false;
  const store = new Map<string, string>();
  const storage = {
    setItem: (k: string, v: string) => store.set(k, v),
    getItem: (k: string) => store.get(k) ?? null,
    removeItem: (k: string) => store.delete(k)
  };

  // First attempt fails to sync: must not reload.
  const first = await flushAndReload({
    userId: "u1",
    buffer: { unsynced: async () => buffered },
    syncAll: async () => ({ synced: 0, failed: 1 }),
    fromVersion: "0.2.0",
    toVersion: "0.3.0",
    reload: () => {
      reloaded = true;
    },
    storage
  });
  assert.equal(first, "unsynced");
  assert.equal(reloaded, false);

  // Second attempt flushes the buffer and reloads with handoff saved.
  const second = await flushAndReload({
    userId: "u1",
    buffer: { unsynced: async () => buffered },
    syncAll: async () => {
      buffered = [];
      return { synced: 1, failed: 0 };
    },
    fromVersion: "0.2.0",
    toVersion: "0.3.0",
    reload: () => {
      reloaded = true;
    },
    storage
  });
  assert.equal(second, "reloaded");
  assert.equal(reloaded, true);

  // Handoff is consumed once on the new version.
  assert.deepEqual(consumeReloadHandoff("0.3.0", storage), { from: "0.2.0", to: "0.3.0" });
  assert.equal(consumeReloadHandoff("0.3.0", storage), null);

  // Same-version reload does not show "What's new".
  saveReloadHandoff({ from: "0.3.0", to: "0.3.0" }, storage);
  assert.equal(consumeReloadHandoff("0.3.0", storage), null);
});

test("fetchReleaseNotes consumes the repo release-notes.json for the current version.txt and handles errors", async () => {
  const version = readFileSync(new URL("../../../../version.txt", import.meta.url), "utf8").trim();
  const rawNotes = readFileSync(new URL("../../public/release-notes.json", import.meta.url), "utf8");
  const expected = JSON.parse(rawNotes)[version] as string[];

  const okFetch = (async () => ({
    ok: true,
    json: async () => JSON.parse(rawNotes)
  })) as unknown as typeof fetch;

  const loaded = await fetchReleaseNotes(version, okFetch);
  assert.ok(loaded.length > 0, `Expected release notes for ${version}`);
  assert.deepEqual(loaded, expected);

  // Unknown version, HTTP error, and invalid JSON return an empty list safely.
  assert.deepEqual(await fetchReleaseNotes("9.9.9", okFetch), []);
  assert.deepEqual(
    await fetchReleaseNotes(version, (async () => ({ ok: false })) as unknown as typeof fetch),
    []
  );
  assert.deepEqual(
    await fetchReleaseNotes(
      version,
      (async () => ({
        ok: true,
        json: async () => {
          throw new SyntaxError("invalid json");
        }
      })) as unknown as typeof fetch
    ),
    []
  );
});
