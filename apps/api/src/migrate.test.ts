import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { assertLocalOrConfirmedDatabase } from "./db.js";
import { orderMigrations } from "./migrate.js";

test("migrations run in the order of their numbers, other files ignored", () => {
  assert.deepEqual(orderMigrations(["0002_b.sql", "README.md", "0001_a.sql"]), ["0001_a.sql", "0002_b.sql"]);
});

test("two migrations with one number are refused", () => {
  assert.throws(() => orderMigrations(["0001_a.sql", "0001_b.sql"]), /share the number 0001/);
});

test("a badly named migration is refused", () => {
  assert.throws(() => orderMigrations(["1_pieces.sql"]), /named like/);
});

test("the repository's own migrations are in order", () => {
  const names = readdirSync(new URL("../db/migrations", import.meta.url));
  assert.ok(orderMigrations(names).length > 0);
});

test("assertLocalOrConfirmedDatabase allows loopback hosts", () => {
  for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
    assert.doesNotThrow(() =>
      assertLocalOrConfirmedDatabase({ DATABASE_URL: `postgresql://postgres:postgres@${host}:54322/postgres` }, "db:migrate")
    );
  }
});

test("assertLocalOrConfirmedDatabase refuses non-local hosts unless ALLOW_REMOTE_DB=1", () => {
  const prev = process.env.ALLOW_REMOTE_DB;
  delete process.env.ALLOW_REMOTE_DB;
  try {
    assert.throws(
      () =>
        assertLocalOrConfirmedDatabase(
          { DATABASE_URL: "postgresql://postgres:secret@aws-0-ap-south-1.pooler.supabase.com:5432/postgres" },
          "db:migrate"
        ),
      /refused to connect to non-local database/
    );
    process.env.ALLOW_REMOTE_DB = "1";
    assert.doesNotThrow(() =>
      assertLocalOrConfirmedDatabase(
        { DATABASE_URL: "postgresql://postgres:secret@aws-0-ap-south-1.pooler.supabase.com:5432/postgres" },
        "db:migrate"
      )
    );
  } finally {
    if (prev === undefined) delete process.env.ALLOW_REMOTE_DB;
    else process.env.ALLOW_REMOTE_DB = prev;
  }
});
