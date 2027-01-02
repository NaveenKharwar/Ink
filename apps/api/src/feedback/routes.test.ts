import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../app.js";
import type { VerifyToken } from "../auth.js";
import type { PiecesRepo } from "../pieces/repo.js";
import { memoryPicturesRepo } from "../pictures/repo.js";
import { memoryPictureStore } from "../pictures/store.js";
import { memoryRateLimits, LIMITS } from "../rate-limit.js";
import { memoryRelatedRepo } from "../related/repo.js";
import { memoryMailer, noMailer, resendMailer, terminalMailer, type Mail, type Mailer } from "../account/mail.js";
import { FEEDBACK_RECIPIENT, normalizeReplyEmail } from "./emails.js";
import { createFeedbackGuard, feedbackDedupeKey, type FeedbackGuardOptions } from "./guard.js";

const ASHA = "11111111-1111-4111-8111-111111111111";
const RAVI = "22222222-2222-4222-8222-222222222222";
const GHOST = "33333333-3333-4333-8333-333333333333";
const INJECTED = "44444444-4444-4444-8444-444444444444";

const verify: VerifyToken = async (token) => {
  if (!token.startsWith("token-")) throw new Error("bad token");
  return { userId: token.slice("token-".length) };
};
const noPieces = {} as PiecesRepo;

async function setup({
  mailer = memoryMailer() as Mailer,
  emails = {
    [ASHA]: "asha@example.com",
    [RAVI]: "ravi@example.com",
    [INJECTED]: "evil@example.com\r\nBcc: victim@example.com"
  } as Record<string, string | null>,
  enabled = true,
  guardOptions = {} as FeedbackGuardOptions,
  now = Date.now,
  limits = memoryRateLimits(now, LIMITS),
  logLines = undefined as string[] | undefined
} = {}) {
  let emailLookups = 0;
  const emailOf = async (userId: string) => {
    emailLookups += 1;
    return emails[userId] ?? null;
  };
  const guard = createFeedbackGuard({ now, ...guardOptions });
  const app = await buildApp({
    repo: noPieces,
    related: memoryRelatedRepo(noPieces),
    pictures: { store: memoryPictureStore(), repo: memoryPicturesRepo() },
    verify,
    limits,
    logger: logLines ? { write: (line) => { logLines.push(line); } } : false,
    feedback: { mailer, emailOf, enabled, guard }
  });
  const as = (userId: string) => ({ authorization: `Bearer token-${userId}` });
  return { app, as, mailer, guard, getEmailLookups: () => emailLookups };
}

test("unauthenticated feedback request is rejected with 401", async () => {
  const { app } = await setup();
  try {
    const res = await app.inject({
      method: "POST",
      url: "/api/feedback",
      payload: { kind: "feedback", topic: "general", message: "Helpful app for writing.", allowContact: false }
    });
    assert.equal(res.statusCode, 401);
  } finally {
    await app.close();
  }
});

test("feedback without contact permission skips email lookup and omits account identifiers", async () => {
  const mailer = memoryMailer();
  const { app, as, getEmailLookups } = await setup({ mailer });
  try {
    const res = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(ASHA),
      payload: {
        kind: "feedback",
        topic: "echoes",
        message: "बारिश वाली कविता के साथ पुरानी पंक्तियाँ बहुत काम आईं।",
        allowContact: false
      }
    });
    assert.equal(res.statusCode, 204);
    assert.equal(getEmailLookups(), 0);
    assert.equal(mailer.sent.length, 1);
    const mail = mailer.sent[0]!;
    assert.equal(mail.to, FEEDBACK_RECIPIENT);
    assert.equal(mail.subject, "[Ink Feedback · Echoes]");
    assert.equal(mail.replyTo, undefined);
    assert.ok(mail.text.includes("बारिश वाली कविता"));
    assert.ok(!mail.text.includes("asha@example.com"));
    assert.ok(!mail.text.includes(ASHA));
    assert.ok(!mail.html.includes("asha@example.com"));
    assert.ok(!mail.html.includes(ASHA));
  } finally {
    await app.close();
  }
});

test("feedback with contact permission fetches registered email server-side and sets replyTo", async () => {
  const mailer = memoryMailer();
  const { app, as, getEmailLookups } = await setup({ mailer });
  try {
    const res = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(ASHA),
      payload: {
        kind: "feedback",
        topic: "bug",
        message: "Toolbar flickers once after switching theme.",
        allowContact: true
      }
    });
    assert.equal(res.statusCode, 204);
    assert.equal(getEmailLookups(), 1);
    assert.equal(mailer.sent.length, 1);
    const mail = mailer.sent[0]!;
    assert.equal(mail.to, FEEDBACK_RECIPIENT);
    assert.equal(mail.subject, "[Ink Feedback · Bug]");
    assert.equal(mail.replyTo, "asha@example.com");
    assert.ok(mail.text.includes("asha@example.com"));
    assert.ok(!mail.text.includes(ASHA));
  } finally {
    await app.close();
  }
});

test("research volunteer requires explicit contact permission and delivers separate subject", async () => {
  const mailer = memoryMailer();
  const { app, as } = await setup({ mailer });
  try {
    const rejected = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(ASHA),
      payload: { kind: "research", note: "I write in Hindi and English.", allowContact: false }
    });
    assert.equal(rejected.statusCode, 400);
    assert.equal(mailer.sent.length, 0);

    const accepted = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(ASHA),
      payload: { kind: "research", note: "I write in Hindi and English.", allowContact: true }
    });
    assert.equal(accepted.statusCode, 204);
    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0]!.to, FEEDBACK_RECIPIENT);
    assert.equal(mailer.sent[0]!.subject, "[Ink Research Volunteer]");
    assert.equal(mailer.sent[0]!.replyTo, "asha@example.com");
    assert.ok(mailer.sent[0]!.text.includes("I write in Hindi and English."));
    assert.ok(mailer.sent[0]!.text.includes("not informed study consent"));
  } finally {
    await app.close();
  }
});

test("unexpected payload fields are rejected on both feedback and research", async () => {
  const mailer = memoryMailer();
  const { app, as } = await setup({ mailer });
  try {
    for (const payload of [
      { kind: "feedback", topic: "general", message: "Great writing space.", allowContact: false, email: "spoof@example.com" },
      { kind: "feedback", topic: "feature", message: "Please add export filter.", allowContact: false, userId: RAVI },
      { kind: "research", note: "Happy to help.", allowContact: true, extra: "unexpected" },
      { kind: "feedback", topic: "general", message: "Hi", allowContact: false }
    ]) {
      const res = await app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload });
      assert.equal(res.statusCode, 400);
    }
    assert.equal(mailer.sent.length, 0);
  } finally {
    await app.close();
  }
});

test("duplicates share the pending feedback quota check", async () => {
  let checks = 0;
  let start!: () => void;
  const started = new Promise<void>((resolve) => { start = resolve; });
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const mailer = memoryMailer();
  const { app, as, guard } = await setup({
    mailer,
    limits: {
      async allow(_userId, bucket) {
        if (bucket === "feedback") {
          checks++;
          start();
          await waiting;
        }
        return true;
      }
    }
  });
  try {
    const payload = { kind: "feedback", topic: "general", message: "Repeated feedback.", allowContact: false };
    const submit = () => app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload });
    const first = submit();
    await started;
    const activeDuringCheck = guard.stats().inFlightSize;
    const responses = Promise.all([first, submit()]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    release();
    assert.deepEqual((await responses).map((response) => response.statusCode), [204, 204]);
    assert.equal(activeDuringCheck, 1);
    assert.equal(checks, 1);
    assert.equal(guard.stats().globalUsed, 1);
    assert.equal(mailer.sent.length, 1);
  } finally {
    release();
    await app.close();
  }
});

test("concurrent duplicate submissions coalesce into a single email delivery", async () => {
  let markStarted!: () => void;
  const sendStarted = new Promise<void>((resolve) => { markStarted = resolve; });
  let releaseSend: (() => void) | undefined;
  const sent: Mail[] = [];
  const slowMailer: Mailer = {
    async send(mail) {
      markStarted();
      await new Promise<void>((resolve) => { releaseSend = resolve; });
      sent.push(mail);
    }
  };
  const { app, as } = await setup({ mailer: slowMailer });
  try {
    const payload = { kind: "feedback", topic: "general", message: "Double click test message.", allowContact: false };
    const first = app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload });
    const second = app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload });
    await sendStarted;
    releaseSend?.();
    const [r1, r2] = await Promise.all([first, second]);
    assert.equal(r1.statusCode, 204);
    assert.equal(r2.statusCode, 204);
    assert.equal(sent.length, 1);
  } finally {
    releaseSend?.();
    await app.close();
  }
});

test("changing contact permission or research note produces a distinct submission", async () => {
  const mailer = memoryMailer();
  const { app, as } = await setup({ mailer });
  try {
    const base = { kind: "feedback", topic: "general", message: "Same message different consent.", allowContact: false };
    assert.equal((await app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload: base })).statusCode, 204);
    // Exact duplicate is suppressed.
    assert.equal((await app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload: base })).statusCode, 204);
    assert.equal(mailer.sent.length, 1);

    // Changing allowContact to true delivers a new email with replyTo.
    assert.equal((await app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload: { ...base, allowContact: true } })).statusCode, 204);
    assert.equal(mailer.sent.length, 2);
    assert.equal(mailer.sent[1]!.replyTo, "asha@example.com");

    // Research note changes also produce distinct keys.
    assert.equal((await app.inject({ method: "POST", url: "/api/feedback", headers: as(RAVI), payload: { kind: "research", note: "English poems", allowContact: true } })).statusCode, 204);
    assert.equal((await app.inject({ method: "POST", url: "/api/feedback", headers: as(RAVI), payload: { kind: "research", note: "Hindi stories", allowContact: true } })).statusCode, 204);
    assert.equal(mailer.sent.length, 4);
  } finally {
    await app.close();
  }
});

test("failed delivery is not marked delivered, releases global quota, and remains retryable", async () => {
  let shouldFail = true;
  const sent: Mail[] = [];
  const flakyMailer: Mailer = {
    async send(mail) {
      if (shouldFail) throw new Error("Provider rejected asha@example.com with body text");
      sent.push(mail);
    }
  };
  const logLines: string[] = [];
  const { app, as, guard } = await setup({ mailer: flakyMailer, guardOptions: { globalMax: 1 }, logLines });
  try {
    const payload = { kind: "feedback", topic: "bug", message: "Sensitive retryable bug report.", allowContact: true };
    const dedupeKey = feedbackDedupeKey(ASHA, { kind: "feedback", topic: "bug", message: payload.message, allowContact: true });

    const failed = await app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload });
    assert.equal(failed.statusCode, 503);
    assert.equal(guard.stats().globalUsed, 0);
    assert.equal(guard.stats().deliveredSize, 0);

    // Verify sanitized error logging: operational code present, no message/email/hash/raw provider error.
    const joinedLogs = logLines.join("\n");
    assert.ok(joinedLogs.includes("feedback_delivery_failed"));
    assert.ok(!joinedLogs.includes("Sensitive retryable bug report"));
    assert.ok(!joinedLogs.includes("asha@example.com"));
    assert.ok(!joinedLogs.includes(dedupeKey));
    assert.ok(!joinedLogs.includes("Provider rejected"));

    shouldFail = false;
    const retried = await app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload });
    assert.equal(retried.statusCode, 204);
    assert.equal(sent.length, 1);
    assert.equal(guard.stats().globalUsed, 1);
  } finally {
    await app.close();
  }
});

test("unconfigured noMailer and disabled kill switch return 503 without silent success", async () => {
  const unconfigured = await setup({ mailer: noMailer });
  try {
    const res = await unconfigured.app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: unconfigured.as(ASHA),
      payload: { kind: "feedback", topic: "general", message: "Testing unconfigured mailer.", allowContact: false }
    });
    assert.equal(res.statusCode, 503);
  } finally {
    await unconfigured.app.close();
  }

  const mailer = memoryMailer();
  const disabled = await setup({ mailer, enabled: false });
  try {
    const res = await disabled.app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: disabled.as(ASHA),
      payload: { kind: "feedback", topic: "general", message: "Testing kill switch.", allowContact: true }
    });
    assert.equal(res.statusCode, 503);
    assert.equal(disabled.getEmailLookups(), 0);
    assert.equal(mailer.sent.length, 0);
  } finally {
    await disabled.app.close();
  }
});

test("missing account email when contact is permitted returns 404 and releases global quota", async () => {
  const mailer = memoryMailer();
  const { app, as, guard } = await setup({ mailer, guardOptions: { globalMax: 1 } });
  try {
    const res = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(GHOST),
      payload: { kind: "feedback", topic: "general", message: "Please follow up with me.", allowContact: true }
    });
    assert.equal(res.statusCode, 404);
    assert.equal(mailer.sent.length, 0);
    assert.equal(guard.stats().globalUsed, 0);
  } finally {
    await app.close();
  }
});

test("per-account rate limit (3/hour) and global daily safeguard enforce boundaries and reset", async () => {
  let time = 1_000_000;
  const mailer = memoryMailer();
  const { app, as } = await setup({ mailer, now: () => time, guardOptions: { globalMax: 4, globalWindowMs: 24 * 60 * 60_000 } });
  try {
    // 3 distinct submissions for ASHA succeed; 4th is blocked by per-account limit.
    for (let i = 1; i <= 3; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/api/feedback",
        headers: as(ASHA),
        payload: { kind: "feedback", topic: "general", message: `Message number ${i} from Asha.`, allowContact: false }
      });
      assert.equal(res.statusCode, 204);
    }
    const fourth = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(ASHA),
      payload: { kind: "feedback", topic: "general", message: "Message number 4 from Asha.", allowContact: false }
    });
    assert.equal(fourth.statusCode, 429);
    assert.equal(fourth.headers["retry-after"], "60");

    // RAVI uses the 4th global slot; RAVI's 2nd hits global daily cap (4/day).
    assert.equal((await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(RAVI),
      payload: { kind: "feedback", topic: "feature", message: "First message from Ravi.", allowContact: false }
    })).statusCode, 204);

    const globalBlocked = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(RAVI),
      payload: { kind: "feedback", topic: "feature", message: "Second message from Ravi.", allowContact: false }
    });
    assert.equal(globalBlocked.statusCode, 429);
    assert.equal(globalBlocked.json().error, "feedback_quota_reached");
    assert.equal(mailer.sent.length, 4);

    // Advance past 24 hours: both per-account and global windows reset.
    time += 24 * 60 * 60_000 + 1;
    assert.equal((await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(ASHA),
      payload: { kind: "feedback", topic: "general", message: "Next day message from Asha.", allowContact: false }
    })).statusCode, 204);
    assert.equal(mailer.sent.length, 5);
  } finally {
    await app.close();
  }
});

test("bounded deduplication storage evicts oldest entries and honors expiration", async () => {
  let time = 10_000;
  const mailer = memoryMailer();
  const { app, as, guard } = await setup({ mailer, now: () => time, guardOptions: { maxEntries: 2, dedupeWindowMs: 60_000 } });
  try {
    const m1 = { kind: "feedback", topic: "general", message: "First bounded dedupe entry.", allowContact: false };
    const m2 = { kind: "feedback", topic: "general", message: "Second bounded dedupe entry.", allowContact: false };
    const m3 = { kind: "feedback", topic: "general", message: "Third bounded dedupe entry.", allowContact: false };

    assert.equal((await app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload: m1 })).statusCode, 204);
    assert.equal((await app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload: m2 })).statusCode, 204);
    assert.equal((await app.inject({ method: "POST", url: "/api/feedback", headers: as(RAVI), payload: m3 })).statusCode, 204);

    assert.equal(guard.stats().deliveredSize, 2);
    assert.equal(mailer.sent.length, 3);

    // After expiration window, m2 is no longer suppressed.
    time += 60_001;
    assert.equal((await app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload: m2 })).statusCode, 204);
    assert.equal(mailer.sent.length, 4);
  } finally {
    await app.close();
  }
});

test("HTML injection is escaped and email header injection is rejected", async () => {
  const mailer = memoryMailer();
  const { app, as } = await setup({ mailer });
  try {
    const xss = `<script>alert("xss")</script> & 'quoted' <b>bold</b>`;
    const res = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(ASHA),
      payload: { kind: "feedback", topic: "bug", message: xss, allowContact: false }
    });
    assert.equal(res.statusCode, 204);
    const html = mailer.sent[0]!.html;
    assert.ok(!html.includes("<script>"));
    assert.ok(!html.includes("<b>bold</b>"));
    assert.ok(html.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;quoted&#39;"));

    // Malformed server-retrieved email with CR/LF header injection is rejected.
    const badReply = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: as(INJECTED),
      payload: { kind: "feedback", topic: "general", message: "Contact me please.", allowContact: true }
    });
    assert.equal(badReply.statusCode, 503);
    assert.equal(badReply.json().error, "contact_email_invalid");
    assert.equal(mailer.sent.length, 1);

    // Defense-in-depth: normalizeReplyEmail and resendMailer both reject CR/LF.
    assert.equal(normalizeReplyEmail("ok@example.com\nBcc: x@y.com"), null);
    assert.equal(normalizeReplyEmail("not-an-email"), null);
    assert.equal(normalizeReplyEmail("valid@example.com"), "valid@example.com");
    await assert.rejects(
      () => resendMailer("test-key").send({ to: "a@b.com", subject: "Hi\r\nBcc: x@y.com", text: "t", html: "<p>t</p>" }),
      /unsafe header/
    );
  } finally {
    await app.close();
  }
});

test("active in-flight deduplication entries are never evicted while delivery is pending", async () => {
  let markStarted!: () => void;
  const sendStarted = new Promise<void>((resolve) => { markStarted = resolve; });
  let releaseSend: (() => void) | undefined;
  const sent: Mail[] = [];
  const slowMailer: Mailer = {
    async send(mail) {
      markStarted();
      await new Promise<void>((resolve) => { releaseSend = resolve; });
      sent.push(mail);
    }
  };
  const { app, as, guard } = await setup({ mailer: slowMailer, guardOptions: { maxEntries: 1 } });
  try {
    const firstPayload = { kind: "feedback", topic: "general", message: "Pending in-flight feedback.", allowContact: false };
    const distinctPayload = { kind: "feedback", topic: "bug", message: "Distinct feedback while full.", allowContact: false };

    const first = app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload: firstPayload });
    await sendStarted;
    assert.equal(guard.stats().inFlightSize, 1);

    // Distinct request while in-flight map is at capacity fails with 503 instead of evicting the active pending entry.
    const rejected = await app.inject({ method: "POST", url: "/api/feedback", headers: as(RAVI), payload: distinctPayload });
    assert.equal(rejected.statusCode, 503);
    assert.equal(guard.stats().inFlightSize, 1);

    // Concurrent duplicate of the active pending entry still coalesces cleanly.
    const duplicate = app.inject({ method: "POST", url: "/api/feedback", headers: as(ASHA), payload: firstPayload });
    await new Promise((r) => setTimeout(r, 15));
    releaseSend?.();

    const [r1, r2] = await Promise.all([first, duplicate]);
    assert.equal(r1.statusCode, 204);
    assert.equal(r2.statusCode, 204);
    assert.equal(sent.length, 1);
    assert.equal(guard.stats().inFlightSize, 0);
  } finally {
    releaseSend?.();
    await app.close();
  }
});

test("terminalMailer prints synthetic feedback fixture cleanly with Reply-To", async () => {
  const chunks: string[] = [];
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  }) as typeof process.stdout.write;
  try {
    await terminalMailer().send({
      to: FEEDBACK_RECIPIENT,
      subject: "[Ink Feedback · General]",
      replyTo: "synthetic-writer@example.invalid",
      text: "Synthetic fixture feedback message.",
      html: "<p>Synthetic fixture feedback message.</p>"
    });
  } finally {
    process.stdout.write = origWrite;
  }
  const output = chunks.join("");
  assert.ok(output.includes("hello@withink.app"));
  assert.ok(output.includes("Reply-To: synthetic-writer@example.invalid"));
  assert.ok(output.includes("Synthetic fixture feedback message."));
});
