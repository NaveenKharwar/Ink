import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SUPABASE_TEMPLATES } from "./templates.js";
import { deletedEmail, deleteLinkEmail } from "../account/emails.js";

const folder = new URL("../../../../docs/email-templates/", import.meta.url);

test("the Supabase email files are the ones the shared layout writes", () => {
  for (const template of SUPABASE_TEMPLATES) {
    const onDisk = readFileSync(new URL(template.file, folder), "utf8");
    assert.equal(onDisk, template.html, `${template.file} differs from src/emails/templates.ts: run pnpm --filter @ink/api emails:write and paste the changed file into Supabase`);
  }
});

test("every Supabase template keeps the placeholder Supabase fills in", () => {
  const needs: Record<string, string> = {
    "confirm-signup.html": "{{ .Token }}",
    "sign-in-code.html": "{{ .Token }}",
    "reset-password.html": "{{ .TokenHash }}"
  };
  for (const template of SUPABASE_TEMPLATES) assert.ok(template.html.includes(needs[template.file]!), template.file);
});

test("every code and password email states the configured ten-minute lifetime", () => {
  for (const template of SUPABASE_TEMPLATES) {
    assert.match(template.html, /10 minutes and only once/, template.file);
    assert.doesNotMatch(template.html, /2 hours|two hours/, template.file);
  }
});

test("writer account emails share the welcome letter layout and retain their actions", () => {
  const deletion = deleteLinkEmail('writer@example.test', 'https://example.test/delete?a=1&b=2');
  const messages = [...SUPABASE_TEMPLATES.map(template => template.html), deletion.html!, deletedEmail('writer@example.test').html!];
  for (const html of messages) {
    assert.match(html, /background:#f2f1ed/);
    assert.match(html, /border-bottom:1px solid #dddcd5/);
    assert.match(html, /font-size:32px;line-height:38px/);
    assert.match(html, /Naveen, Ink/);
  }
  assert.match(deletion.html!, /https:\/\/example\.test\/delete\?a=1&amp;b=2/);
  assert.match(deletion.html!, /Nothing is deleted until you confirm/);
  assert.match(SUPABASE_TEMPLATES[2]!.html, /\{\{ .RedirectTo \}\}\?token_hash=\{\{ .TokenHash \}\}&type=recovery/);
});
