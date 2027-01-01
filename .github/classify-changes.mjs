import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ZERO_SHA = "0000000000000000000000000000000000000000";
const SHA_RE = /^[0-9a-f]{40}$/i;
const RAW_META_RE = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([A-Z][0-9]*)$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export const REGULAR_FILE_MODE = "100644";
export const ABSENT_FILE_MODE = "000000";

export const SAFE_DOCS_EXACT = new Set(["README.md"]);
export const SAFE_DOCS_PREFIX = "docs/";
export const SAFE_RELEASE_METADATA_EXACT = new Set([
  "CHANGELOG.md",
  "version.txt",
  ".release-please-manifest.json",
  "apps/web/public/release-notes.json",
]);
export const SAFE_E2E_PREFIX = "apps/web/e2e/";
export const SAFE_API_TEST_PREFIXES = [
  "apps/api/src/db-tests/",
  "apps/api/ci/",
];
const BRUNO_FILE_RE = /^apps\/api\/bruno\/.+\.bru$/;
const API_UNIT_TEST_RE = /^apps\/api\/src\/.+\.test\.ts$/;

export const SAFE_CLASSIFICATIONS = new Set([
  "docs-only",
  "release-metadata-only",
  "docs-and-release-metadata-only",
]);

export const PARTIAL_CLASSIFICATIONS = new Set([
  "e2e-only",
  "api-tests-only",
]);

const VALID_CLASSIFICATIONS = new Set([
  ...SAFE_CLASSIFICATIONS,
  ...PARTIAL_CLASSIFICATIONS,
  "full",
  "fallback",
]);

function isFullSha(value) {
  return typeof value === "string" && SHA_RE.test(value);
}

function runGit(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function commitExists(sha, cwd) {
  try {
    runGit(["cat-file", "-e", `${sha}^{commit}`], cwd);
    return true;
  } catch {
    return false;
  }
}

function isAncestor(ancestor, descendant, cwd) {
  try {
    runGit(["merge-base", "--is-ancestor", ancestor, descendant], cwd);
    return true;
  } catch {
    return false;
  }
}

function fullResult(classification, reason, changedFiles = []) {
  return {
    runApiChecks: true,
    runBrowserChecks: true,
    classification,
    reason,
    changedFiles,
  };
}

/** Sanitizes untrusted text so filenames cannot inject newlines or workflow commands. */
export function sanitizeOutputValue(value) {
  return String(value ?? "")
    .replace(/[\x00-\x1f\x7f]+/g, "?")
    .replace(/::/g, ": :")
    .trim();
}

/** Classifies a single repo-relative path into 'docs', 'release-metadata', 'e2e', 'api-tests', or null (unsafe). */
export function classifyPath(filePath) {
  if (typeof filePath !== "string" || filePath.length === 0) return null;
  if (CONTROL_CHAR_RE.test(filePath)) return null;
  if (filePath.startsWith("/") || filePath.includes("\\")) return null;
  const segments = filePath.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) return null;

  if (SAFE_DOCS_EXACT.has(filePath)) return "docs";
  if (filePath.startsWith(SAFE_DOCS_PREFIX) && filePath.length > SAFE_DOCS_PREFIX.length) {
    return "docs";
  }
  if (SAFE_RELEASE_METADATA_EXACT.has(filePath)) return "release-metadata";
  if (filePath.startsWith(SAFE_E2E_PREFIX) && filePath.length > SAFE_E2E_PREFIX.length) {
    return "e2e";
  }
  if (SAFE_API_TEST_PREFIXES.some((prefix) => filePath.startsWith(prefix) && filePath.length > prefix.length)) {
    return "api-tests";
  }
  if (BRUNO_FILE_RE.test(filePath)) return "api-tests";
  if (API_UNIT_TEST_RE.test(filePath)) return "api-tests";
  return null;
}

/** Checks that a diff entry is a plain regular-file addition or modification (no symlinks, submodules, or mode changes). */
export function isSafeRegularFileChange(entry) {
  if (!entry || typeof entry !== "object") return false;
  if (entry.kind === "A") {
    return entry.oldMode === ABSENT_FILE_MODE && entry.newMode === REGULAR_FILE_MODE;
  }
  if (entry.kind === "M") {
    return entry.oldMode === REGULAR_FILE_MODE && entry.newMode === REGULAR_FILE_MODE;
  }
  return false;
}

/** Parses `git diff --raw -z -M --no-abbrev` output into structured entries with modes and paths. */
export function parseRawDiffZ(raw) {
  if (typeof raw !== "string" || raw.length === 0) return { ok: true, entries: [] };
  const tokens = raw.split("\0");
  if (tokens[tokens.length - 1] !== "") {
    return { ok: false, error: "Malformed NUL-delimited git diff output (missing trailing NUL)." };
  }
  tokens.pop();

  const entries = [];
  let i = 0;
  while (i < tokens.length) {
    const meta = tokens[i++];
    const match = RAW_META_RE.exec(meta);
    if (!match) {
      return { ok: false, error: "Malformed git diff raw metadata token." };
    }
    const [, oldMode, newMode, , , status] = match;
    const kind = status[0];
    if (kind === "R" || kind === "C") {
      if (i + 1 >= tokens.length) {
        return { ok: false, error: `Incomplete ${status} entry in git diff output.` };
      }
      const oldPath = tokens[i++];
      const newPath = tokens[i++];
      entries.push({ oldMode, newMode, status, kind, paths: [oldPath, newPath] });
    } else {
      if (i >= tokens.length) {
        return { ok: false, error: `Incomplete ${status} entry in git diff output.` };
      }
      const filePath = tokens[i++];
      entries.push({ oldMode, newMode, status, kind, paths: [filePath] });
    }
  }
  return { ok: true, entries };
}

/** Resolves the immutable commit range (from, to) to compare for the current event. */
export function resolveCommitRange(env, cwd = process.cwd()) {
  const eventName = (env.EVENT_NAME ?? "").trim();

  if (eventName === "pull_request") {
    const baseSha = (env.PR_BASE_SHA ?? "").trim().toLowerCase();
    const headSha = (env.PR_HEAD_SHA ?? "").trim().toLowerCase();

    if (!isFullSha(baseSha) || baseSha === ZERO_SHA) {
      return { ok: false, reason: "Missing or invalid pull_request base SHA." };
    }
    if (!isFullSha(headSha) || headSha === ZERO_SHA) {
      return { ok: false, reason: "Missing or invalid pull_request head SHA." };
    }
    if (!commitExists(baseSha, cwd) || !commitExists(headSha, cwd)) {
      return { ok: false, reason: "Pull request base or head commit is unavailable in local Git history." };
    }

    let headParentsLine;
    try {
      headParentsLine = runGit(["rev-list", "--parents", "-n", "1", "HEAD"], cwd).trim();
    } catch {
      return { ok: false, reason: "Unable to inspect checked-out HEAD commit." };
    }

    const parts = headParentsLine.split(/\s+/).map((s) => s.toLowerCase());
    const checkedOutHead = parts[0];
    const parents = parts.slice(1);

    // Standard GitHub Actions pull_request merge ref (refs/pull/<N>/merge):
    // HEAD is a 2-parent merge commit whose second parent is PR_HEAD_SHA and
    // whose first parent contains PR_BASE_SHA.
    if (parents.length === 2 && parents[1] === headSha) {
      if (!isAncestor(baseSha, parents[0], cwd)) {
        return { ok: false, reason: "Pull request base SHA is not an ancestor of merge parent HEAD^1." };
      }
      return { ok: true, from: parents[0], to: checkedOutHead };
    }

    // Direct checkout of the PR head commit.
    if (checkedOutHead === headSha) {
      try {
        const mergeBase = runGit(["merge-base", baseSha, headSha], cwd).trim().toLowerCase();
        if (!isFullSha(mergeBase)) {
          return { ok: false, reason: "Failed to resolve merge-base for pull request." };
        }
        return { ok: true, from: mergeBase, to: headSha };
      } catch {
        return { ok: false, reason: "Failed to compute merge-base between pull request base and head." };
      }
    }

    return { ok: false, reason: "Checked-out HEAD does not match pull request head SHA or merge ref." };
  }

  if (eventName === "push") {
    const beforeSha = (env.BEFORE_SHA ?? "").trim().toLowerCase();
    const headSha = (env.HEAD_SHA ?? "").trim().toLowerCase();

    if (!isFullSha(beforeSha)) {
      return { ok: false, reason: "Missing or invalid push before SHA." };
    }
    if (!isFullSha(headSha) || headSha === ZERO_SHA) {
      return { ok: false, reason: "Missing or invalid push head SHA." };
    }
    if (beforeSha === ZERO_SHA) {
      return { ok: false, reason: "Initial or new-branch push (zero before SHA)." };
    }
    if (beforeSha === headSha) {
      return { ok: false, reason: "Push before SHA equals head SHA." };
    }
    if (!commitExists(beforeSha, cwd) || !commitExists(headSha, cwd)) {
      return { ok: false, reason: "Push before or head commit is unavailable in local Git history." };
    }

    let checkedOutHead;
    try {
      checkedOutHead = runGit(["rev-parse", "--verify", "HEAD^{commit}"], cwd).trim().toLowerCase();
    } catch {
      return { ok: false, reason: "Unable to resolve checked-out HEAD commit." };
    }
    if (checkedOutHead !== headSha) {
      return { ok: false, reason: "Checked-out HEAD does not match push head SHA." };
    }
    if (!isAncestor(beforeSha, headSha, cwd)) {
      return { ok: false, reason: "Push before SHA is not an ancestor of head SHA." };
    }

    return { ok: true, from: beforeSha, to: headSha };
  }

  return { ok: false, reason: `Unsupported or missing event name '${sanitizeOutputValue(eventName) || "(empty)"}'.` };
}

/** Evaluates Git changes and decides whether api-checks must run in full. */
export function classifyChanges(env, cwd = process.cwd()) {
  const range = resolveCommitRange(env, cwd);
  if (!range.ok) {
    return fullResult("fallback", `${range.reason} Defaulting to full validation.`);
  }

  let rawDiff;
  try {
    rawDiff = runGit(["diff", "--raw", "-z", "-M", "--no-abbrev", range.from, range.to], cwd);
  } catch {
    return fullResult("fallback", "Git diff comparison failed. Defaulting to full validation.");
  }

  const parsed = parseRawDiffZ(rawDiff);
  if (!parsed.ok) {
    return fullResult("fallback", `${parsed.error} Defaulting to full validation.`);
  }

  if (parsed.entries.length === 0) {
    return fullResult("fallback", "No changed files detected in commit range. Defaulting to full validation.");
  }

  const allPaths = [];
  const unsafeEntries = [];
  const unsafePaths = [];
  let hasDocs = false;
  let hasReleaseMetadata = false;
  let hasE2e = false;
  let hasApiTests = false;

  for (const entry of parsed.entries) {
    for (const p of entry.paths) allPaths.push(p);

    if (!isSafeRegularFileChange(entry)) {
      const safeLabel = entry.paths.map(sanitizeOutputValue).join(" -> ");
      unsafeEntries.push(`${entry.status}(${entry.oldMode}->${entry.newMode}):${safeLabel}`);
      continue;
    }

    const category = classifyPath(entry.paths[0]);
    if (category === "docs") {
      hasDocs = true;
    } else if (category === "release-metadata") {
      hasReleaseMetadata = true;
    } else if (category === "e2e") {
      hasE2e = true;
    } else if (category === "api-tests") {
      hasApiTests = true;
    } else {
      unsafePaths.push(sanitizeOutputValue(entry.paths[0]));
    }
  }

  if (unsafeEntries.length > 0) {
    const sample = unsafeEntries.slice(0, 3).join(", ");
    return fullResult(
      "full",
      `Unsupported Git change or file mode detected (${sample}). Running full validation.`,
      allPaths
    );
  }

  if (unsafePaths.length > 0) {
    const sample = unsafePaths.slice(0, 3).join(", ");
    const suffix = unsafePaths.length > 3 ? ` (+${unsafePaths.length - 3} more)` : "";
    return fullResult(
      "full",
      `Application or configuration path changed (${sample}${suffix}). Running full validation.`,
      allPaths
    );
  }

  const eventName = (env.EVENT_NAME ?? "").trim();
  const ref = (env.REF ?? env.GITHUB_REF ?? "").trim();
  if (eventName === "push" && (ref === "" || ref === "refs/heads/main") && allPaths.includes("version.txt")) {
    return fullResult(
      "full",
      "Release commit on main (version.txt changed). Running full validation.",
      allPaths
    );
  }

  const count = allPaths.length;
  const noun = count === 1 ? "file" : "files";
  // Partial fast paths only apply on pull requests; pushes to main always run full validation when code/tests change.
  if (hasE2e || hasApiTests) {
    if (eventName === "pull_request" && hasE2e && !hasApiTests && !hasReleaseMetadata) {
      return {
        runApiChecks: false,
        runBrowserChecks: true,
        classification: "e2e-only",
        reason: `Only allowlisted browser E2E test files (and optional docs) changed (${count} ${noun}).`,
        changedFiles: allPaths,
      };
    }
    if (eventName === "pull_request" && hasApiTests && !hasE2e && !hasReleaseMetadata) {
      return {
        runApiChecks: true,
        runBrowserChecks: false,
        classification: "api-tests-only",
        reason: `Only allowlisted API test/contract files (and optional docs) changed (${count} ${noun}).`,
        changedFiles: allPaths,
      };
    }
    return fullResult(
      "full",
      `Mixed test or release-metadata paths changed (${count} ${noun}). Running full validation.`,
      allPaths
    );
  }
  if (hasDocs && hasReleaseMetadata) {
    return {
      runApiChecks: false,
      runBrowserChecks: false,
      classification: "docs-and-release-metadata-only",
      reason: `Only allowlisted documentation and release-metadata files changed (${count} ${noun}).`,
      changedFiles: allPaths,
    };
  }
  if (hasReleaseMetadata) {
    return {
      runApiChecks: false,
      runBrowserChecks: false,
      classification: "release-metadata-only",
      reason: `Only allowlisted release-metadata files changed (${count} ${noun}).`,
      changedFiles: allPaths,
    };
  }
  return {
    runApiChecks: false,
    runBrowserChecks: false,
    classification: "docs-only",
    reason: `Only allowlisted documentation files changed (${count} ${noun}).`,
    changedFiles: allPaths,
  };
}

function formatChangedFiles(paths) {
  if (!paths || paths.length === 0) return "";
  const shown = paths.slice(0, 20).map(sanitizeOutputValue);
  if (paths.length > 20) {
    shown.push(`(+${paths.length - 20} more)`);
  }
  return shown.join(", ");
}

/** Writes outputs to GITHUB_OUTPUT using random heredoc delimiters so values cannot inject keys. */
export function writeGithubOutput(outputPath, fields) {
  const delimiter = `__INK_OUTPUT_${randomBytes(16).toString("hex")}__`;
  const blocks = [];
  for (const [key, rawValue] of Object.entries(fields)) {
    const safeValue = sanitizeOutputValue(rawValue);
    blocks.push(`${key}<<${delimiter}\n${safeValue}\n${delimiter}\n`);
  }
  appendFileSync(outputPath, blocks.join(""), "utf8");
}

function main() {
  const result = classifyChanges(process.env, process.cwd());
  const classification = VALID_CLASSIFICATIONS.has(result.classification)
    ? result.classification
    : "fallback";
  const allowSkipApi =
    SAFE_CLASSIFICATIONS.has(classification) || classification === "e2e-only";
  const allowSkipBrowser =
    SAFE_CLASSIFICATIONS.has(classification) || classification === "api-tests-only";
  const runApiChecks =
    result.runApiChecks === false && allowSkipApi && result.changedFiles.length > 0
      ? "false"
      : "true";
  const runBrowserChecks =
    result.runBrowserChecks === false && allowSkipBrowser && result.changedFiles.length > 0
      ? "false"
      : "true";
  const reason = sanitizeOutputValue(result.reason);
  const changedFiles = formatChangedFiles(result.changedFiles);

  if (classification === "fallback") {
    console.log(`::warning::${reason}`);
  }
  console.log(`classification=${classification}`);
  console.log(`run_api_checks=${runApiChecks}`);
  console.log(`run_browser_checks=${runBrowserChecks}`);
  console.log(`reason=${reason}`);
  if (changedFiles) {
    console.log(`changed_files=${changedFiles}`);
  }

  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath) {
    writeGithubOutput(outputPath, {
      run_api_checks: runApiChecks,
      run_browser_checks: runBrowserChecks,
      classification,
      reason,
      changed_files: changedFiles,
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
