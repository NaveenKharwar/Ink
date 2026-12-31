import assert from "node:assert/strict";
import { test } from "node:test";
import { isStillBeingEdited, singleSweep, sweepStale } from "./queue.js";
import type { EmbeddingsRepo } from "./repo.js";
import { boundedAdmissions, MAX_EMBEDDING_JOBS } from "./admission.js";

test("the quiet window follows the most recent saved revision", () => {
  const now = Date.parse("2026-01-01T00:01:00Z");
  assert.equal(isStillBeingEdited("2026-01-01T00:00:31Z", 30, now), true);
  assert.equal(isStillBeingEdited("2026-01-01T00:00:30Z", 30, now), false);
  assert.equal(isStillBeingEdited("2026-01-01T00:01:01Z", 30, now), true);
  assert.equal(isStillBeingEdited(undefined, 30, now), true);
  assert.equal(isStillBeingEdited("invalid-private-timestamp", 30, now), true);
});

test("a sweep requests a bounded set and queues each returned piece", async () => {
  let requested = 0;
  const repo = { findStale: async (limit: number) => { requested = limit; return ["a", "b"]; } } as EmbeddingsRepo;
  const queued: string[] = [];
  assert.equal(await sweepStale(repo, async (id) => { queued.push(id); }, 2), 2);
  assert.equal(requested, 2);
  assert.deepEqual(queued, ["a", "b"]);
});

test("overlapping sweeps share one run and a failed run can retry", async () => {
  let calls = 0;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const sweep = singleSweep(async () => {
    calls++;
    if (calls === 1) { await wait; throw new Error("offline"); }
  });
  const first = sweep();
  const second = sweep();
  assert.equal(first, second);
  release();
  await assert.rejects(first, /offline/);
  assert.equal(calls, 1);
  await sweep();
  assert.equal(calls, 2);
});

test("admission promises are bounded and coalesced and recover after a failure", async () => {
  assert.equal(MAX_EMBEDDING_JOBS, 500);
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const seen: string[] = [];
  const enqueue = boundedAdmissions(async (id) => {
    seen.push(id);
    await wait;
    if (id === "one") throw new Error("synthetic failure");
  }, 2);
  const first = enqueue("one");
  const second = enqueue("two");
  await enqueue("one");
  await enqueue("three");
  assert.deepEqual(seen, ["one", "two"]);
  release();
  await assert.rejects(first, /synthetic failure/);
  await second;
  await enqueue("three");
  assert.deepEqual(seen, ["one", "two", "three"]);
});
