import assert from "node:assert/strict";
import { test } from "node:test";
import { tourFor } from "./tourState";

test("a walkthrough can run without browser storage", () => {
  const blocked = { configurable: true, get() { throw new Error("Storage disabled"); } };
  Object.defineProperties(globalThis, { sessionStorage: blocked, localStorage: blocked });
  const tour = tourFor("writer");
  tour.save("echoes");
  tour.finish("dismissed");
  assert.equal(tour.resume(), null);
  assert.equal(tour.invited(), true);
});

test("session progress is validated, separate from dismissal and isolated by writer", () => {
  const store = () => {
    const map = new Map<string, string>();
    return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => map.set(key, value), removeItem: (key: string) => map.delete(key) };
  };
  const session = store();
  const local = store();
  Object.defineProperties(globalThis, { sessionStorage: { value: session, configurable: true }, localStorage: { value: local, configurable: true } });
  const first = tourFor("a");
  const second = tourFor("b");
  session.setItem("ink:tour-step:a", "invalid");
  assert.equal(first.resume(), null);
  first.save("library");
  assert.equal(tourFor("a").resume(), "library");
  assert.equal(second.resume(), null);
  first.save(null);
  first.finish("completed");
  first.finish("dismissed");
  assert.equal(first.resume(), null);
  assert.equal(first.invited(), false);
  assert.equal(local.getItem("ink:tour:a"), "completed");
  assert.equal(second.invited(), true);
});
