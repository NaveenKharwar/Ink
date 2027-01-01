import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import {
  classifyChanges,
  classifyPath,
  isSafeRegularFileChange,
  parseRawDiffZ,
  sanitizeOutputValue,
} from "./classify-changes.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const CLASSIFIER_PATH = resolve(import.meta.dirname, "classify-changes.mjs");
const CI_WORKFLOW_PATH = resolve(REPO_ROOT, ".github/workflows/ci.yml");
const RELEASE_NOTES_SCRIPT_PATH = resolve(REPO_ROOT, "scripts/release-notes.mjs");
const ZERO_SHA = "0000000000000000000000000000000000000000";

const tempDirs = [];

function makeTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function writeRepoFile(dir, relPath, content) {
  const full = join(dir, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
}

function initRepo() {
  const dir = makeTempDir("ink-classify-");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Test Writer");
  git(dir, "config", "user.email", "writer@example.invalid");
  writeRepoFile(dir, "README.md", "# Ink\n");
  writeRepoFile(dir, "docs/guide.md", "Guide\n");
  writeRepoFile(dir, "version.txt", "0.4.0\n");
  writeRepoFile(dir, ".release-please-manifest.json", '{".": "0.4.0"}\n');
  writeRepoFile(dir, "CHANGELOG.md", "# Changelog\n");
  writeRepoFile(dir, "apps/web/public/release-notes.json", '{"0.4.0": ["Initial."]}\n');
  writeRepoFile(dir, "apps/api/src/server.ts", "export const ok = true;\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "chore: initial fixture");
  return dir;
}

/** Parses GitHub Actions GITHUB_OUTPUT format (both key=value and key<<EOF heredocs). */
function parseGithubOutput(raw) {
  const lines = raw.split("\n");
  const result = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i++];
    if (line === "") continue;
    const heredoc = line.match(/^([^=<]+)<<(.+)$/);
    if (heredoc) {
      const [, key, delimiter] = heredoc;
      const valueLines = [];
      while (i < lines.length && lines[i] !== delimiter) {
        valueLines.push(lines[i++]);
      }
      assert.equal(lines[i], delimiter, `Missing closing delimiter ${delimiter} for key ${key}`);
      i++;
      result[key] = valueLines.join("\n");
      continue;
    }
    const eq = line.indexOf("=");
    assert.ok(eq > 0, `Malformed GITHUB_OUTPUT line: ${line}`);
    result[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return result;
}

function extractStepRunScript(yamlText, jobName, stepName) {
  const lines = yamlText.split("\n");
  const jobHeader = `  ${jobName}:`;
  let inJob = false;
  let inStep = false;
  let runIndent = -1;
  const scriptLines = [];

  for (const line of lines) {
    if (!inJob) {
      if (line === jobHeader) inJob = true;
      continue;
    }
    if (/^  [a-zA-Z0-9_-]+:/.test(line) && line !== jobHeader) break;

    if (!inStep) {
      if (line.trim() === `- name: ${stepName}`) inStep = true;
      continue;
    }

    if (runIndent === -1) {
      const m = line.match(/^(\s+)run:\s*\|\s*$/);
      if (m) {
        runIndent = m[1].length + 2;
      }
      continue;
    }

    if (line.trim() === "") {
      scriptLines.push("");
      continue;
    }
    const leading = line.match(/^(\s*)/)[1].length;
    if (leading < runIndent) break;
    scriptLines.push(line.slice(runIndent));
  }

  assert.ok(scriptLines.length > 0, `Could not extract run script for ${jobName} / ${stepName}`);
  return scriptLines.join("\n");
}

function extractJobStepsAfterGate(yamlText, jobName) {
  const lines = yamlText.split("\n");
  const header = `  ${jobName}:`;
  let inJob = false;
  let inSteps = false;
  const steps = [];
  let current = null;

  for (const line of lines) {
    if (!inJob) {
      if (line === header) inJob = true;
      continue;
    }
    if (/^  [a-zA-Z0-9_-]+:/.test(line) && line !== header) break;

    if (!inSteps) {
      if (line === "    steps:") inSteps = true;
      continue;
    }

    if (/^      - /.test(line)) {
      if (current) steps.push(current);
      current = { header: line.trim(), id: null, ifExpr: null };
      const ifInline = line.match(/^      - if:\s*(.+)$/);
      ifInline && (current.ifExpr = ifInline[1].trim());
      continue;
    }

    if (current) {
      const idMatch = line.match(/^        id:\s*(.+)$/);
      if (idMatch) current.id = idMatch[1].trim();
      const ifMatch = line.match(/^        if:\s*(.+)$/);
      if (ifMatch) current.ifExpr = ifMatch[1].trim();
    }
  }
  if (current) steps.push(current);
  return steps;
}

describe("classifyPath allowlist", () => {
  test("allows explicit docs, release-metadata, e2e, and api-tests paths only", () => {
    assert.equal(classifyPath("README.md"), "docs");
    assert.equal(classifyPath("docs/releasing.md"), "docs");
    assert.equal(classifyPath("docs/images/banner.webp"), "docs");
    assert.equal(classifyPath("docs/email-templates/confirm-signup.html"), "docs");
    assert.equal(classifyPath("CHANGELOG.md"), "release-metadata");
    assert.equal(classifyPath("version.txt"), "release-metadata");
    assert.equal(classifyPath(".release-please-manifest.json"), "release-metadata");
    assert.equal(classifyPath("apps/web/public/release-notes.json"), "release-metadata");
    assert.equal(classifyPath("apps/web/e2e/writing.spec.ts"), "e2e");
    assert.equal(classifyPath("apps/api/bruno/2 Pieces/Search.bru"), "api-tests");
    assert.equal(classifyPath("apps/api/src/db-tests/related.db.test.ts"), "api-tests");
    assert.equal(classifyPath("apps/api/ci/prepare.sh"), "api-tests");
    assert.equal(classifyPath("apps/api/src/pieces/routes.test.ts"), "api-tests");
  });

  test("rejects non-allowlisted markdown, code, config, control chars, and traversal paths", () => {
    for (const unsafe of [
      "CONTRIBUTING.md",
      "PRODUCT.md",
      "apps/embedder/README.md",
      "apps/api/bruno/TESTING.md",
      ".github/pull_request_template.md",
      ".github/workflows/ci.yml",
      "scripts/release-notes.mjs",
      "release-please-config.json",
      "package.json",
      "compose.yaml",
      "compose.private.yaml",
      "apps/web/public/other.json",
      "docs/",
      "docs/../package.json",
      "../README.md",
      "/README.md",
      "docs\\guide.md",
      "docs/evil\nrun_api_checks=false",
      "docs/evil\rguide.md",
      "docs/evil\tguide.md",
      "",
    ]) {
      assert.equal(classifyPath(unsafe), null, `Expected ${JSON.stringify(unsafe)} to be unsafe`);
    }
  });
});

describe("parseRawDiffZ and mode validation", () => {
  test("parses raw NUL-delimited entries and rejects malformed streams", () => {
    const shaA = "1".repeat(40);
    const shaB = "2".repeat(40);
    const raw =
      `:100644 100644 ${shaA} ${shaB} M\0README.md\0` +
      `:000000 120000 ${ZERO_SHA} ${shaB} A\0docs/link.md\0` +
      `:100644 100644 ${shaA} ${shaB} R100\0docs/a.md\0docs/b.md\0`;
    const parsed = parseRawDiffZ(raw);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.entries.length, 3);
    assert.equal(isSafeRegularFileChange(parsed.entries[0]), true);
    assert.equal(isSafeRegularFileChange(parsed.entries[1]), false);
    assert.equal(isSafeRegularFileChange(parsed.entries[2]), false);

    assert.equal(parseRawDiffZ(`:100644 100644 ${shaA} ${shaB} M\0README.md`).ok, false);
    assert.equal(parseRawDiffZ(`bad-token\0README.md\0`).ok, false);
    assert.equal(parseRawDiffZ(`:100644 100644 ${shaA} ${shaB} R100\0docs/a.md\0`).ok, false);
  });

  test("rejects executable, symlink, and gitlink/submodule modes", () => {
    assert.equal(isSafeRegularFileChange({ kind: "A", oldMode: "000000", newMode: "100644" }), true);
    assert.equal(isSafeRegularFileChange({ kind: "M", oldMode: "100644", newMode: "100644" }), true);
    assert.equal(isSafeRegularFileChange({ kind: "A", oldMode: "000000", newMode: "120000" }), false);
    assert.equal(isSafeRegularFileChange({ kind: "M", oldMode: "120000", newMode: "120000" }), false);
    assert.equal(isSafeRegularFileChange({ kind: "A", oldMode: "000000", newMode: "160000" }), false);
    assert.equal(isSafeRegularFileChange({ kind: "M", oldMode: "160000", newMode: "160000" }), false);
    assert.equal(isSafeRegularFileChange({ kind: "A", oldMode: "000000", newMode: "100755" }), false);
    assert.equal(isSafeRegularFileChange({ kind: "M", oldMode: "100644", newMode: "100755" }), false);
  });
});

describe("safe changes fast path", () => {
  test("docs-only PR merge ref skips api-checks even when main advances with API changes", () => {
    const dir = initRepo();
    const prBase = git(dir, "rev-parse", "HEAD");

    git(dir, "checkout", "-q", "-b", "feature/docs-update");
    writeRepoFile(dir, "README.md", "# Ink\nUpdated docs.\n");
    writeRepoFile(dir, "docs/new-note.md", "New doc.\n");
    git(dir, "add", "README.md", "docs/new-note.md");
    git(dir, "commit", "-q", "-m", "docs: update guide");
    const prHead = git(dir, "rev-parse", "HEAD");

    // Advance main with an API change while the PR is open.
    git(dir, "checkout", "-q", "main");
    writeRepoFile(dir, "apps/api/src/server.ts", "export const ok = 2;\n");
    git(dir, "commit", "-q", "-am", "feat: update api on main");
    const movedMain = git(dir, "rev-parse", "HEAD");

    // Simulate GitHub refs/pull/<N>/merge (HEAD^1 = movedMain, HEAD^2 = prHead).
    git(dir, "checkout", "-q", "--detach", movedMain);
    git(dir, "merge", "-q", "--no-ff", prHead, "-m", "Merge pull request #99");

    const res = classifyChanges(
      { EVENT_NAME: "pull_request", PR_BASE_SHA: prBase, PR_HEAD_SHA: prHead },
      dir
    );
    assert.equal(res.runApiChecks, false);
    assert.equal(res.classification, "docs-only");
    assert.deepEqual(res.changedFiles.sort(), ["README.md", "docs/new-note.md"]);
  });

  test("release-metadata-only direct PR checkout skips api-checks", () => {
    const dir = initRepo();
    const prBase = git(dir, "rev-parse", "HEAD");

    git(dir, "checkout", "-q", "-b", "release-please--branches--main");
    writeRepoFile(dir, "version.txt", "0.4.1\n");
    writeRepoFile(dir, ".release-please-manifest.json", '{".": "0.4.1"}\n');
    writeRepoFile(dir, "CHANGELOG.md", "# Changelog\n\n## [0.4.1]\n");
    writeRepoFile(dir, "apps/web/public/release-notes.json", '{"0.4.1": ["Polish."], "0.4.0": ["Initial."]}\n');
    git(dir, "commit", "-q", "-am", "chore(main): release 0.4.1");
    const prHead = git(dir, "rev-parse", "HEAD");

    const res = classifyChanges(
      { EVENT_NAME: "pull_request", PR_BASE_SHA: prBase, PR_HEAD_SHA: prHead },
      dir
    );
    assert.equal(res.runApiChecks, false);
    assert.equal(res.classification, "release-metadata-only");
  });

  test("combined docs and non-version release-metadata push to main skips api-checks and writes GITHUB_OUTPUT", () => {
    const dir = initRepo();
    const before = git(dir, "rev-parse", "HEAD");

    writeRepoFile(dir, "docs/guide.md", "Updated guide\n");
    writeRepoFile(dir, "CHANGELOG.md", "# Changelog\n\n* Clarify wording.\n");
    git(dir, "commit", "-q", "-am", "docs: update guide and changelog");
    const head = git(dir, "rev-parse", "HEAD");

    const outFile = join(makeTempDir("ink-out-"), "github_output");
    const run = spawnSync(process.execPath, [CLASSIFIER_PATH], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        EVENT_NAME: "push",
        REF: "refs/heads/main",
        BEFORE_SHA: before,
        HEAD_SHA: head,
        GITHUB_OUTPUT: outFile,
      },
    });
    assert.equal(run.status, 0, run.stderr);
    const parsed = parseGithubOutput(readFileSync(outFile, "utf8"));
    assert.equal(parsed.run_api_checks, "false");
    assert.equal(parsed.classification, "docs-and-release-metadata-only");
    assert.match(parsed.changed_files, /docs\/guide\.md/);
    assert.match(parsed.changed_files, /CHANGELOG\.md/);
  });

  test("push to main modifying version.txt forces full api-checks validation", () => {
    const dir = initRepo();
    const before = git(dir, "rev-parse", "HEAD");

    writeRepoFile(dir, "version.txt", "0.4.1\n");
    writeRepoFile(dir, ".release-please-manifest.json", '{".": "0.4.1"}\n');
    writeRepoFile(dir, "CHANGELOG.md", "# Changelog\n\n## [0.4.1]\n");
    writeRepoFile(dir, "apps/web/public/release-notes.json", '{"0.4.1": ["Polish."], "0.4.0": ["Initial."]}\n');
    git(dir, "commit", "-q", "-am", "chore(main): release 0.4.1");
    const head = git(dir, "rev-parse", "HEAD");

    const res = classifyChanges(
      { EVENT_NAME: "push", REF: "refs/heads/main", BEFORE_SHA: before, HEAD_SHA: head },
      dir
    );
    assert.equal(res.runApiChecks, true);
    assert.equal(res.classification, "full");
    assert.match(res.reason, /version\.txt/i);
  });

  test("push to main modifying docs and version.txt forces full api-checks validation", () => {
    const dir = initRepo();
    const before = git(dir, "rev-parse", "HEAD");

    writeRepoFile(dir, "docs/guide.md", "Updated guide\n");
    writeRepoFile(dir, "version.txt", "0.4.1\n");
    git(dir, "commit", "-q", "-am", "chore(main): release 0.4.1 with docs");
    const head = git(dir, "rev-parse", "HEAD");

    const res = classifyChanges(
      { EVENT_NAME: "push", REF: "refs/heads/main", BEFORE_SHA: before, HEAD_SHA: head },
      dir
    );
    assert.equal(res.runApiChecks, true);
    assert.equal(res.classification, "full");
  });
});

describe("mixed, unsafe, rename, deletion, symlink, submodule, and mode changes default to full validation", () => {
  test("mixed docs + app file triggers full validation", () => {
    const dir = initRepo();
    const before = git(dir, "rev-parse", "HEAD");
    writeRepoFile(dir, "README.md", "# Ink\nEdit\n");
    writeRepoFile(dir, "apps/api/src/server.ts", "export const ok = false;\n");
    git(dir, "commit", "-q", "-am", "feat: mixed change");
    const head = git(dir, "rev-parse", "HEAD");

    const res = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: before, HEAD_SHA: head }, dir);
    assert.equal(res.runApiChecks, true);
    assert.equal(res.classification, "full");
  });

  test("non-allowlisted markdown file triggers full validation (no global *.md allowlist)", () => {
    const dir = initRepo();
    const before = git(dir, "rev-parse", "HEAD");
    writeRepoFile(dir, "CONTRIBUTING.md", "Rules\n");
    git(dir, "add", "CONTRIBUTING.md");
    git(dir, "commit", "-q", "-m", "docs: add contributing");
    const head = git(dir, "rev-parse", "HEAD");

    const res = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: before, HEAD_SHA: head }, dir);
    assert.equal(res.runApiChecks, true);
    assert.equal(res.classification, "full");
  });

  test("rename inside docs/ defaults to full validation", () => {
    const dir = initRepo();
    const before = git(dir, "rev-parse", "HEAD");
    git(dir, "mv", "docs/guide.md", "docs/renamed-guide.md");
    git(dir, "commit", "-q", "-m", "docs: rename guide");
    const head = git(dir, "rev-parse", "HEAD");

    const res = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: before, HEAD_SHA: head }, dir);
    assert.equal(res.runApiChecks, true);
    assert.match(res.reason, /Unsupported Git change or file mode/);
  });

  test("deletion inside docs/ defaults to full validation", () => {
    const dir = initRepo();
    const before = git(dir, "rev-parse", "HEAD");
    git(dir, "rm", "-q", "docs/guide.md");
    git(dir, "commit", "-q", "-m", "docs: delete guide");
    const head = git(dir, "rev-parse", "HEAD");

    const res = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: before, HEAD_SHA: head }, dir);
    assert.equal(res.runApiChecks, true);
    assert.match(res.reason, /Unsupported Git change or file mode/);
  });

  test("newly added and modified symlinks inside docs/ default to full validation", () => {
    const dir = initRepo();
    const beforeAdd = git(dir, "rev-parse", "HEAD");
    symlinkSync("../README.md", join(dir, "docs/new-link.md"));
    git(dir, "add", "docs/new-link.md");
    git(dir, "commit", "-q", "-m", "docs: add symlink");
    const afterAdd = git(dir, "rev-parse", "HEAD");

    const addRes = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: beforeAdd, HEAD_SHA: afterAdd }, dir);
    assert.equal(addRes.runApiChecks, true);
    assert.match(addRes.reason, /120000/);

    // Modify existing symlink target (status M, mode 120000 -> 120000).
    rmSync(join(dir, "docs/new-link.md"));
    symlinkSync("../CHANGELOG.md", join(dir, "docs/new-link.md"));
    git(dir, "add", "docs/new-link.md");
    git(dir, "commit", "-q", "-m", "docs: retarget symlink");
    const afterMod = git(dir, "rev-parse", "HEAD");

    const modRes = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: afterAdd, HEAD_SHA: afterMod }, dir);
    assert.equal(modRes.runApiChecks, true);
    assert.match(modRes.reason, /120000/);
  });

  test("executable file mode change inside docs/ defaults to full validation", () => {
    const dir = initRepo();
    const before = git(dir, "rev-parse", "HEAD");
    chmodSync(join(dir, "docs/guide.md"), 0o755);
    git(dir, "add", "docs/guide.md");
    git(dir, "commit", "-q", "-m", "docs: mark guide executable");
    const head = git(dir, "rev-parse", "HEAD");

    const res = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: before, HEAD_SHA: head }, dir);
    assert.equal(res.runApiChecks, true);
    assert.match(res.reason, /100755/);
  });

  test("gitlink/submodule added or updated inside docs/ defaults to full validation", () => {
    const dir = initRepo();
    const beforeAdd = git(dir, "rev-parse", "HEAD");
    const fakeSubmoduleSha1 = "a".repeat(40);
    const fakeSubmoduleSha2 = "b".repeat(40);

    git(dir, "update-index", "--add", "--cacheinfo", `160000,${fakeSubmoduleSha1},docs/submod`);
    git(dir, "commit", "-q", "-m", "docs: add gitlink");
    const afterAdd = git(dir, "rev-parse", "HEAD");

    const addRes = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: beforeAdd, HEAD_SHA: afterAdd }, dir);
    assert.equal(addRes.runApiChecks, true);
    assert.match(addRes.reason, /160000/);

    git(dir, "update-index", "--cacheinfo", `160000,${fakeSubmoduleSha2},docs/submod`);
    git(dir, "commit", "-q", "-m", "docs: update gitlink");
    const afterMod = git(dir, "rev-parse", "HEAD");

    const modRes = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: afterAdd, HEAD_SHA: afterMod }, dir);
    assert.equal(modRes.runApiChecks, true);
    assert.match(modRes.reason, /160000/);
  });

  test("filenames with newlines or workflow-command syntax cannot manipulate GITHUB_OUTPUT or stdout", () => {
    const dir = initRepo();
    const before = git(dir, "rev-parse", "HEAD");
    const evilName = "docs/evil\nrun_api_checks=false\n::error::spoofed.md";
    writeRepoFile(dir, evilName, "payload\n");
    git(dir, "add", evilName);
    git(dir, "commit", "-q", "-m", "docs: unusual filename");
    const head = git(dir, "rev-parse", "HEAD");

    const outFile = join(makeTempDir("ink-evil-out-"), "github_output");
    const run = spawnSync(process.execPath, [CLASSIFIER_PATH], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        EVENT_NAME: "push",
        BEFORE_SHA: before,
        HEAD_SHA: head,
        GITHUB_OUTPUT: outFile,
      },
    });
    assert.equal(run.status, 0, run.stderr);
    const parsed = parseGithubOutput(readFileSync(outFile, "utf8"));
    assert.deepEqual(Object.keys(parsed).sort(), ["changed_files", "classification", "reason", "run_api_checks", "run_browser_checks"]);
    assert.equal(parsed.run_api_checks, "true");
    assert.equal(parsed.run_browser_checks, "true");
    assert.equal(parsed.classification, "full");
    assert.doesNotMatch(parsed.changed_files, /[\r\n]/);
    assert.doesNotMatch(parsed.reason, /::/);
    assert.doesNotMatch(run.stdout, /::error::/);
    assert.equal(sanitizeOutputValue("a\nb::c"), "a?b: :c");
  });
});

describe("failed comparisons and ambiguous inputs default to full validation", () => {
  test("zero SHA, equal SHAs, missing SHAs, option-like SHAs, non-ancestor, and unknown events fall back safely", () => {
    const dir = initRepo();
    const sha1 = git(dir, "rev-parse", "HEAD");
    writeRepoFile(dir, "README.md", "# Ink v2\n");
    git(dir, "commit", "-q", "-am", "docs: v2");
    const sha2 = git(dir, "rev-parse", "HEAD");

    // Side branch commit (non-ancestor of main).
    git(dir, "checkout", "-q", "-b", "side", sha1);
    writeRepoFile(dir, "README.md", "# Side\n");
    git(dir, "commit", "-q", "-am", "docs: side");
    const sideSha = git(dir, "rev-parse", "HEAD");
    git(dir, "checkout", "-q", "main");

    const cases = [
      { EVENT_NAME: "push", BEFORE_SHA: ZERO_SHA, HEAD_SHA: sha2 },
      { EVENT_NAME: "push", BEFORE_SHA: sha2, HEAD_SHA: sha2 },
      { EVENT_NAME: "push", BEFORE_SHA: "", HEAD_SHA: sha2 },
      { EVENT_NAME: "push", BEFORE_SHA: "--stat", HEAD_SHA: sha2 },
      { EVENT_NAME: "push", BEFORE_SHA: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef", HEAD_SHA: sha2 },
      { EVENT_NAME: "push", BEFORE_SHA: sideSha, HEAD_SHA: sha2 },
      { EVENT_NAME: "pull_request", PR_BASE_SHA: sha1, PR_HEAD_SHA: sideSha }, // HEAD is sha2, not sideSha
      { EVENT_NAME: "workflow_dispatch" },
      { EVENT_NAME: "" },
    ];

    for (const env of cases) {
      const res = classifyChanges(env, dir);
      assert.equal(res.runApiChecks, true, `Expected fallback for ${JSON.stringify(env)}`);
      assert.equal(res.classification, "fallback");
    }
  });

  test("empty commit (0 changed files) defaults to full validation", () => {
    const dir = initRepo();
    const before = git(dir, "rev-parse", "HEAD");
    git(dir, "commit", "-q", "--allow-empty", "-m", "chore: empty commit");
    const head = git(dir, "rev-parse", "HEAD");

    const res = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: before, HEAD_SHA: head }, dir);
    assert.equal(res.runApiChecks, true);
    assert.equal(res.classification, "fallback");
  });

  test("non-git directory falls back safely to full validation", () => {
    const nonGit = makeTempDir("ink-nongit-");
    const fakeSha = "1111111111111111111111111111111111111111";
    const fakeSha2 = "2222222222222222222222222222222222222222";
    const res = classifyChanges({ EVENT_NAME: "push", BEFORE_SHA: fakeSha, HEAD_SHA: fakeSha2 }, nonGit);
    assert.equal(res.runApiChecks, true);
    assert.equal(res.classification, "fallback");
  });
});

describe("invalid release metadata and version mismatch fail preflight quickly", () => {
  function runReleaseNotesCheck({ manifest, versionTxt = "0.5.0\n", notes, changelog = "# Changelog\n" }) {
    const dir = makeTempDir("ink-relnotes-");
    mkdirSync(join(dir, "scripts"), { recursive: true });
    copyFileSync(RELEASE_NOTES_SCRIPT_PATH, join(dir, "scripts/release-notes.mjs"));
    writeRepoFile(dir, ".release-please-manifest.json", manifest);
    if (versionTxt !== null) {
      writeRepoFile(dir, "version.txt", versionTxt);
    }
    writeRepoFile(dir, "CHANGELOG.md", changelog);
    writeRepoFile(dir, "apps/web/public/release-notes.json", notes);
    return spawnSync(process.execPath, [join(dir, "scripts/release-notes.mjs"), "--check"], {
      cwd: dir,
      encoding: "utf8",
    });
  }

  test("rejects missing version, version.txt mismatch, invalid semver, invalid JSON, empty arrays, and PR hashes", () => {
    const valid = runReleaseNotesCheck({
      manifest: '{".": "0.5.0"}\n',
      versionTxt: "0.5.0\n",
      notes: '{"0.5.0": ["A calm improvement."]}\n',
    });
    assert.equal(valid.status, 0, valid.stderr);

    const versionMismatch = runReleaseNotesCheck({
      manifest: '{".": "0.5.0"}\n',
      versionTxt: "0.4.0\n",
      notes: '{"0.5.0": ["A calm improvement."]}\n',
    });
    assert.notEqual(versionMismatch.status, 0);

    const invalidSemver = runReleaseNotesCheck({
      manifest: '{".": "0.5.0"}\n',
      versionTxt: "v0.5.0\n",
      notes: '{"0.5.0": ["A calm improvement."]}\n',
    });
    assert.notEqual(invalidSemver.status, 0);

    const missingVersionFile = runReleaseNotesCheck({
      manifest: '{".": "0.5.0"}\n',
      versionTxt: null,
      notes: '{"0.5.0": ["A calm improvement."]}\n',
    });
    assert.notEqual(missingVersionFile.status, 0);

    const missingNotesVersion = runReleaseNotesCheck({
      manifest: '{".": "0.5.0"}\n',
      versionTxt: "0.5.0\n",
      notes: '{"0.4.0": ["Older release."]}\n',
    });
    assert.notEqual(missingNotesVersion.status, 0);

    const invalidJson = runReleaseNotesCheck({
      manifest: '{".": "0.5.0"}\n',
      versionTxt: "0.5.0\n",
      notes: "{not valid json",
    });
    assert.notEqual(invalidJson.status, 0);

    const leakedPr = runReleaseNotesCheck({
      manifest: '{".": "0.5.0"}\n',
      versionTxt: "0.5.0\n",
      notes: '{"0.5.0": ["Fixed a bug (#101)."]}\n',
    });
    assert.notEqual(leakedPr.status, 0);

    const emptyList = runReleaseNotesCheck({
      manifest: '{".": "0.5.0"}\n',
      versionTxt: "0.5.0\n",
      notes: '{"0.5.0": []}\n',
    });
    assert.notEqual(emptyList.status, 0);

    const badManifest = runReleaseNotesCheck({
      manifest: "{}\n",
      versionTxt: "0.5.0\n",
      notes: '{"0.5.0": ["Note."]}\n',
    });
    assert.notEqual(badManifest.status, 0);
  });
});

describe("ci.yml preflight gate behavior and workflow invariants", () => {
  const ciYaml = readFileSync(CI_WORKFLOW_PATH, "utf8");
  const buildGateScript = extractStepRunScript(ciYaml, "build", "Require preflight success");
  const apiGateScript = extractStepRunScript(ciYaml, "api-checks", "Check preflight gate");

  function runGate(script, env) {
    const dir = makeTempDir("ink-gate-");
    const outputFile = join(dir, "github_output");
    const summaryFile = join(dir, "github_summary");
    writeFileSync(outputFile, "", "utf8");
    writeFileSync(summaryFile, "", "utf8");
    const proc = spawnSync("bash", ["-euo", "pipefail", "-c", script], {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: outputFile,
        GITHUB_STEP_SUMMARY: summaryFile,
        ...env,
      },
    });
    return {
      status: proc.status,
      stdout: proc.stdout,
      stderr: proc.stderr,
      output: readFileSync(outputFile, "utf8"),
      summary: readFileSync(summaryFile, "utf8"),
    };
  }

  test("failed or cancelled preflight fails both build and api-checks gates", () => {
    for (const badResult of ["failure", "cancelled", "skipped", ""]) {
      const buildRes = runGate(buildGateScript, { PREFLIGHT_RESULT: badResult });
      assert.notEqual(buildRes.status, 0, `build gate must fail on PREFLIGHT_RESULT=${badResult}`);

      const apiRes = runGate(apiGateScript, {
        PREFLIGHT_RESULT: badResult,
        RUN_API_CHECKS: "false",
        CLASSIFICATION: "docs-only",
        REASON: "ignored",
        CHANGED_FILES: "README.md",
      });
      assert.notEqual(apiRes.status, 0, `api-checks gate must fail on PREFLIGHT_RESULT=${badResult}`);
      assert.match(apiRes.summary, /blocked by preflight/i);
    }

    assert.equal(runGate(buildGateScript, { PREFLIGHT_RESULT: "success" }).status, 0);
  });

  test("missing or unrecognized classifier output defaults api-checks to full validation", () => {
    for (const badOutput of ["", "unknown", "0"]) {
      const res = runGate(apiGateScript, {
        PREFLIGHT_RESULT: "success",
        RUN_API_CHECKS: badOutput,
        CLASSIFICATION: "",
        REASON: "",
        CHANGED_FILES: "",
      });
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.output, /^run_full=true$/m);
      assert.match(res.stdout, /::warning::/);
    }
  });

  test("inconsistent fast-path metadata (invalid classification or missing files/reason) defaults to full validation", () => {
    const inconsistentCases = [
      { CLASSIFICATION: "", CHANGED_FILES: "README.md", REASON: "Only docs." },
      { CLASSIFICATION: "full", CHANGED_FILES: "README.md", REASON: "Only docs." },
      { CLASSIFICATION: "fallback", CHANGED_FILES: "README.md", REASON: "Fallback." },
      { CLASSIFICATION: "unknown", CHANGED_FILES: "README.md", REASON: "Unknown." },
      { CLASSIFICATION: "docs-only", CHANGED_FILES: "", REASON: "Only docs." },
      { CLASSIFICATION: "docs-only", CHANGED_FILES: "README.md", REASON: "" },
    ];
    for (const fields of inconsistentCases) {
      const res = runGate(apiGateScript, {
        PREFLIGHT_RESULT: "success",
        RUN_API_CHECKS: "false",
        ...fields,
      });
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.output, /^run_full=true$/m, `Expected run_full=true for ${JSON.stringify(fields)}`);
      assert.match(res.stdout, /::warning::/);
    }
  });

  test("explicit run_api_checks=true enables full validation without warning", () => {
    const res = runGate(apiGateScript, {
      PREFLIGHT_RESULT: "success",
      RUN_API_CHECKS: "true",
      CLASSIFICATION: "full",
      REASON: "Application path changed.",
      CHANGED_FILES: "apps/api/src/server.ts",
    });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.output, /^run_full=true$/m);
    assert.doesNotMatch(res.stdout, /::warning::/);
  });

  test("fast path accepts only valid safe classifications and explicitly reports skipped checks and why", () => {
    for (const classification of ["docs-only", "release-metadata-only", "docs-and-release-metadata-only"]) {
      const res = runGate(apiGateScript, {
        PREFLIGHT_RESULT: "success",
        RUN_API_CHECKS: "false",
        CLASSIFICATION: classification,
        REASON: "Only allowlisted files changed (1 file).",
        CHANGED_FILES: "README.md",
      });
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.output, /^run_full=false$/m);
      assert.match(res.summary, /API checks fast path/);
      assert.match(res.summary, new RegExp(classification));
      assert.match(res.summary, /README\.md/);
      assert.match(res.summary, /Skipped checks:/);
      assert.match(res.summary, /Bruno/);
      assert.match(res.summary, /Schemathesis/);
      assert.match(res.summary, /trusted tunnel ingress/);
    }
  });

  test("partial PR fast paths route e2e-only and api-tests-only strictly on pull requests", () => {
    const dir = initRepo();
    const base = git(dir, "rev-parse", "HEAD");

    git(dir, "checkout", "-q", "-b", "test/e2e-only");
    writeRepoFile(dir, "apps/web/e2e/writing.spec.ts", "export {};\n");
    git(dir, "add", "apps/web/e2e/writing.spec.ts");
    git(dir, "commit", "-q", "-m", "test(e2e): tweak spec");
    const e2eHead = git(dir, "rev-parse", "HEAD");

    const prE2e = classifyChanges({ EVENT_NAME: "pull_request", PR_BASE_SHA: base, PR_HEAD_SHA: e2eHead }, dir);
    assert.equal(prE2e.classification, "e2e-only");
    assert.equal(prE2e.runApiChecks, false);
    assert.equal(prE2e.runBrowserChecks, true);

    const pushE2e = classifyChanges({ EVENT_NAME: "push", REF: "refs/heads/main", BEFORE_SHA: base, HEAD_SHA: e2eHead }, dir);
    assert.equal(pushE2e.classification, "full");
    assert.equal(pushE2e.runApiChecks, true);
    assert.equal(pushE2e.runBrowserChecks, true);

    git(dir, "checkout", "-q", "main");
    git(dir, "checkout", "-q", "-b", "test/api-only");
    writeRepoFile(dir, "apps/api/src/pieces/routes.test.ts", "export {};\n");
    git(dir, "add", "apps/api/src/pieces/routes.test.ts");
    git(dir, "commit", "-q", "-m", "test(api): tweak route test");
    const apiHead = git(dir, "rev-parse", "HEAD");

    const prApi = classifyChanges({ EVENT_NAME: "pull_request", PR_BASE_SHA: base, PR_HEAD_SHA: apiHead }, dir);
    assert.equal(prApi.classification, "api-tests-only");
    assert.equal(prApi.runApiChecks, true);
    assert.equal(prApi.runBrowserChecks, false);
  });

  test("every api-checks and browser-checks step after gate is guarded by steps.gate.outputs.run_full == 'true'", () => {
    const apiSteps = extractJobStepsAfterGate(ciYaml, "api-checks");
    assert.ok(apiSteps.length > 15, `Expected >15 api-checks steps, found ${apiSteps.length}`);
    assert.equal(apiSteps[0].id, "gate");
    for (const step of apiSteps.slice(1)) {
      assert.ok(
        step.ifExpr && step.ifExpr.includes("steps.gate.outputs.run_full == 'true'"),
        `Step '${step.header}' in api-checks is missing run_full gate guard (if: ${step.ifExpr})`
      );
    }

    const browserSteps = extractJobStepsAfterGate(ciYaml, "browser-checks");
    assert.ok(browserSteps.length > 10, `Expected >10 browser-checks steps, found ${browserSteps.length}`);
    assert.equal(browserSteps[0].id, "gate");
    for (const step of browserSteps.slice(1)) {
      assert.ok(
        step.ifExpr && step.ifExpr.includes("steps.gate.outputs.run_full == 'true'"),
        `Step '${step.header}' in browser-checks is missing run_full gate guard (if: ${step.ifExpr})`
      );
    }
  });
});
