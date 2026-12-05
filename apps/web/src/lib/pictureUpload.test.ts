import assert from "node:assert/strict";
import { test } from "node:test";
import { uploadPictureCopies } from "./pictureUpload";

test("a full picture is kept when its small copy has no space", async () => {
  const calls: string[] = [];
  const full = { code: "picture_space_full" };
  await uploadPictureCopies(
    async () => { calls.push("full"); },
    async () => { calls.push("small"); throw full; },
    (error) => error === full
  );
  assert.deepEqual(calls, ["full", "small"]);
});

test("full-picture and other small-copy failures are not hidden", async () => {
  const error = new Error("unavailable");
  let smallCalled = false;
  await assert.rejects(uploadPictureCopies(
    async () => { throw error; },
    async () => { smallCalled = true; },
    () => true
  ), error);
  assert.equal(smallCalled, false);
  await assert.rejects(uploadPictureCopies(
    async () => {},
    async () => { throw error; },
    () => false
  ), error);
});
