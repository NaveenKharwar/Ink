import assert from "node:assert/strict";
import { test } from "node:test";
import type { RelatedNote, RelatedResponse } from "@ink/schemas";
import { AFTER_SAVE_MS, AFTER_VECTOR_MS, createRelatedLoader, type RelatedState, type TimerHandle } from "./relatedFetch";

const note = (id: string, line = `Line for ${id}`): RelatedNote => ({
  id,
  title: null,
  lines: [line],
  language: "en",
  style: "poem",
  createdAt: "2025-01-01T00:00:00.000Z",
  updatedAt: "2025-01-01T00:00:00.000Z"
});

const response = (overrides: Partial<RelatedResponse> = {}): RelatedResponse => ({
  related: [],
  forgotten: [],
  loose: [],
  looked: true,
  keptOut: false,
  ...overrides
});

class FakeClock {
  nowMs = 0;
  private nextId = 1;
  private timers = new Map<number, { due: number; fn: () => void }>();

  now = () => this.nowMs;

  setTimer = (fn: () => void, ms: number): TimerHandle => {
    const id = this.nextId++;
    this.timers.set(id, { due: this.nowMs + ms, fn });
    return id as unknown as TimerHandle;
  };

  clearTimer = (handle: TimerHandle) => {
    this.timers.delete(handle as unknown as number);
  };

  pendingCount() {
    return this.timers.size;
  }

  advance(ms: number) {
    const target = this.nowMs + ms;
    while (true) {
      let nextEntry: [number, { due: number; fn: () => void }] | null = null;
      for (const entry of this.timers.entries()) {
        if (entry[1].due <= target && (!nextEntry || entry[1].due < nextEntry[1].due)) {
          nextEntry = entry;
        }
      }
      if (!nextEntry) break;
      const [id, item] = nextEntry;
      this.timers.delete(id);
      this.nowMs = item.due;
      item.fn();
    }
    this.nowMs = target;
  }
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("initial render with Echoes closed does not fetch or consume Forgotten rest eligibility", async () => {
  const clock = new FakeClock();
  const requests: string[] = [];
  const forgottenShown = new Map<string, string>();

  const loader = createRelatedLoader(
    {
      fetchRelated: async (pieceId) => {
        requests.push(pieceId);
        forgottenShown.set("old-1", pieceId);
        return response({ forgotten: [note("old-1")] });
      },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    () => undefined
  );

  loader.update({ pieceId: "p1", exists: true, visible: false });
  await flush();

  assert.deepEqual(requests, []);
  assert.equal(forgottenShown.size, 0);
  assert.equal(loader.state().loading, false);
  assert.equal(loader.state().onServer, true);
  loader.dispose();
});

test("opening Echoes fetches immediately and returns current suggestions", async () => {
  const clock = new FakeClock();
  const requests: string[] = [];
  let latest: RelatedState | null = null;

  const loader = createRelatedLoader(
    {
      fetchRelated: async (pieceId) => {
        requests.push(pieceId);
        return response({ related: [note("r1")], forgotten: [note("f1")] });
      },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    (s) => {
      latest = s;
    }
  );

  loader.update({ pieceId: "p1", exists: true, visible: false });
  assert.deepEqual(requests, []);

  loader.update({ pieceId: "p1", exists: true, visible: true });
  assert.equal(loader.state().loading, true);
  await flush();

  assert.deepEqual(requests, ["p1"]);
  assert.equal(latest!.ready, true);
  assert.equal(latest!.loading, false);
  assert.deepEqual(latest!.forgotten.map((n) => n.id), ["f1"]);
  assert.deepEqual(latest!.related.map((n) => n.id), ["r1"]);
  loader.dispose();
});

test("saving while Echoes is closed does not fetch or schedule background timers, then opening refreshes", async () => {
  const clock = new FakeClock();
  const requests: string[] = [];

  const loader = createRelatedLoader(
    {
      fetchRelated: async (pieceId) => {
        requests.push(pieceId);
        return response({ related: [note("r1")] });
      },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    () => undefined
  );

  loader.update({ pieceId: "p1", exists: false, visible: false });
  loader.noteSaved("p1");
  assert.equal(loader.state().onServer, true);
  assert.equal(clock.pendingCount(), 0);

  clock.advance(AFTER_VECTOR_MS + 1000);
  await flush();
  assert.deepEqual(requests, []);

  loader.update({ pieceId: "p1", exists: false, visible: true });
  await flush();
  assert.deepEqual(requests, ["p1"]);
  assert.equal(loader.state().ready, true);
  loader.dispose();
});

test("saving while Echoes is open triggers after-save and after-vector refreshes", async () => {
  const clock = new FakeClock();
  const requests: string[] = [];

  const loader = createRelatedLoader(
    {
      fetchRelated: async (pieceId) => {
        requests.push(pieceId);
        return response({ related: [note(`r-${requests.length}`)] });
      },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    () => undefined
  );

  loader.update({ pieceId: "p1", exists: true, visible: true });
  await flush();
  assert.equal(requests.length, 1);

  loader.noteSaved("p1");
  assert.equal(clock.pendingCount(), 2);

  clock.advance(AFTER_SAVE_MS);
  await flush();
  assert.equal(requests.length, 2);

  clock.advance(AFTER_VECTOR_MS - AFTER_SAVE_MS);
  await flush();
  assert.equal(requests.length, 3);
  assert.equal(clock.pendingCount(), 0);
  loader.dispose();
});

test("closing Echoes before a scheduled refresh cancels pending timers and prevents background fetches", async () => {
  const clock = new FakeClock();
  const requests: string[] = [];

  const loader = createRelatedLoader(
    {
      fetchRelated: async (pieceId) => {
        requests.push(pieceId);
        return response({ forgotten: [note("f1")] });
      },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    () => undefined
  );

  loader.update({ pieceId: "p1", exists: true, visible: true });
  await flush();
  assert.equal(requests.length, 1);

  loader.noteSaved("p1");
  assert.equal(clock.pendingCount(), 2);

  loader.update({ pieceId: "p1", exists: true, visible: false });
  assert.equal(clock.pendingCount(), 0);

  clock.advance(AFTER_VECTOR_MS + 1000);
  await flush();
  assert.equal(requests.length, 1);
  loader.dispose();
});

test("closing Echoes during an in-flight request aborts it and ignores late responses", async () => {
  const clock = new FakeClock();
  let aborted = false;
  let resolveFetch!: (res: RelatedResponse) => void;

  const loader = createRelatedLoader(
    {
      fetchRelated: (_pieceId, signal) =>
        new Promise<RelatedResponse>((resolve) => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
          resolveFetch = resolve;
        }),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    () => undefined
  );

  loader.update({ pieceId: "p1", exists: true, visible: true });
  assert.equal(loader.state().loading, true);

  loader.update({ pieceId: "p1", exists: true, visible: false });
  assert.equal(aborted, true);
  assert.equal(loader.state().loading, false);

  resolveFetch(response({ related: [note("late")] }));
  await flush();
  assert.equal(loader.state().ready, false);
  assert.deepEqual(loader.state().related, []);
  loader.dispose();
});

test("reopening Echoes preserves cached results without flashing loading and refreshes fresh data", async () => {
  const clock = new FakeClock();
  let resolveSecond!: (res: RelatedResponse) => void;
  let call = 0;

  const loader = createRelatedLoader(
    {
      fetchRelated: () => {
        call += 1;
        if (call === 1) return Promise.resolve(response({ related: [note("cached")] }));
        return new Promise<RelatedResponse>((resolve) => {
          resolveSecond = resolve;
        });
      },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    () => undefined
  );

  loader.update({ pieceId: "p1", exists: true, visible: true });
  await flush();
  assert.deepEqual(loader.state().related.map((n) => n.id), ["cached"]);

  loader.update({ pieceId: "p1", exists: true, visible: false });
  assert.deepEqual(loader.state().related.map((n) => n.id), ["cached"]);

  loader.update({ pieceId: "p1", exists: true, visible: true });
  assert.equal(loader.state().loading, false);
  assert.deepEqual(loader.state().related.map((n) => n.id), ["cached"]);

  resolveSecond(response({ related: [note("fresh")] }));
  await flush();
  assert.deepEqual(loader.state().related.map((n) => n.id), ["fresh"]);
  loader.dispose();
});

test("reopening Echoes within 50 s of a closed save still runs the remaining after-vector refresh", async () => {
  const clock = new FakeClock();
  const requests: string[] = [];

  const loader = createRelatedLoader(
    {
      fetchRelated: async (pieceId) => {
        requests.push(pieceId);
        return response({ related: [note(`r-${requests.length}`)] });
      },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    () => undefined
  );

  loader.update({ pieceId: "p1", exists: true, visible: false });
  loader.noteSaved("p1");
  clock.advance(10_000);
  assert.equal(requests.length, 0);

  loader.update({ pieceId: "p1", exists: true, visible: true });
  await flush();
  assert.equal(requests.length, 1);

  clock.advance(AFTER_VECTOR_MS - 10_000);
  await flush();
  assert.equal(requests.length, 2);
  loader.dispose();
});

test("switching active pieces clears stale suggestions, aborts previous request, and respects closed visibility", async () => {
  const clock = new FakeClock();
  const requests: string[] = [];
  let resolveA!: (res: RelatedResponse) => void;
  let abortedA = false;

  const loader = createRelatedLoader(
    {
      fetchRelated: (pieceId, signal) => {
        requests.push(pieceId);
        if (pieceId === "pA") {
          return new Promise<RelatedResponse>((resolve) => {
            signal.addEventListener("abort", () => {
              abortedA = true;
            });
            resolveA = resolve;
          });
        }
        return Promise.resolve(response({ related: [note("from-B")] }));
      },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    () => undefined
  );

  loader.update({ pieceId: "pA", exists: true, visible: true });
  loader.update({ pieceId: "pB", exists: true, visible: false });
  assert.equal(abortedA, true);
  assert.deepEqual(requests, ["pA"]);
  assert.equal(loader.state().ready, false);
  assert.deepEqual(loader.state().related, []);

  resolveA(response({ related: [note("stale-from-A")] }));
  await flush();
  assert.deepEqual(loader.state().related, []);

  loader.update({ pieceId: "pB", exists: true, visible: true });
  await flush();
  assert.deepEqual(requests, ["pA", "pB"]);
  assert.deepEqual(loader.state().related.map((n) => n.id), ["from-B"]);
  loader.dispose();
});

test("dispose cancels pending timers and aborts in-flight requests", async () => {
  const clock = new FakeClock();
  let aborted = false;

  const loader = createRelatedLoader(
    {
      fetchRelated: (_pieceId, signal) =>
        new Promise<RelatedResponse>(() => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
        }),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    () => undefined
  );

  loader.update({ pieceId: "p1", exists: true, visible: true });
  loader.noteSaved("p1");
  assert.equal(clock.pendingCount(), 2);

  loader.dispose();
  assert.equal(aborted, true);
  assert.equal(clock.pendingCount(), 0);
});

test("Forgotten piece stays available for Piece B when Piece A was opened and saved with Echoes closed", async () => {
  const clock = new FakeClock();
  const restByPiece = new Map<string, string>(); // forgottenId -> shownForPieceId

  const serverRelated = async (pieceId: string): Promise<RelatedResponse> => {
    const restingElsewhere = restByPiece.has("old-poem") && restByPiece.get("old-poem") !== pieceId;
    const forgotten = restingElsewhere ? [] : [note("old-poem")];
    if (forgotten.length > 0) restByPiece.set("old-poem", pieceId);
    return response({ forgotten });
  };

  const loader = createRelatedLoader(
    {
      fetchRelated: serverRelated,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now
    },
    () => undefined
  );

  // Writer opens and edits Piece A with Echoes closed.
  loader.update({ pieceId: "piece-A", exists: true, visible: false });
  loader.noteSaved("piece-A");
  clock.advance(AFTER_VECTOR_MS + 1000);
  await flush();
  assert.equal(restByPiece.has("old-poem"), false);

  // Writer moves to Piece B and opens Echoes: old-poem was never consumed by Piece A.
  loader.update({ pieceId: "piece-B", exists: true, visible: true });
  await flush();
  assert.deepEqual(loader.state().forgotten.map((n) => n.id), ["old-poem"]);
  assert.equal(restByPiece.get("old-poem"), "piece-B");
  loader.dispose();
});
