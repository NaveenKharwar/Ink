import assert from "node:assert/strict";
import { test } from "node:test";
import {
  NOT_READING,
  besideStorageKey,
  clearBesideState,
  clearWriterBesideStates,
  readBesideState,
  readingReducer,
  tabFor,
  writeBesideState,
  type BesideTab
} from "./reading";

const tab = (id: string): BesideTab => ({ id, title: id, createdAt: "2025-08-10T00:00:00Z" });
const open = (ids: string[]) => ids.reduce((s, id) => readingReducer(s, { type: "open", tab: tab(id) }), NOT_READING);

test("opening a piece adds a tab and makes it the one being read; opening it again adds nothing", () => {
  const s = open(["a", "b"]);
  assert.deepEqual(s.tabs.map((t) => t.id), ["a", "b"]);
  assert.equal(s.active, "b");
  const again = readingReducer(s, { type: "open", tab: tab("a") });
  assert.equal(again.tabs.length, 2);
  assert.equal(again.active, "a");
});

test("closing the open tab moves to the last one; closing another keeps the open one; closing the last ends reading", () => {
  const s = open(["a", "b", "c"]);
  assert.equal(readingReducer(s, { type: "close", id: "c" }).active, "b");
  assert.equal(readingReducer(s, { type: "close", id: "a" }).active, "c");
  assert.deepEqual(readingReducer(open(["a"]), { type: "close", id: "a" }), NOT_READING);
});

test("asking for the menu when it has no room beside the paper puts the paper away, tabs kept; closing the menu brings it back", () => {
  const s = open(["a", "b"]);
  const away = readingReducer(s, { type: "menuOpened", takesRoom: true });
  assert.equal(away.away, true);
  assert.deepEqual(away.tabs, s.tabs);
  assert.equal(readingReducer(away, { type: "menuClosed" }).away, false);
  // Opening the menu when there is room for both changes nothing.
  assert.equal(readingReducer(s, { type: "menuOpened", takesRoom: false }), s);
});

test("reading a piece again shows the paper again, and closing the last tab forgets 'away'", () => {
  const away = readingReducer(open(["a"]), { type: "menuOpened", takesRoom: true });
  assert.equal(readingReducer(away, { type: "open", tab: tab("b") }).away, false);
  assert.equal(readingReducer(away, { type: "close", id: "a" }).away, false);
});

test("moving to another piece clears everything", () => {
  const away = readingReducer(open(["a", "b"]), { type: "menuOpened", takesRoom: true });
  assert.deepEqual(readingReducer(away, { type: "clear" }), NOT_READING);
});

test("a tab is named by the piece's title, else its first line, else Untitled", () => {
  const base = { id: "x", createdAt: "2025-08-10T00:00:00Z" };
  assert.equal(tabFor({ ...base, title: " Rain ", lines: ["a line"] }).title, "Rain");
  const long = "A long first line that goes on and on and on";
  assert.equal(tabFor({ ...base, title: null, lines: [long] }).title, long.slice(0, 32));
  assert.equal(tabFor({ ...base, title: null, lines: [] }).title, "Untitled");
});

test("asking for the panel puts the reading paper away, and closing the panel brings it back", () => {
  const reading = open(["a", "b"]);
  const away = readingReducer(reading, { type: "panelOpened" });
  assert.equal(away.away, true);
  assert.equal(away.tabs.length, 2);
  assert.equal(readingReducer(away, { type: "panelClosed" }).away, false);
  // Nothing to put away when nothing is being read.
  assert.equal(readingReducer(NOT_READING, { type: "panelOpened" }), NOT_READING);
});

test("a sheet that did not put the paper away cannot bring it back", () => {
  const byPanel = readingReducer(open(["a"]), { type: "panelOpened" });
  assert.equal(byPanel.awayBy, "panel");
  assert.equal(readingReducer(byPanel, { type: "menuClosed" }).away, true);
  assert.equal(readingReducer(byPanel, { type: "panelClosed" }).away, false);
  const byMenu = readingReducer(open(["a"]), { type: "menuOpened", takesRoom: true });
  assert.equal(byMenu.awayBy, "menu");
  assert.equal(readingReducer(byMenu, { type: "panelClosed" }).away, true);
  assert.equal(readingReducer(byMenu, { type: "menuClosed" }).away, false);
});

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
    map
  };
}

const A_ID = "3f0c7a52-8b1e-4d2a-9c3e-5a6b7c8d9e01";
const B_ID = "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

test("hydrate restores valid tabs and picks first tab when active is missing", () => {
  const tabs = [tab(A_ID), tab(B_ID)];
  const restored = readingReducer(NOT_READING, { type: "hydrate", tabs, active: B_ID });
  assert.equal(restored.active, B_ID);
  assert.equal(restored.away, false);
  const fallback = readingReducer(NOT_READING, { type: "hydrate", tabs, active: "missing" });
  assert.equal(fallback.active, A_ID);
  assert.deepEqual(readingReducer(restored, { type: "hydrate", tabs: [], active: null }), NOT_READING);
});

test("beside session storage scopes by writer and piece, validates payloads, and clears per writer", () => {
  const store = memoryStorage();
  const writerA = "writer-a";
  const writerB = "writer-b";
  const piece1 = "piece-1";
  const piece2 = "piece-2";

  writeBesideState(writerA, piece1, {
    tabs: [
      { id: A_ID.toUpperCase(), title: "Rain poem", createdAt: "2025-08-10T00:00:00Z" },
      { id: B_ID, title: "Monsoon note", createdAt: "2025-08-11T00:00:00Z" }
    ],
    active: B_ID.toUpperCase()
  }, store);

  assert.deepEqual(readBesideState(writerA, piece1, store), {
    tabs: [
      { id: A_ID, title: "Rain poem", createdAt: "2025-08-10T00:00:00Z" },
      { id: B_ID, title: "Monsoon note", createdAt: "2025-08-11T00:00:00Z" }
    ],
    active: B_ID
  });
  assert.deepEqual(readBesideState(writerA, piece2, store), { tabs: [], active: null });
  assert.deepEqual(readBesideState(writerB, piece1, store), { tabs: [], active: null });

  // Malformed entries and invalid UUIDs are ignored safely.
  store.setItem(besideStorageKey(writerA, piece2), JSON.stringify({
    tabs: [
      { id: "not-a-uuid", title: "Bad", createdAt: "2025-08-10T00:00:00Z" },
      { id: A_ID, title: "  ", createdAt: "2025-08-10T00:00:00Z" },
      { id: A_ID, title: "Duplicate", createdAt: "2025-08-10T00:00:00Z" },
      { id: B_ID, title: "Bad date", createdAt: "invalid" }
    ],
    active: "missing"
  }));
  assert.deepEqual(readBesideState(writerA, piece2, store), {
    tabs: [{ id: A_ID, title: "Untitled", createdAt: "2025-08-10T00:00:00Z" }],
    active: A_ID
  });

  // Clearing writerA keeps writerB untouched.
  writeBesideState(writerB, piece1, { tabs: [{ id: A_ID, title: "Other", createdAt: "2025-08-10T00:00:00Z" }], active: A_ID }, store);
  clearWriterBesideStates(writerA, store);
  assert.deepEqual(readBesideState(writerA, piece1, store), { tabs: [], active: null });
  assert.deepEqual(readBesideState(writerA, piece2, store), { tabs: [], active: null });
  assert.equal(readBesideState(writerB, piece1, store).tabs.length, 1);

  clearBesideState(writerB, piece1, store);
  assert.deepEqual(readBesideState(writerB, piece1, store), { tabs: [], active: null });
});

test("beside session storage handles corrupted JSON and throwing storage safely", () => {
  const store = memoryStorage();
  store.setItem(besideStorageKey("w", "p"), "{not json");
  assert.deepEqual(readBesideState("w", "p", store), { tabs: [], active: null });

  const broken = {
    get length(): number { throw new Error("blocked"); },
    key: () => { throw new Error("blocked"); },
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
    removeItem: () => { throw new Error("blocked"); }
  };
  assert.deepEqual(readBesideState("w", "p", broken), { tabs: [], active: null });
  assert.doesNotThrow(() => writeBesideState("w", "p", { tabs: [tab(A_ID)], active: A_ID }, broken));
  assert.doesNotThrow(() => clearBesideState("w", "p", broken));
  assert.doesNotThrow(() => clearWriterBesideStates("w", broken));
});
