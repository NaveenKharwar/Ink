import assert from "node:assert/strict";
import { test } from "node:test";
import { createSearchController, type SearchState } from "./searchFetch";

type Row = { id: string };
type Response = { items: Row[]; close: Row[]; blended?: Row[] };
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));
function fixture(recent: Row[] = []) {
  const calls: Array<{ query: string; part?: "words"; signal: AbortSignal; answer: ReturnType<typeof deferred<Response>> }> = [];
  let scheduled: (() => void) | null = null;
  let state!: SearchState<Row>;
  const controller = createSearchController<Row>((query, signal, part) => {
    const answer = deferred<Response>();
    calls.push({ query, part, signal, answer });
    return answer.promise;
  }, (value) => { state = value; }, {
    set: (run, milliseconds) => { assert.equal(milliseconds, 120); scheduled = run; return 1 as unknown as ReturnType<typeof setTimeout>; },
    clear: () => { scheduled = null; }
  }, recent);
  return { controller, calls, state: () => state, tick: () => { const run = scheduled; scheduled = null; run?.(); } };
}

test("words start immediately and a 120ms meaning pause preserves selected piece identity", async () => {
  const f = fixture();
  f.controller.update("river");
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]?.part, "words");
  f.calls[0]!.answer.resolve({ items: [{ id: "words" }], close: [] });
  await flush();
  assert.equal(f.state().selectedId, "words");
  f.tick();
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1]?.part, undefined);
  f.calls[1]!.answer.resolve({ items: [], close: [], blended: [{ id: "meaning" }, { id: "words" }, { id: "words" }] });
  await flush();
  assert.deepEqual(f.state().rows.map((row) => row.id), ["meaning", "words"]);
  assert.equal(f.state().selectedId, "words");
  assert.equal(f.state().meaningLoading, false);
  f.controller.dispose();
});

test("combined results win over late words, including a failed late word request", async () => {
  for (const failed of [false, true]) {
    const f = fixture();
    f.controller.update("river");
    f.tick();
    f.calls[1]!.answer.resolve({ items: [], close: [], blended: [{ id: "meaning" }] });
    await flush();
    if (failed) f.calls[0]!.answer.reject(new Error("late failure"));
    else f.calls[0]!.answer.resolve({ items: [{ id: "late" }], close: [] });
    await flush();
    assert.deepEqual(f.state().rows, [{ id: "meaning" }]);
    assert.equal(f.state().failed, false);
    f.controller.dispose();
  }
});

test("obsolete generations, composition and disposal reject late results", async () => {
  const f = fixture();
  f.controller.update("first");
  f.tick();
  f.controller.update("intermediate", true);
  assert.ok(f.calls.every((call) => call.signal.aborted));
  f.tick();
  assert.equal(f.calls.length, 2);
  for (const call of f.calls) call.answer.resolve({ items: [{ id: "obsolete" }], close: [] });
  await flush();
  assert.deepEqual(f.state().rows, []);
  f.controller.update("committed");
  assert.equal(f.calls.length, 3);
  f.controller.dispose();
  f.calls[2]!.answer.resolve({ items: [{ id: "disposed" }], close: [] });
  await flush();
  assert.deepEqual(f.state().rows, []);
});

test("meaning failure keeps useful words even when words arrive after the failure", async () => {
  const f = fixture();
  f.controller.update("river");
  f.tick();
  f.calls[1]!.answer.reject(new Error("unavailable"));
  await flush();
  assert.equal(f.state().meaningLoading, false);
  f.calls[0]!.answer.resolve({ items: [{ id: "word fallback" }], close: [] });
  await flush();
  assert.deepEqual(f.state().rows, [{ id: "word fallback" }]);
  assert.equal(f.state().failed, false);
  f.controller.dispose();
});

test("a vanished selection clears rather than jumping to the same row number", async () => {
  const f = fixture();
  f.controller.update("river");
  f.calls[0]!.answer.resolve({ items: [{ id: "removed" }], close: [] });
  await flush();
  f.tick();
  f.calls[1]!.answer.resolve({ items: [], close: [], blended: [{ id: "visible" }] });
  await flush();
  assert.equal(f.state().selectedId, null);
  f.controller.move(-1);
  assert.equal(f.state().selectedId, "visible");
  f.controller.dispose();
});

test("recent pieces and legacy responses retain navigation and deduplicate", async () => {
  const f = fixture([{ id: "recent" }]);
  f.controller.update("");
  assert.equal(f.state().selectedId, "recent");
  assert.equal(f.calls.length, 0);
  f.controller.update("legacy");
  f.tick();
  f.calls[1]!.answer.resolve({ items: [{ id: "word" }], close: [{ id: "word" }, { id: "meaning" }] });
  await flush();
  assert.deepEqual(f.state().rows.map((row) => row.id), ["word", "meaning"]);
  f.controller.dispose();
});

test("setRecent populates an empty search opened before the library loads without interrupting typed queries", async () => {
  const f = fixture([]);
  f.controller.update("");
  assert.deepEqual(f.state().rows, []);
  f.controller.setRecent([{ id: "r1" }, { id: "r2" }]);
  assert.deepEqual(f.state().rows.map((row) => row.id), ["r1", "r2"]);
  assert.equal(f.state().selectedId, "r1");
  f.controller.update("rain");
  f.calls[0]!.answer.resolve({ items: [{ id: "hit" }], close: [] });
  await flush();
  f.controller.setRecent([{ id: "r3" }]);
  assert.deepEqual(f.state().rows.map((row) => row.id), ["hit"]);
  f.controller.update("");
  assert.deepEqual(f.state().rows.map((row) => row.id), ["r3"]);
  f.controller.dispose();
});
