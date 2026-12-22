/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

test("palm counts are sent only with a stored opt-in, without credentials or extra fields", async () => {
  const memory = new Map<string, string>();
  const requests: Array<{ path: string; init: RequestInit }> = [];
  const originalWindow = globalThis.window;
  const originalStorage = globalThis.localStorage;
  const originalFetch = globalThis.fetch;
  const originalNavigator = globalThis.navigator;
  Object.defineProperty(globalThis, "window", { configurable: true, value: { __INK_CONFIG__: { palmCountsEnabled: true } } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => memory.set(key, value) } });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "Android Chrome private-device-model" } });
  globalThis.fetch = (async (path: string | URL | Request, init?: RequestInit) => { requests.push({ path: String(path), init: init ?? {} }); return new Response(null, { status: 204 }); }) as typeof fetch;
  try {
    const { palmCountsCategories, readPalmCountsChoice, savePalmCountsChoice, sendPalmCounts } = await import("./palmCounts.ts");
    const counts = { contacts: 5, completed: 2, cancelled: 1, undo: 1 };
    memory.set("ink-palm-counts-v1:writer-a", "yes");
    assert.equal(readPalmCountsChoice("writer-a"), null);
    assert.deepEqual(palmCountsCategories("iPhone Safari"), { deviceFamily: "ios", browserFamily: "safari", filterVersion: "v2" });
    assert.equal(palmCountsCategories("Android Firefox").browserFamily, "firefox");
    assert.equal(palmCountsCategories("unknown").deviceFamily, "other");
    sendPalmCounts("writer-a", counts, "finger");
    assert.equal(requests.length, 0);
    assert.equal(savePalmCountsChoice("writer-a", "yes"), true);
    sendPalmCounts("writer-a", counts, "finger");
    sendPalmCounts("writer-b", counts, "pen");
    assert.equal(requests.length, 1);
    assert.equal(requests[0]?.path, "/api/experiments/palm");
    assert.equal(requests[0]?.init.credentials, "omit");
    assert.equal(requests[0]?.init.referrerPolicy, "no-referrer");
    assert.deepEqual(JSON.parse(String(requests[0]?.init.body)), { ...counts, inputMode: "finger", deviceFamily: "android", browserFamily: "chromium", filterVersion: "v2" });
    assert.equal(savePalmCountsChoice("writer-a", "no"), true);
    sendPalmCounts("writer-a", counts, "finger");
    assert.equal(requests.length, 1);
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => { throw new Error("unavailable"); }, setItem: () => { throw new Error("unavailable"); } } });
    assert.equal(savePalmCountsChoice("writer-a", "yes"), false);
    sendPalmCounts("writer-a", counts, "finger");
    assert.equal(requests.length, 1);
  } finally {
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalStorage });
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: originalNavigator });
    globalThis.fetch = originalFetch;
  }
});
