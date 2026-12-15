import assert from "node:assert/strict";
import { test } from "node:test";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { buildApp } from "../app.js";
import type { VerifyToken } from "../auth.js";
import { memoryExportRepo } from "../export/repo.js";
import type { PiecesRepo } from "../pieces/repo.js";
import { memoryPicturesRepo } from "../pictures/repo.js";
import { memoryPictureStore } from "../pictures/store.js";
import { memoryRateLimits } from "../rate-limit.js";
import { memoryRelatedRepo } from "../related/repo.js";
import { canEnableDevAuth, DevAuthError, isLoopbackClientIp, isLoopbackUrl, supabaseDevAuthProvider, type DevAuthDeps } from "./dev-auth.js";
import { memoryMailer, noMailer, type Mailer } from "./mail.js";
import { memoryAccountRepo, type MemoryAccountOptions } from "./repo.js";
import { hashToken } from "./routes.js";
import { loadEnv, resolveOnboardingRolloutAt } from "../env.js";
import { memoryVisitorLimits, type DeletionProtection } from "../visitor-limit.js";

const ASHA = "11111111-1111-4111-8111-111111111111";
const RAVI = "22222222-2222-4222-8222-222222222222";

const verify: VerifyToken = async (token) => {
  if (!token.startsWith("token-")) throw new Error("bad token");
  return { userId: token.slice("token-".length) };
};
const noPieces = {} as PiecesRepo;

async function setup({
  mailer = memoryMailer() as Mailer,
  appUrl = "https://app.example" as string | null,
  deletionProtection = undefined as DeletionProtection | undefined,
  logLines = undefined as string[] | undefined,
  accountOptions = undefined as MemoryAccountOptions | undefined,
  onboardingRolloutAt = null as Date | null
} = {}) {
  const repo = memoryAccountRepo({ [ASHA]: "asha@example.com", [RAVI]: "ravi@example.com" }, accountOptions);
  const store = memoryPictureStore();
  const deleted: string[] = [];
  const auth = {
    async deleteUser(userId: string) {
      deleted.push(userId);
      repo.deleteUser(userId);
    }
  };
  const exports = memoryExportRepo([
    { userId: ASHA, id: "33333333-3333-4333-8333-333333333333", title: "Asha's", status: "draft", style: "poem", content: { type: "doc" }, cover: null, createdAt: "2025-01-01T00:00:00.000Z", updatedAt: "2025-01-02T00:00:00.000Z" },
    { userId: RAVI, id: "44444444-4444-4444-8444-444444444444", title: "Ravi's", status: "draft", style: "poem", content: { type: "doc" }, cover: null, createdAt: "2025-01-01T00:00:00.000Z", updatedAt: "2025-01-02T00:00:00.000Z" }
  ]);
  const app = await buildApp({
    repo: noPieces,
    related: memoryRelatedRepo(noPieces),
    pictures: { store, repo: memoryPicturesRepo() },
    verify,
    limits: memoryRateLimits(),
    account: { repo, auth, pictures: store, pictureRepo: memoryPicturesRepo(), mailer, appUrl, onboardingRolloutAt },
    deletionProtection,
    logger: logLines ? { write: (line) => { logLines.push(line); } } : false,
    exports
  });
  const as = (userId: string) => ({ authorization: `Bearer token-${userId}` });
  return { app, as, repo, store, deleted, mailer };
}

const tokenIn = (text: string) => /#t=([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? "";

test("deletion endpoints share the verified visitor limit and recover without consuming the link", async () => {
  let time = 0;
  const ctx = await setup({ deletionProtection: { proxyIp: "127.0.0.1", limits: memoryVisitorLimits(10, () => time) } });
  const { app, as, mailer, deleted } = ctx;
  try {
    await app.inject({ method: "POST", url: "/api/account/delete-link", headers: as(ASHA) });
    const token = tokenIn((mailer as ReturnType<typeof memoryMailer>).sent[0]!.text);
    for (let i = 0; i < 30; i++) {
      const result = await app.inject({
        method: "POST", url: i % 2 ? "/api/account/deletion" : "/api/account/deletion/check",
        headers: { "x-ink-visitor-ip": "2001:db8::1" }, payload: { token: "A".repeat(43) }
      });
      assert.equal(result.statusCode, 404);
    }
    const blocked = await app.inject({
      method: "POST", url: "/api/account/deletion", headers: { "x-ink-visitor-ip": "2001:0DB8:0:0:0:0:0:1" }, payload: { token }
    });
    assert.equal(blocked.statusCode, 429);
    assert.equal(blocked.headers["retry-after"], "60");
    assert.deepEqual(deleted, []);
    assert.equal((await app.inject({
      method: "POST", url: "/api/account/deletion/check", headers: { "x-ink-visitor-ip": "203.0.113.7" }, payload: { token }
    })).statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url: "/health" })).statusCode, 200);
    time = 60_000;
    assert.equal((await app.inject({
      method: "POST", url: "/api/account/deletion", headers: { "x-ink-visitor-ip": "2001:db8::1" }, payload: { token }
    })).statusCode, 204);
    assert.deepEqual(deleted, [ASHA]);
  } finally {
    await app.close();
  }
});

test("invalid proxy identity fails before deletion storage or body parsing", async () => {
  const { app, repo, deleted } = await setup({ deletionProtection: { proxyIp: "127.0.0.1", limits: memoryVisitorLimits(10) } });
  let reads = 0;
  repo.findDeletion = async () => { reads++; return null; };
  try {
    for (const headers of [
      {},
      { "x-forwarded-for": "203.0.113.7" },
      { "x-ink-visitor-ip": "not-an-ip" },
      { "x-ink-visitor-ip": ["203.0.113.7", "203.0.113.8"] }
    ]) {
      const response = await app.inject({
        method: "POST", url: "/api/account/deletion/check",
        headers: { ...headers, "content-type": "application/json" }, payload: "{"
      });
      assert.equal(response.statusCode, 503);
    }
    const direct = await app.inject({
      method: "POST", url: "/api/account/deletion", remoteAddress: "127.0.0.2",
      headers: { "x-ink-visitor-ip": "203.0.113.7", "x-forwarded-for": "127.0.0.1" }, payload: { token: "A".repeat(43) }
    });
    assert.equal(direct.statusCode, 503);
    assert.equal(reads, 0);
    assert.deepEqual(deleted, []);
  } finally {
    await app.close();
  }
});

test("duplicate visitor fields on a real HTTP connection do not reach deletion storage", async () => {
  const { app, repo } = await setup({ deletionProtection: { proxyIp: "127.0.0.1", limits: memoryVisitorLimits(10) } });
  let reads = 0;
  repo.findDeletion = async () => { reads++; return null; };
  try {
    await app.listen({ host: "127.0.0.1", port: 0 });
    const port = (app.server.address() as AddressInfo).port;
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest({
        host: "127.0.0.1", port, method: "POST", path: "/api/account/deletion/check",
        headers: [
          "Host", "localhost",
          "Content-Type", "application/json",
          "X-Ink-Visitor-IP", "203.0.113.7",
          "X-Ink-Visitor-IP", "203.0.113.8"
        ]
      }, (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode!));
        response.on("error", reject);
      });
      req.on("error", reject);
      req.end(JSON.stringify({ token: "A".repeat(43) }));
    });
    assert.equal(status, 503);
    assert.equal(reads, 0);
  } finally {
    await app.close();
  }
});

test("deletion protection logs neither visitor addresses nor deletion tokens", async () => {
  const logLines: string[] = [];
  const { app } = await setup({ logLines, deletionProtection: { proxyIp: "127.0.0.1", limits: memoryVisitorLimits(10) } });
  const token = "B".repeat(43);
  try {
    const response = await app.inject({
      method: "POST", url: "/api/account/deletion/check",
      headers: { "x-ink-visitor-ip": "203.0.113.7" }, payload: { token }
    });
    assert.equal(response.statusCode, 404);
    assert.match(logLines.join(""), /\/api\/account\/deletion\/check/);
    assert.ok(!logLines.join("").includes(token));
    assert.ok(!logLines.join("").includes("203.0.113.7"));
    assert.ok(!logLines.join("").includes("127.0.0.1"));
  } finally {
    await app.close();
  }
});

test("asking for the link emails the writer's own address and deletes nothing", async () => {
  const { app, as, mailer, deleted } = await setup();
  const res = await app.inject({ method: "POST", url: "/api/account/delete-link", headers: as(ASHA) });
  assert.equal(res.statusCode, 204);
  const sent = (mailer as ReturnType<typeof memoryMailer>).sent;
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "asha@example.com");
  assert.match(sent[0]!.text, /https:\/\/app\.example\/delete-account#t=[A-Za-z0-9_-]{43}/);
  assert.ok(sent[0]!.html.includes(tokenIn(sent[0]!.text)));
  assert.deepEqual(deleted, []);
});

test("the link needs a signed-in writer", async () => {
  const { app } = await setup();
  assert.equal((await app.inject({ method: "POST", url: "/api/account/delete-link" })).statusCode, 401);
});

test("opening the page shows whose account it is; only confirming deletes it, and the link then stops working", async () => {
  const { app, as, mailer, deleted, store } = await setup();
  await store.put(ASHA, "p1", { bytes: Buffer.from([1]), type: "image/jpeg" });
  await store.put(RAVI, "p2", { bytes: Buffer.from([2]), type: "image/jpeg" });
  await app.inject({ method: "POST", url: "/api/account/delete-link", headers: as(ASHA) });
  const sent = (mailer as ReturnType<typeof memoryMailer>).sent;
  const token = tokenIn(sent[0]!.text);

  const check = await app.inject({ method: "POST", url: "/api/account/deletion/check", payload: { token } });
  assert.equal(check.statusCode, 200);
  assert.equal(check.json().email, "asha@example.com");
  assert.deepEqual(deleted, [], "opening the page deletes nothing");

  const confirm = await app.inject({ method: "POST", url: "/api/account/deletion", payload: { token } });
  assert.equal(confirm.statusCode, 204);
  assert.deepEqual(deleted, [ASHA]);
  assert.equal(await store.get(ASHA, "p1"), null, "the writer's pictures are gone");
  assert.ok(await store.get(RAVI, "p2"), "another writer's pictures stay");
  assert.equal(sent[1]!.subject, "Your Ink account is deleted");
  assert.equal(sent[1]!.to, "asha@example.com");

  const again = await app.inject({ method: "POST", url: "/api/account/deletion", payload: { token } });
  assert.equal(again.statusCode, 404);
  assert.equal(again.json().error, "link_expired");
});

test("a new link replaces the earlier one", async () => {
  const { app, as, mailer } = await setup();
  await app.inject({ method: "POST", url: "/api/account/delete-link", headers: as(ASHA) });
  await app.inject({ method: "POST", url: "/api/account/delete-link", headers: as(ASHA) });
  const sent = (mailer as ReturnType<typeof memoryMailer>).sent;
  const [first, second] = [tokenIn(sent[0]!.text), tokenIn(sent[1]!.text)];
  assert.notEqual(first, second);
  assert.equal((await app.inject({ method: "POST", url: "/api/account/deletion/check", payload: { token: first } })).statusCode, 404);
  assert.equal((await app.inject({ method: "POST", url: "/api/account/deletion/check", payload: { token: second } })).statusCode, 200);
});

test("an expired, made-up or malformed link is refused, and deletes nothing", async () => {
  const { app, repo, deleted } = await setup();
  const old = "a".repeat(43);
  await repo.saveDeletion(ASHA, hashToken(old), new Date(Date.now() - 1000));
  for (const token of [old, "b".repeat(43), "short", 42, ""]) {
    const res = await app.inject({ method: "POST", url: "/api/account/deletion", payload: { token } });
    assert.equal(res.statusCode, 404, `token ${String(token)}`);
  }
  assert.equal((await app.inject({ method: "POST", url: "/api/account/deletion", payload: "{}", headers: { "content-type": "application/json" } })).statusCode, 404);
  assert.deepEqual(deleted, []);
});

test("when the pictures can't be deleted, the account stays and the same link works again", async () => {
  const { app, as, mailer, deleted, store } = await setup();
  await app.inject({ method: "POST", url: "/api/account/delete-link", headers: as(ASHA) });
  const token = tokenIn((mailer as ReturnType<typeof memoryMailer>).sent[0]!.text);
  const deleteAll = store.deleteAll;
  store.deleteAll = async () => {
    throw new Error("Storage could not delete the pictures (503)");
  };
  assert.equal((await app.inject({ method: "POST", url: "/api/account/deletion", payload: { token } })).statusCode, 500);
  assert.deepEqual(deleted, []);
  store.deleteAll = deleteAll;
  assert.equal((await app.inject({ method: "POST", url: "/api/account/deletion", payload: { token } })).statusCode, 204);
  assert.deepEqual(deleted, [ASHA]);
});

test("without a way to send email, asking for the link says so and saves nothing that could be used", async () => {
  for (const options of [{ mailer: noMailer }, { appUrl: null }]) {
    const { app, as } = await setup(options);
    const res = await app.inject({ method: "POST", url: "/api/account/delete-link", headers: as(ASHA) });
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().error, "email_unavailable");
  }
});

test("asking for links again and again is stopped", async () => {
  const { app, as } = await setup();
  const codes: number[] = [];
  for (let i = 0; i < 7; i++) codes.push((await app.inject({ method: "POST", url: "/api/account/delete-link", headers: as(RAVI) })).statusCode);
  assert.deepEqual(codes, [204, 204, 204, 204, 204, 429, 429]);
});

test("the export holds only the signed-in writer's pieces", async () => {
  const { app, as } = await setup();
  const res = await app.inject({ method: "GET", url: "/api/export", headers: as(ASHA) });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().items.map((p: { title: string }) => p.title), ["Asha's"]);
  assert.equal(res.json().nextCursor, null);
  assert.equal((await app.inject({ method: "GET", url: "/api/export" })).statusCode, 401);
  assert.equal((await app.inject({ method: "GET", url: "/api/export?cursor=nonsense", headers: as(ASHA) })).statusCode, 400);
});

test("onboarding endpoints require a signed-in writer and isolate each writer's state", async () => {
  const { app, as } = await setup();
  try {
    assert.equal((await app.inject({ method: "GET", url: "/api/account/onboarding" })).statusCode, 401);
    assert.equal((await app.inject({ method: "PUT", url: "/api/account/onboarding", payload: { status: "completed" } })).statusCode, 401);
    assert.equal((await app.inject({ method: "GET", url: "/api/account/onboarding", headers: { authorization: "Bearer bad" } })).statusCode, 401);

    const freshAsha = await app.inject({ method: "GET", url: "/api/account/onboarding", headers: as(ASHA) });
    assert.equal(freshAsha.statusCode, 200);
    assert.deepEqual(freshAsha.json(), { completed: false, status: null });

    const doneAsha = await app.inject({ method: "PUT", url: "/api/account/onboarding", headers: as(ASHA), payload: { status: "completed" } });
    assert.equal(doneAsha.statusCode, 200);
    assert.deepEqual(doneAsha.json(), { completed: true, status: "completed" });

    // Completing Asha never marks Ravi completed.
    const freshRavi = await app.inject({ method: "GET", url: "/api/account/onboarding", headers: as(RAVI) });
    assert.equal(freshRavi.statusCode, 200);
    assert.deepEqual(freshRavi.json(), { completed: false, status: null });
  } finally {
    await app.close();
  }
});

test("onboarding completion is idempotent across duplicates, concurrent writes, and rejects invalid payloads", async () => {
  const { app, as } = await setup();
  try {
    for (const payload of [{}, { status: "legacy" }, { status: "completed", extra: true }, { status: "" }]) {
      const bad = await app.inject({ method: "PUT", url: "/api/account/onboarding", headers: as(ASHA), payload });
      assert.equal(bad.statusCode, 400);
      assert.equal(bad.json().error, "invalid_request");
    }

    const [first, second] = await Promise.all([
      app.inject({ method: "PUT", url: "/api/account/onboarding", headers: as(ASHA), payload: { status: "completed" } }),
      app.inject({ method: "PUT", url: "/api/account/onboarding", headers: as(ASHA), payload: { status: "skipped" } })
    ]);
    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 200);
    assert.equal(first.json().status, second.json().status);
    assert.equal(first.json().completed, true);

    // Subsequent skip does not downgrade an existing completed status.
    const repeat = await app.inject({ method: "PUT", url: "/api/account/onboarding", headers: as(ASHA), payload: { status: "skipped" } });
    assert.equal(repeat.statusCode, 200);
    assert.equal(repeat.json().status, first.json().status);
  } finally {
    await app.close();
  }
});

test("onboarding rollout cutoff and existing content protect gap-window and existing writers", async () => {
  const rolloutAt = new Date("2026-12-15T12:00:00Z");
  const { app, as } = await setup({
    onboardingRolloutAt: rolloutAt,
    accountOptions: {
      createdAt: {
        // Asha signed up in the gap between migration and deploy with an empty library.
        [ASHA]: new Date("2026-12-15T11:55:00Z"),
        // Ravi signed up after the new frontend deployed.
        [RAVI]: new Date("2026-12-15T12:05:00Z")
      }
    }
  });
  try {
    const ashaStatus = await app.inject({ method: "GET", url: "/api/account/onboarding", headers: as(ASHA) });
    assert.equal(ashaStatus.statusCode, 200);
    assert.deepEqual(ashaStatus.json(), { completed: true, status: "legacy" });

    // Even if a client sends PUT afterwards, legacy status stays canonical.
    const ashaPut = await app.inject({ method: "PUT", url: "/api/account/onboarding", headers: as(ASHA), payload: { status: "skipped" } });
    assert.equal(ashaPut.statusCode, 200);
    assert.deepEqual(ashaPut.json(), { completed: true, status: "legacy" });

    const raviStatus = await app.inject({ method: "GET", url: "/api/account/onboarding", headers: as(RAVI) });
    assert.equal(raviStatus.statusCode, 200);
    assert.deepEqual(raviStatus.json(), { completed: false, status: null });
  } finally {
    await app.close();
  }

  const withContent = await setup({ accountOptions: { hasContent: { [ASHA]: true } } });
  try {
    const res = await withContent.app.inject({ method: "GET", url: "/api/account/onboarding", headers: withContent.as(ASHA) });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { completed: true, status: "legacy" });
  } finally {
    await withContent.app.close();
  }
});

test("ONBOARDING_ROLLOUT_AT requires a valid ISO-8601 timestamp and is mandatory in production", () => {
  const base = {
    DATABASE_URL: "postgres://postgres:postgres@127.0.0.1:54322/postgres",
    SUPABASE_URL: "http://127.0.0.1:54321",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key"
  };
  const prod = loadEnv({ ...base, ONBOARDING_ROLLOUT_AT: "2026-12-15T12:00:00Z" });
  assert.equal(prod.ONBOARDING_ROLLOUT_AT, "2026-12-15T12:00:00Z");
  assert.equal(resolveOnboardingRolloutAt(prod)?.toISOString(), "2026-12-15T12:00:00.000Z");
  assert.equal(loadEnv({ ...base, ONBOARDING_ROLLOUT_AT: "2026-12-15T17:30:00+05:30" }).ONBOARDING_ROLLOUT_AT, "2026-12-15T17:30:00+05:30");
  assert.throws(() => loadEnv({ ...base, ONBOARDING_ROLLOUT_AT: "not-a-date" }), /ONBOARDING_ROLLOUT_AT/);
  assert.throws(() => loadEnv({ ...base, ONBOARDING_ROLLOUT_AT: "2026-12-15" }), /ONBOARDING_ROLLOUT_AT/);
  // Production cannot boot without an explicit fixed rollout cutoff.
  assert.throws(() => resolveOnboardingRolloutAt(loadEnv(base)), /ONBOARDING_ROLLOUT_AT is required in production/);
  // Development and test allow unset cutoff.
  assert.equal(resolveOnboardingRolloutAt(loadEnv({ ...base, NODE_ENV: "development" })), null);
  assert.equal(resolveOnboardingRolloutAt(loadEnv({ ...base, NODE_ENV: "test" })), null);
});

test("dev auth fail-closed gates refuse hosted Supabase, staging/production, and non-loopback clients", async () => {
  const local = {
    nodeEnv: "development",
    supabaseUrl: "http://127.0.0.1:54321",
    databaseUrl: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    appUrl: "http://localhost:5173"
  };
  assert.equal(canEnableDevAuth(local), true);
  assert.equal(canEnableDevAuth({ ...local, databaseUrl: local.databaseUrl + "?host=db.example.org" }), false);
  assert.equal(canEnableDevAuth({ ...local, nodeEnv: "production" }), false);
  assert.equal(canEnableDevAuth({ ...local, nodeEnv: "test" }), false);
  assert.equal(canEnableDevAuth({ ...local, supabaseUrl: "https://abcd1234.supabase.co" }), false);
  assert.equal(canEnableDevAuth({ ...local, databaseUrl: "postgresql://user:pass@db.abcd1234.supabase.co:5432/postgres" }), false);
  assert.equal(canEnableDevAuth({ ...local, appUrl: "https://app.withink.app" }), false);
  assert.equal(canEnableDevAuth({ ...local, appUrl: null }), false);

  assert.throws(() => supabaseDevAuthProvider("https://abcd1234.supabase.co", "secret"), /loopback/);
  assert.equal(isLoopbackUrl("http://127.0.0.1:54321"), true);
  assert.equal(isLoopbackUrl("https://192.168.1.40:54321"), false);
  assert.equal(isLoopbackUrl("not-a-url"), false);
  assert.equal(isLoopbackClientIp("127.0.0.1"), true);
  assert.equal(isLoopbackClientIp("::1"), true);
  assert.equal(isLoopbackClientIp("::ffff:127.0.0.1"), true);
  assert.equal(isLoopbackClientIp("192.168.1.42"), false);
  assert.equal(isLoopbackClientIp("203.0.113.10"), false);
});

test("dev auth routes are absent by default, block LAN clients, enforce rate limits, and never leak tokens in HTTP or logs", async () => {
  const prod = await setup();
  try {
    const missing = await prod.app.inject({ method: "POST", url: "/api/dev/auth/otp", payload: { email: "mira@example.com" } });
    assert.equal(missing.statusCode, 404);
  } finally {
    await prod.app.close();
  }

  const mailer = memoryMailer();
  const logLines: string[] = [];
  let clock = 1_700_000_000_000;
  const devAuth: DevAuthDeps = {
    mailer,
    appUrl: "http://localhost:5173",
    now: () => clock,
    provider: {
      async generateOtp(email) {
        if (email === "rate@example.com") throw new DevAuthError("rate-limited", 429, "Too many requests");
        return "482910";
      },
      async generatePasswordTokenHash() {
        return "recovery-hash-123";
      }
    }
  };
  const emptyPieces = {} as PiecesRepo;
  const app = await buildApp({
    repo: emptyPieces,
    related: memoryRelatedRepo(emptyPieces),
    pictures: { store: memoryPictureStore(), repo: memoryPicturesRepo() },
    verify: async () => { throw new Error("unused"); },
    logger: { write: (line) => logLines.push(line) },
    devAuth
  });
  try {
    // Reject non-loopback LAN/external remoteAddress with 403.
    const lan = await app.inject({
      method: "POST",
      url: "/api/dev/auth/otp",
      remoteAddress: "192.168.1.42",
      payload: { email: "mira@example.com" }
    });
    assert.equal(lan.statusCode, 403);

    // Reject unknown body fields and invalid email.
    const extra = await app.inject({ method: "POST", url: "/api/dev/auth/otp", payload: { email: "mira@example.com", extra: true } });
    assert.equal(extra.statusCode, 400);

    const bad = await app.inject({ method: "POST", url: "/api/dev/auth/otp", payload: { email: "not-an-email" } });
    assert.equal(bad.statusCode, 400);

    const limited = await app.inject({ method: "POST", url: "/api/dev/auth/otp", payload: { email: "rate@example.com" } });
    assert.equal(limited.statusCode, 429);

    const otpRes = await app.inject({ method: "POST", url: "/api/dev/auth/otp", payload: { email: "mira@example.com" } });
    assert.equal(otpRes.statusCode, 204);
    assert.equal(otpRes.body, "");
    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0]!.to, "mira@example.com");
    assert.match(mailer.sent[0]!.text, /482910/);

    const linkRes = await app.inject({ method: "POST", url: "/api/dev/auth/password-link", payload: { email: "mira@example.com" } });
    assert.equal(linkRes.statusCode, 204);
    assert.equal(linkRes.body, "");
    assert.equal(mailer.sent.length, 2);
    assert.match(mailer.sent[1]!.text, /http:\/\/localhost:5173\/set-password\?token_hash=recovery-hash-123&type=recovery/);

    // Verify neither OTP nor recovery token ever appears in Fastify's structured log output.
    const joinedLogs = logLines.join("\n");
    assert.equal(joinedLogs.includes("482910"), false);
    assert.equal(joinedLogs.includes("recovery-hash-123"), false);

    // Per-email sliding window rate limit (5 hits per 5 minutes -> 6th returns 429).
    for (let i = 0; i < 3; i++) {
      const ok = await app.inject({ method: "POST", url: "/api/dev/auth/otp", payload: { email: "mira@example.com" } });
      assert.equal(ok.statusCode, 204);
    }
    const throttled = await app.inject({ method: "POST", url: "/api/dev/auth/otp", payload: { email: "mira@example.com" } });
    assert.equal(throttled.statusCode, 429);

    // After the 5-minute window passes, local testing resumes cleanly.
    clock += 5 * 60_000 + 1;
    const resumed = await app.inject({ method: "POST", url: "/api/dev/auth/otp", payload: { email: "mira@example.com" } });
    assert.equal(resumed.statusCode, 204);
  } finally {
    await app.close();
  }
});
