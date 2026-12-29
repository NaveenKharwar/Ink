import { createHash, randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import pg from "pg";
import * as Y from "yjs";

const supabase = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.SUPABASE_ANON_KEY;
const database = process.env.DATABASE_URL;
const output = process.env.GITHUB_ENV;
if (!supabase || !serviceKey || !anonKey || !database || !output) throw new Error("Local test settings are missing");
const address = new URL(supabase);
if (address.hostname !== "127.0.0.1" && address.hostname !== "localhost") throw new Error("Contract fixtures require local Supabase");
const databaseAddress = new URL(database);
if (databaseAddress.hostname !== "127.0.0.1" && databaseAddress.hostname !== "localhost") throw new Error("Contract fixtures require a local database");

const email = `contract-${randomUUID()}@ci.test`;
const password = randomBytes(24).toString("hex");
const headers = { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" };
const created = await fetch(new URL("/auth/v1/admin/users", address), {
  method: "POST", headers, body: JSON.stringify({ email, password, email_confirm: true })
});
if (!created.ok) throw new Error(`Could not create contract writer (${created.status})`);
const signedIn = await fetch(new URL("/auth/v1/token?grant_type=password", address), {
  method: "POST", headers: { apikey: anonKey, "content-type": "application/json" }, body: JSON.stringify({ email, password })
});
if (!signedIn.ok) throw new Error(`Could not sign in contract writer (${signedIn.status})`);
const { access_token: token } = await signedIn.json();
if (typeof token !== "string" || !token) throw new Error("Contract writer has no token");
console.log(`::add-mask::${token}`);
const auth = { authorization: `Bearer ${token}` };
const api = new URL(process.env.CONTRACT_API_URL ?? "http://127.0.0.1:3001");
if (api.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(api.hostname)) throw new Error("Contract fixtures require a local API");
const id = randomUUID();
const otherId = randomUUID();
const deleteId = randomUUID();
const document = new Y.Doc();
document.getMap("meta").set("title", "Contract fixture");
const update = Buffer.from(Y.encodeStateAsUpdate(document)).toString("base64");
document.destroy();

async function request(path, expected, init = {}) {
  const response = await fetch(new URL(path, api), { ...init, headers: { ...auth, ...init.headers } });
  if (response.status !== expected) throw new Error(`${init.method ?? "GET"} ${path} returned ${response.status}, expected ${expected}`);
  return response;
}

await request("/api/session", 204);
for (const piece of [id, otherId, deleteId]) {
  await request(`/api/pieces/${piece}/sync`, 200, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ update, stateVector: "AA==" })
  });
}
await request(`/api/pieces/${id}`, 200);
await request(`/api/pieces/${id}`, 200, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "draft" }) });
await request(`/api/pieces/${id}/related`, 200);
await request(`/api/pieces/${id}/related/${otherId}/dismissed`, 204, { method: "PUT" });
await request(`/api/pieces/${id}/related/${otherId}/dismissed`, 204, { method: "DELETE" });
for (const picture of [id, deleteId]) {
  await request(`/api/pictures/${picture}`, 204, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
}
await request(`/api/pictures/${id}`, 200);
await request(`/api/pictures/${id}/uses`, 200);
const pdf = readFileSync(new URL("../bruno/6 Privacy/sample.pdf", import.meta.url));
for (const document of [id, deleteId]) {
  await request(`/api/documents/${document}?name=Contract.pdf`, 204, {
    method: "PUT", headers: { "content-type": "application/pdf" }, body: pdf
  });
}
await request(`/api/documents/${id}`, 200);
const page = await (await request("/api/export", 200)).json();
if (!Array.isArray(page.items) || page.items.length < 3) throw new Error("The contract writer has too few pieces to test export");

// The deletion controls use accounts separate from the contract writer.
function parsePositiveInt(raw, fallback, name) {
  if (raw === undefined || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a positive integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}
const maxExamples = parsePositiveInt(process.env.CONTRACT_MAX_EXAMPLES, 3, "CONTRACT_MAX_EXAMPLES");
// Budget: 1 positive Coverage call + maxExamples Fuzzing calls + headroom for replay/shrinking/stateful calls.
const confirmPoolSize = Math.max(maxExamples * 2 + 2, 8);

const pool = new pg.Pool({ connectionString: database, ssl: false });
async function deletionLink() {
  const deletion = await fetch(new URL("/auth/v1/admin/users", address), {
    method: "POST", headers, body: JSON.stringify({ email: `deletion-${randomUUID()}@ci.test`, password, email_confirm: true })
  });
  if (!deletion.ok) throw new Error(`Could not create deletion writer (${deletion.status})`);
  const deletionUser = await deletion.json();
  const deletionToken = randomBytes(32).toString("base64url");
  await pool.query("insert into account_deletions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')", [
    deletionUser.id, createHash("sha256").update(deletionToken).digest()
  ]);
  console.log(`::add-mask::${deletionToken}`);
  return deletionToken;
}
let deletionToken;
let checkToken;
const confirmTokens = [];
try {
  deletionToken = await deletionLink();
  checkToken = await deletionLink();
  for (let i = 0; i < confirmPoolSize; i += 1) {
    confirmTokens.push(await deletionLink());
  }
} finally {
  await pool.end();
}
const confirmTokenList = confirmTokens.join(",");
console.log(`::add-mask::${confirmTokenList}`);
const deletionBody = JSON.stringify({ token: deletionToken });
const deletionCheck = await request("/api/account/deletion/check", 200, { method: "POST", headers: { "content-type": "application/json" }, body: deletionBody });
const deletionDetails = await deletionCheck.json();
if (typeof deletionDetails.email !== "string" || deletionDetails.pieces !== 0 || deletionDetails.pictures !== 0) {
  throw new Error("The deletion control returned unexpected account details");
}
await request("/api/account/deletion", 204, { method: "POST", headers: { "content-type": "application/json" }, body: deletionBody });
appendFileSync(output, `CONTRACT_TOKEN=${token}\nCONTRACT_ID=${id}\nCONTRACT_OTHER_ID=${otherId}\nCONTRACT_DELETE_ID=${deleteId}\nCONTRACT_CHECK_TOKEN=${checkToken}\nCONTRACT_CONFIRM_TOKENS=${confirmTokenList}\nCONTRACT_SYNC_UPDATE=${update}\n`);
console.log("Contract writer and resource controls are ready.");
