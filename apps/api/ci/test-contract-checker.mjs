import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const response = await fetch("http://127.0.0.1:3001/docs/json");
assert.equal(response.status, 200);
const spec = await response.json();
spec.paths["/health"].get.responses["200"].content["application/json"].schema.properties.ok.type = "string";
const directory = mkdtempSync(join(tmpdir(), "ink-contract-check-"));
const schema = join(directory, "broken.json");
const report = join(directory, "report.json");
writeFileSync(schema, JSON.stringify(spec));
const run = spawnSync("schemathesis", [
  "run", schema, "--url", "http://127.0.0.1:3001", "--include-path", "/health",
  "--checks", "response_schema_conformance", "--max-examples", "1",
  "--report", "json", "--report-json-path", report
], { encoding: "utf8" });
assert.equal(run.status, 1, `The deliberately wrong contract did not fail: ${run.stderr}`);
const result = JSON.parse(readFileSync(report, "utf8"));
assert.ok(result.failures.some((failure) => failure.type === "JsonSchemaError"), "The wrong response schema was not detected");
console.log("The contract checker rejects a response that disagrees with its schema.");

const reportGuard = new URL("./check-contract-report.mjs", import.meta.url);
const guardReport = join(directory, "guard.json");
const sample = { complete: true, operations: { total: 2, tested: 2, skipped: 0, errored: 0 }, warnings: { missing_auth: [] } };
function checkGuard(data) {
  writeFileSync(guardReport, JSON.stringify(data));
  return spawnSync(process.execPath, [fileURLToPath(reportGuard), guardReport], { encoding: "utf8" }).status;
}
assert.equal(checkGuard(sample), 0);
assert.equal(checkGuard({ ...sample, operations: { ...sample.operations, tested: 1 } }), 1);
assert.equal(checkGuard({ ...sample, warnings: { missing_auth: ["GET /api/session"] } }), 1);
assert.equal(checkGuard({ ...sample, warnings: {} }), 1);
console.log("The report guard rejects missing operations and failed authentication.");
