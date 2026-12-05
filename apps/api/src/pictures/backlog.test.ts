import assert from "node:assert/strict";
import { test } from "node:test";
import { memoryMailer } from "../account/mail.js";
import { backlogAlert, type PictureBacklog } from "./backlog.js";

test("a sustained backlog sends aggregate-only email with a daily repeat", async () => {
  let time = Date.parse("2026-01-01T00:00:00Z");
  const mailer = memoryMailer();
  const check = backlogAlert(mailer, "operator@example.test", () => time);
  const large: PictureBacklog = { files: 3, bytes: 105 * 1024 * 1024, unknownSizes: 1, oldest: new Date(time) };
  await check(large);
  time += 15 * 60_000 - 1;
  await check(large);
  assert.equal(mailer.sent.length, 0);
  time++;
  await check(large);
  assert.equal(mailer.sent.length, 1);
  assert.match(mailer.sent[0]!.text, /Queued files: 3/);
  assert.match(mailer.sent[0]!.text, /Files with unknown size: 1/);
  await check(large);
  assert.equal(mailer.sent.length, 1);
  time += 24 * 60 * 60_000;
  await check(large);
  assert.equal(mailer.sent.length, 2);
});

test("a cleared backlog resets the sustained period and failed mail is retried", async () => {
  let time = Date.parse("2026-01-05T00:00:00Z");
  let attempts = 0;
  const check = backlogAlert({ send: async () => { if (++attempts === 1) throw new Error("offline"); } }, "operator@example.test", () => time);
  const old: PictureBacklog = { files: 1, bytes: 5, unknownSizes: 0, oldest: new Date(time - 49 * 60 * 60_000) };
  const empty: PictureBacklog = { files: 0, bytes: 0, unknownSizes: 0, oldest: null };
  await check(old);
  time += 15 * 60_000;
  await assert.rejects(check(old), /offline/);
  await check(old);
  assert.equal(attempts, 2);
  await check(empty);
  await check(old);
  assert.equal(attempts, 2);
  time += 15 * 60_000;
  await check(old);
  assert.equal(attempts, 3);
});

test("unknown storage size triggers an alert when it persists", async () => {
  let time = Date.parse("2026-01-01T00:00:00Z");
  const mailer = memoryMailer();
  const check = backlogAlert(mailer, "operator@example.test", () => time);
  const unknown: PictureBacklog = { files: 1, bytes: 0, unknownSizes: 1, oldest: new Date(time) };
  await check(unknown);
  time += 15 * 60_000;
  await check(unknown);
  assert.equal(mailer.sent.length, 1);
});
