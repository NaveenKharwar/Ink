import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  collectMissedReleases,
  compareSemver,
  consumeReloadHandoff,
  createVersionMonitor,
  fetchReleaseNotes,
  flushAndReload,
  parseConfigVersion,
  parseSemver,
  readLastSeenVersion,
  saveReloadHandoff,
  writeLastSeenVersion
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

test("parseSemver and compareSemver order versions accurately", () => {
  assert.deepEqual(parseSemver("0.17.0"), [0, 17, 0]);
  assert.deepEqual(parseSemver("v1.2.3"), [1, 2, 3]);
  assert.equal(parseSemver("development"), null);
  assert.ok(compareSemver("0.17.0", "0.9.3") > 0);
  assert.ok(compareSemver("0.9.3", "0.17.0") < 0);
  assert.equal(compareSemver("0.17.0", "0.17.0"), 0);
  assert.equal(compareSemver("development", "0.17.0"), 0);
});

test("collectMissedReleases returns every version in (from, to] newest first", () => {
  const notes = {
    "0.17.0": ["Latest change"],
    "0.16.0": ["Middle change"],
    "0.15.0": ["Older change"],
    "0.14.0": ["Already seen"],
    "0.18.0": ["Future release"]
  };
  assert.deepEqual(collectMissedReleases(notes, "0.14.0", "0.17.0"), [
    { version: "0.17.0", notes: ["Latest change"] },
    { version: "0.16.0", notes: ["Middle change"] },
    { version: "0.15.0", notes: ["Older change"] }
  ]);
  assert.deepEqual(collectMissedReleases(notes, "0.17.0", "0.17.0"), []);
  assert.deepEqual(collectMissedReleases(notes, "development", "0.17.0"), []);
});

test("last-seen version storage is scoped by writer and ignores errors", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v)
  };
  assert.equal(readLastSeenVersion("u1", storage), null);
  writeLastSeenVersion("u1", "0.16.0", storage);
  assert.equal(readLastSeenVersion("u1", storage), "0.16.0");
  assert.equal(readLastSeenVersion("u2", storage), null);

  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    }
  };
  assert.equal(readLastSeenVersion("u1", broken), null);
  assert.doesNotThrow(() => writeLastSeenVersion("u1", "0.17.0", broken));
});

test("flushAndReload handles buffer errors and sync timeouts without hanging", async () => {
  let reloaded = false;
  const errResult = await flushAndReload({
    userId: "u1",
    buffer: {
      unsynced: async () => {
        throw new Error("idb unavailable");
      }
    },
    syncAll: async () => ({ synced: 0, failed: 0 }),
    fromVersion: "0.16.0",
    toVersion: "0.17.0",
    reload: () => {
      reloaded = true;
    }
  });
  assert.equal(errResult, "error");
  assert.equal(reloaded, false);

  const piece: BufferedPiece = {
    key: "u1:p1",
    userId: "u1",
    id: "p1",
    state: new Uint8Array([1, 2]),
    serverVector: null,
    updatedAt: 1
  };
  const timeoutResult = await flushAndReload({
    userId: "u1",
    buffer: { unsynced: async () => [piece] },
    syncAll: () => new Promise(() => {}),
    fromVersion: "0.16.0",
    toVersion: "0.17.0",
    reload: () => {
      reloaded = true;
    },
    timeoutMs: 20
  });
  assert.equal(timeoutResult, "unsynced");
  assert.equal(reloaded, false);
});
