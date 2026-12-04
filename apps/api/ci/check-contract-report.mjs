import { readFileSync } from "node:fs";

const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
const operations = report.operations;
if (!report.complete || !operations || operations.total < 1 || operations.tested !== operations.total || operations.skipped || operations.errored) {
  throw new Error("The contract run did not test every documented operation");
}
if (!Array.isArray(report.warnings?.missing_auth)) throw new Error("The contract report has no authentication result");
if (report.warnings.missing_auth.length) throw new Error("Contract requests were rejected for missing authentication");
console.log(`Contract coverage: ${operations.tested}/${operations.total} operations`);
for (const kind of ["missing_test_data", "validation_mismatch"]) {
  const items = report.warnings?.[kind] ?? [];
  if (items.length) console.log(`${kind}: ${items.join(", ")}`);
}
