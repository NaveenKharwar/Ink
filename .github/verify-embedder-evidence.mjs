import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  ApiRequestError,
  assertValidNumber,
  fetchAllPages,
  githubGetJson,
  parseNumericEnv,
} from "./release-github-utils.mjs";

const SHA_RE = /^[0-9a-f]{40}$/i;
const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const LS_TREE_ENTRY_RE = /^([0-7]{6}) (blob|tree|commit) ([0-9a-f]{40,64})\t([\s\S]+)$/;
const MAX_EMBEDDER_RUN_PAGES = 10;
const MAX_EMBEDDER_JOB_PAGES = 10;
const DEFAULT_MAX_WINDOW_COMMITS = 500;
const DEFAULT_MAX_FORWARD_COMMITS = 200;
const DEFAULT_MAX_PARTITION_REQUESTS = 64;
const PARTITION_HORIZON_DAYS = [95, 405];

export const EMBEDDER_WORKFLOW_FILE = "embedder.yml";
export const EMBEDDER_WORKFLOW_PATH = `.github/workflows/${EMBEDDER_WORKFLOW_FILE}`;

export const EMBEDDER_INPUT_PATHS = [
  "apps/embedder",
  ".dockerignore",
  EMBEDDER_WORKFLOW_PATH,
];

export const EMBEDDER_WORKFLOW_TRIGGERS = [
  "apps/embedder/**",
  ".dockerignore",
  EMBEDDER_WORKFLOW_PATH,
];

export const REQUIRED_EMBEDDER_FILES = [
  "apps/embedder/Dockerfile",
  "apps/embedder/gemma.py",
  "apps/embedder/gemma_service.py",
  "apps/embedder/gemma-configuration.json",
  "apps/embedder/gemma-checksums.json",
  "apps/embedder/test_gemma.py",
  "apps/embedder/test_gemma_service.py",
  "apps/embedder/test_gemma_model.py",
  "apps/embedder/requirements-pip.txt",
  "apps/embedder/requirements-ci.txt",
  "apps/embedder/requirements-arm64.txt",
  "apps/embedder/requirements-dev.txt",
  ".dockerignore",
  EMBEDDER_WORKFLOW_PATH,
];

export const ALLOWED_EMBEDDER_MODES = new Set(["100644", "100755"]);
export const ALLOWED_EMBEDDER_EVENTS = new Set(["push", "workflow_dispatch"]);
export const EXPECTED_RUNNER_GROUP_NAME = "GitHub Actions";

export const REQUIRED_EMBEDDER_JOBS = [
  { name: "embedder-tests (amd64)", arch: "amd64", expectedLabel: "ubuntu-24.04" },
  { name: "embedder-tests (arm64)", arch: "arm64", expectedLabel: "ubuntu-24.04-arm" },
];

export const REQUIRED_EMBEDDER_STEPS = [
  "Build the embedder test image",
  "Run the tests in the image",
];

const FAIL_CONCLUSIONS = new Set([
  "failure",
  "cancelled",
  "timed_out",
  "action_required",
  "stale",
  "neutral",
  "skipped",
]);

/** Signals a valid Git tree that does not conform to current embedder input requirements (tree boundary). */
export class EmbedderInputTreeError extends Error {
  constructor(message) {
    super(message);
    this.name = "EmbedderInputTreeError";
  }
}

/** Default Git command runner returning { ok, stdout, stderr }. */
export function defaultGitExec(args, cwd, extraEnv = null) {
  try {
    const stdout = execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    });
    return { ok: true, stdout, stderr: "" };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err.stdout ?? ""),
      stderr: String(err.stderr ?? err.message ?? ""),
    };
  }
}

/** Refreshes `branchRef` from `origin` using transient env-only Git auth (never persisted to disk or argv). */
export function defaultRefreshMainRef({
  branch = "main",
  branchRef = `refs/remotes/origin/${branch}`,
  token = "",
  serverUrl = "https://github.com",
  cwd = process.cwd(),
  gitExec = defaultGitExec,
}) {
  const normalizedServer = String(serverUrl || "https://github.com").replace(/\/+$/, "");
  const extraEnv = token
    ? {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: `http.${normalizedServer}/.extraheader`,
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`, "utf8").toString("base64")}`,
      }
    : null;
  const res = gitExec(
    ["fetch", "--no-tags", "origin", `+refs/heads/${branch}:${branchRef}`],
    cwd,
    extraEnv
  );
  if (!res.ok) {
    throw new Error(`Failed to refresh '${branchRef}' from origin: ${res.stderr.trim() || "unknown error"}`);
  }
}

function parseTimestampMs(value) {
  if (typeof value !== "string" || value.trim() === "") return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Parses NUL-delimited `git ls-tree -r --full-tree -z` output into validated entries. */
export function parseLsTreeZ(raw) {
  if (typeof raw !== "string") {
    return { ok: false, kind: "malformed", error: "Non-string git ls-tree output for embedder inputs." };
  }
  if (raw.length === 0) {
    return { ok: false, kind: "empty", error: "Empty git ls-tree output for embedder inputs." };
  }
  const tokens = raw.split("\0");
  if (tokens[tokens.length - 1] !== "") {
    return {
      ok: false,
      kind: "malformed",
      error: "Malformed NUL-delimited git ls-tree output (missing trailing NUL).",
    };
  }
  tokens.pop();
  if (tokens.length === 0) {
    return { ok: false, kind: "empty", error: "No tracked embedder input entries found." };
  }

  const entries = [];
  const seenPaths = new Set();
  for (const token of tokens) {
    const match = LS_TREE_ENTRY_RE.exec(token);
    if (!match) {
      return { ok: false, kind: "malformed", error: `Malformed git ls-tree entry: ${token.slice(0, 80)}` };
    }
    const [, mode, type, oid, entryPath] = match;
    if (seenPaths.has(entryPath)) {
      return { ok: false, kind: "malformed", error: `Duplicate path in git ls-tree output: ${entryPath}` };
    }
    seenPaths.add(entryPath);
    entries.push({ mode, type, oid: oid.toLowerCase(), path: entryPath });
  }
  return { ok: true, entries };
}

/**
 * Computes a deterministic SHA-256 fingerprint over all tracked embedder inputs at a commit.
 * Uses unambiguous length-prefixed NUL-delimited canonical serialization and rejects
 * symlinks, submodules/gitlinks, non-blobs, and missing mandatory files.
 */
export function computeEmbedderInputFingerprint(
  commitSha,
  { cwd = process.cwd(), gitExec = defaultGitExec, requiredFiles = REQUIRED_EMBEDDER_FILES } = {}
) {
  if (!SHA_RE.test(commitSha ?? "")) {
    throw new Error(`Invalid commit SHA '${commitSha ?? ""}' for embedder input fingerprint.`);
  }

  const res = gitExec(
    ["ls-tree", "-r", "--full-tree", "-z", commitSha, "--", ...EMBEDDER_INPUT_PATHS],
    cwd
  );
  if (!res.ok) {
    throw new Error(`Failed to inspect embedder inputs at ${commitSha}: ${res.stderr.trim()}`);
  }

  const parsed = parseLsTreeZ(res.stdout);
  if (!parsed.ok) {
    if (parsed.kind === "empty") {
      throw new EmbedderInputTreeError(`Invalid embedder input tree at ${commitSha}: ${parsed.error}`);
    }
    throw new Error(`Invalid embedder input tree at ${commitSha}: ${parsed.error}`);
  }

  const entries = parsed.entries;
  const pathSet = new Set();
  for (const entry of entries) {
    if (entry.type !== "blob" || !ALLOWED_EMBEDDER_MODES.has(entry.mode)) {
      throw new EmbedderInputTreeError(
        `Unsupported Git object in embedder inputs at ${commitSha}: ${entry.mode} ${entry.type} ${entry.path}`
      );
    }
    pathSet.add(entry.path);
  }

  for (const required of requiredFiles) {
    if (!pathSet.has(required)) {
      throw new EmbedderInputTreeError(`Missing required embedder input '${required}' at ${commitSha}.`);
    }
  }

  const sorted = [...entries].sort((a, b) =>
    Buffer.compare(Buffer.from(a.path, "utf8"), Buffer.from(b.path, "utf8"))
  );

  const hash = createHash("sha256");
  hash.update("ink-embedder-inputs-v1\0", "utf8");
  for (const entry of sorted) {
    const pathBytes = Buffer.from(entry.path, "utf8");
    hash.update(`${entry.mode}\0${entry.type}\0${entry.oid}\0${pathBytes.length}:`, "utf8");
    hash.update(pathBytes);
    hash.update("\0", "utf8");
  }

  return {
    fingerprint: `sha256:${hash.digest("hex")}`,
    fileCount: sorted.length,
  };
}

/**
 * Computes a neighbor commit's fingerprint during window walks.
 * Returns null only for genuine tree-shape boundaries (e.g. pre-embedder commits or non-matching modes);
 * rethrows Git execution or stream-parsing failures so verification always fails closed.
 */
function tryComputeNeighborFingerprint(commitSha, options) {
  try {
    return computeEmbedderInputFingerprint(commitSha, options);
  } catch (err) {
    if (err instanceof EmbedderInputTreeError) {
      return null;
    }
    throw err;
  }
}

/**
 * Fetches authoritative `heads/<branch>` SHA from GitHub and ensures local `branchRef` matches it.
 * When `localMainSha !== remoteMainSha` and `refreshMainRefImpl` is supplied, refreshes `branchRef`
 * once and re-verifies exact equality so verification never authorizes using an outdated window.
 */
export async function verifyMainBranchRef({
  repo,
  token,
  branch = "main",
  branchRef = `refs/remotes/origin/${branch}`,
  apiUrl = "https://api.github.com",
  serverUrl = "https://github.com",
  cwd = process.cwd(),
  gitExec = defaultGitExec,
  fetchImpl = fetch,
  refreshMainRefImpl = null,
}) {
  const resolveLocal = () => {
    const localRes = gitExec(["rev-parse", "--verify", `${branchRef}^{commit}`], cwd);
    if (!localRes.ok) {
      throw new Error(
        `Local branch ref '${branchRef}' is missing or invalid: ${localRes.stderr.trim()}`
      );
    }
    const sha = localRes.stdout.trim().toLowerCase();
    if (!SHA_RE.test(sha)) {
      throw new Error(`Resolved invalid SHA '${sha}' for '${branchRef}'.`);
    }
    return sha;
  };

  const baseUrl = apiUrl.replace(/\/+$/, "");
  const refUrl = `${baseUrl}/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`;
  const { data: refData } = await githubGetJson(refUrl, token, fetchImpl);
  const remoteMainSha = String(refData?.object?.sha ?? "").trim().toLowerCase();
  if (refData?.object?.type !== "commit" || !SHA_RE.test(remoteMainSha)) {
    throw new Error(
      `Authoritative GitHub ref 'heads/${branch}' returned invalid commit metadata.`
    );
  }

  let localMainSha = resolveLocal();
  if (localMainSha === remoteMainSha) {
    return { localMainSha, remoteMainSha, refreshed: false };
  }

  if (refreshMainRefImpl) {
    await refreshMainRefImpl({ branch, branchRef, token, serverUrl, cwd, gitExec });
    localMainSha = resolveLocal();
    if (localMainSha === remoteMainSha) {
      return { localMainSha, remoteMainSha, refreshed: true };
    }
  }

  throw new ApiRequestError(
    `Local '${branchRef}' (${localMainSha}) does not match authoritative GitHub '${branch}' (${remoteMainSha}). Refusing to verify against an outdated evidence window.`,
    { status: 0, retryable: Boolean(refreshMainRefImpl), code: "MAIN_REF_ADVANCED" }
  );
}

/**
 * Resolves the contiguous unchanged-input commit window on main's first-parent history
 * containing `sha`. Walks commits directly without Git path-history simplification so
 * merge commits, reverts, and mode/tree changes cannot omit relevant diffs.
 * Bounding backward/forward steps stops extending the window without throwing so long
 * unchanged histories never permanently deadlock releases.
 */
export function resolveUnchangedEmbedderWindow({
  sha,
  branchRef = "refs/remotes/origin/main",
  cwd = process.cwd(),
  gitExec = defaultGitExec,
  maxWindowCommits = DEFAULT_MAX_WINDOW_COMMITS,
  maxForwardCommits = DEFAULT_MAX_FORWARD_COMMITS,
}) {
  if (!SHA_RE.test(sha ?? "")) {
    throw new Error(`Invalid release commit SHA '${sha ?? ""}'.`);
  }
  assertValidNumber(maxWindowCommits, "maxWindowCommits", { min: 1, allowZero: true, integer: true });
  assertValidNumber(maxForwardCommits, "maxForwardCommits", { min: 0, allowZero: true, integer: true });

  const targetSha = sha.toLowerCase();

  const headRes = gitExec(["rev-parse", "--verify", "HEAD^{commit}"], cwd);
  if (!headRes.ok) {
    throw new Error(`Unable to inspect checked-out HEAD commit: ${headRes.stderr.trim()}`);
  }
  const checkedOutHead = headRes.stdout.trim().toLowerCase();
  if (checkedOutHead !== targetSha) {
    throw new Error(`Checked-out HEAD (${checkedOutHead}) does not match release SHA (${targetSha}).`);
  }

  const branchTipRes = gitExec(["rev-parse", "--verify", `${branchRef}^{commit}`], cwd);
  if (!branchTipRes.ok) {
    throw new Error(`Branch ref '${branchRef}' is unavailable in local Git history.`);
  }
  const branchTipSha = branchTipRes.stdout.trim().toLowerCase();

  const revListRes = gitExec(["rev-list", "--first-parent", branchTipSha], cwd);
  if (!revListRes.ok) {
    throw new Error(`Failed to walk first-parent history from ${branchRef}: ${revListRes.stderr.trim()}`);
  }
  const mainCommits = revListRes.stdout
    .split("\n")
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);

  const releaseIdx = mainCommits.indexOf(targetSha);
  if (releaseIdx === -1) {
    throw new Error(
      `Release commit ${targetSha} is not on '${branchRef}' first-parent history (tip=${branchTipSha}).`
    );
  }

  const target = computeEmbedderInputFingerprint(targetSha, { cwd, gitExec });
  const windowCommits = new Set([targetSha]);
  let introducingCommit = targetSha;
  let forwardEndCommit = targetSha;
  let backwardBounded = false;
  let forwardBounded = false;

  // Backward first-parent walk: stop at the first differing commit or cap (never deadlock on long unchanged spans).
  let backwardSteps = 0;
  for (let i = releaseIdx + 1; i < mainCommits.length; i += 1) {
    backwardSteps += 1;
    if (backwardSteps > maxWindowCommits) {
      backwardBounded = true;
      break;
    }
    const candidateSha = mainCommits[i];
    const candidate = tryComputeNeighborFingerprint(candidateSha, { cwd, gitExec });
    if (!candidate || candidate.fingerprint !== target.fingerprint) {
      break;
    }
    windowCommits.add(candidateSha);
    introducingCommit = candidateSha;
  }

  // Bounded forward first-parent walk toward main tip: allows workflow_dispatch recovery on a
  // newer main commit only while every intervening commit keeps identical embedder inputs.
  let forwardSteps = 0;
  for (let i = releaseIdx - 1; i >= 0; i -= 1) {
    forwardSteps += 1;
    if (forwardSteps > maxForwardCommits) {
      forwardBounded = true;
      break;
    }
    const candidateSha = mainCommits[i];
    const candidate = tryComputeNeighborFingerprint(candidateSha, { cwd, gitExec });
    if (!candidate || candidate.fingerprint !== target.fingerprint) {
      break;
    }
    windowCommits.add(candidateSha);
    forwardEndCommit = candidateSha;
  }

  return {
    fingerprint: target.fingerprint,
    fileCount: target.fileCount,
    releaseSha: targetSha,
    branchTipSha,
    introducingCommit,
    forwardEndCommit,
    backwardBounded,
    forwardBounded,
    windowCommits,
  };
}

/** Filters workflow runs to trusted embedder runs on exact repo, workflow, branch, event, and window. */
export function filterMatchingEmbedderRuns(
  runs,
  { repo, workflowId, workflowPath = EMBEDDER_WORKFLOW_PATH, branch = "main", windowCommits }
) {
  const targetRepo = repo.toLowerCase();

  return runs.filter((run) => {
    if (!run || typeof run !== "object") return false;
    if (!Number.isInteger(run.id) || run.id <= 0) return false;
    if (!Number.isInteger(run.run_attempt) || run.run_attempt < 1) return false;
    if (run.workflow_id !== workflowId) return false;
    if (run.path !== workflowPath) return false;
    if (typeof run.repository?.full_name !== "string" || run.repository.full_name.toLowerCase() !== targetRepo) {
      return false;
    }
    if (
      run.head_repository !== undefined &&
      (typeof run.head_repository?.full_name !== "string" ||
        run.head_repository.full_name.toLowerCase() !== targetRepo)
    ) {
      return false;
    }
    if (run.head_branch !== branch) return false;
    if (!ALLOWED_EMBEDDER_EVENTS.has(run.event)) return false;
    if (typeof run.head_sha !== "string" || !windowCommits.has(run.head_sha.toLowerCase())) {
      return false;
    }
    return true;
  });
}

/** Sorts matching runs by most recent attempt execution activity first so reruns of older runs surface first. */
export function sortEmbedderRunsMostRecentFirst(runs) {
  return [...runs].sort((a, b) => {
    const startA = parseTimestampMs(a.run_started_at) || parseTimestampMs(a.created_at);
    const startB = parseTimestampMs(b.run_started_at) || parseTimestampMs(b.created_at);
    if (startB !== startA) return startB - startA;

    const updatedA = parseTimestampMs(a.updated_at);
    const updatedB = parseTimestampMs(b.updated_at);
    if (updatedB !== updatedA) return updatedB - updatedA;

    const numDiff = (b.run_number ?? 0) - (a.run_number ?? 0);
    if (numDiff !== 0) return numDiff;

    const createdA = parseTimestampMs(a.created_at);
    const createdB = parseTimestampMs(b.created_at);
    if (createdB !== createdA) return createdB - createdA;

    return (b.id ?? 0) - (a.id ?? 0);
  });
}

/**
 * Evaluates matching embedder runs in the unchanged-input window.
 * Never authorizes if any matching run is in flight, if the most recent run failed, or if
 * another run in the window concluded non-success after the candidate attempt started or with
 * a higher run_number.
 */
export function evaluateEmbedderRuns(
  matchingRuns,
  { workflowPath = EMBEDDER_WORKFLOW_PATH, branch = "main" } = {}
) {
  if (matchingRuns.length === 0) {
    return {
      state: "missing",
      reason: "No matching Embedder workflow run found in the unchanged-input window on main.",
    };
  }

  const sorted = sortEmbedderRunsMostRecentFirst(matchingRuns);

  const activeRun = sorted.find((run) => run.status !== "completed");
  if (activeRun) {
    return {
      state: "pending",
      run: activeRun,
      reason: `Embedder run ${activeRun.id} (attempt ${activeRun.run_attempt}, commit ${activeRun.head_sha}) is ${activeRun.status}.`,
    };
  }

  const latest = sorted[0];
  if (latest.conclusion !== "success") {
    return {
      state: "failed",
      run: latest,
      reason: `Most recent Embedder run ${latest.id} (attempt ${latest.run_attempt}, commit ${latest.head_sha}) concluded '${latest.conclusion ?? "unknown"}'. Trigger a new '${workflowPath}' workflow_dispatch run on '${branch}' (or rerun all jobs on run ${latest.id}) and rerun failed jobs on Release.`,
    };
  }

  const latestStartMs = parseTimestampMs(latest.run_started_at) || parseTimestampMs(latest.created_at);
  for (const other of sorted.slice(1)) {
    if (other.conclusion === "success") continue;
    if ((other.run_number ?? 0) > (latest.run_number ?? 0)) {
      return {
        state: "failed",
        run: other,
        reason: `Newer Embedder run ${other.id} (run #${other.run_number}, attempt ${other.run_attempt}) concluded '${other.conclusion ?? "unknown"}' and blocks reusing older run ${latest.id}. Trigger a new '${workflowPath}' workflow_dispatch run on '${branch}' and rerun failed jobs on Release.`,
      };
    }
    const otherUpdatedMs =
      parseTimestampMs(other.updated_at) ||
      parseTimestampMs(other.run_started_at) ||
      parseTimestampMs(other.created_at);
    if (latestStartMs > 0 && otherUpdatedMs > latestStartMs) {
      return {
        state: "failed",
        run: other,
        reason: `Conflicting Embedder run ${other.id} (attempt ${other.run_attempt}) finished '${other.conclusion ?? "unknown"}' after run ${latest.id} started and blocks promotion. Trigger a new '${workflowPath}' workflow_dispatch run on '${branch}' and rerun failed jobs on Release.`,
      };
    }
  }

  return { state: "inspect_jobs", run: latest };
}

/** Validates both AMD64 and ARM64 matrix jobs, runner provenance, and mandatory steps for one run attempt. */
export function evaluateEmbedderAttemptJobs(
  jobs,
  {
    run,
    branch = "main",
    requiredJobs = REQUIRED_EMBEDDER_JOBS,
    requiredSteps = REQUIRED_EMBEDDER_STEPS,
    expectedRunnerGroup = EXPECTED_RUNNER_GROUP_NAME,
  }
) {
  const expectedSha = String(run?.head_sha ?? "").toLowerCase();

  if (!Array.isArray(jobs) || jobs.length === 0) {
    return {
      state: "failed",
      reason: `Embedder run ${run.id} (attempt ${run.run_attempt}) returned no jobs.`,
    };
  }

  for (const job of jobs) {
    if (!job || typeof job !== "object") {
      return { state: "failed", reason: `Embedder run ${run.id} returned a malformed job entry.` };
    }
    if (!Number.isInteger(job.run_attempt) || job.run_attempt < run.run_attempt) {
      return {
        state: "failed",
        reason: `Embedder job '${job.name}' in run ${run.id} has stale or missing run_attempt (${job.run_attempt}, expected ${run.run_attempt}). Complete rerun required.`,
      };
    }
    if (job.run_attempt > run.run_attempt) {
      return {
        state: "pending",
        reason: `Embedder run ${run.id} advanced to attempt ${job.run_attempt} during verification.`,
      };
    }
    if (job.status !== "completed") {
      return {
        state: "pending",
        reason: `Embedder job '${job.name}' in run ${run.id} (attempt ${job.run_attempt}) is still '${job.status}'.`,
      };
    }
    if (typeof job.head_sha !== "string" || job.head_sha.toLowerCase() !== expectedSha) {
      return {
        state: "failed",
        reason: `Embedder job '${job.name}' ran on SHA '${job.head_sha ?? ""}', expected ${expectedSha}.`,
      };
    }
    if (job.head_branch && job.head_branch !== branch) {
      return {
        state: "failed",
        reason: `Embedder job '${job.name}' ran on branch '${job.head_branch}', expected '${branch}'.`,
      };
    }
    if (FAIL_CONCLUSIONS.has(job.conclusion) || job.conclusion !== "success") {
      return {
        state: "failed",
        reason: `Embedder job '${job.name}' in run ${run.id} (attempt ${run.run_attempt}) concluded '${job.conclusion ?? "unknown"}'.`,
      };
    }
  }

  const jobsByName = new Map();
  for (const job of jobs) {
    const existing = jobsByName.get(job.name) ?? [];
    existing.push(job);
    jobsByName.set(job.name, existing);
  }

  for (const spec of requiredJobs) {
    const matches = jobsByName.get(spec.name) ?? [];
    if (matches.length === 0) {
      return {
        state: "failed",
        reason: `Required Embedder matrix job '${spec.name}' (${spec.arch}) is missing from run ${run.id} (attempt ${run.run_attempt}).`,
      };
    }
    if (matches.length > 1) {
      return {
        state: "failed",
        reason: `Ambiguous Embedder state: found ${matches.length} '${spec.name}' jobs in run ${run.id} (attempt ${run.run_attempt}).`,
      };
    }

    const job = matches[0];
    if (!Array.isArray(job.labels) || job.labels.length === 0) {
      return {
        state: "failed",
        reason: `Embedder job '${spec.name}' in run ${run.id} is missing runner labels.`,
      };
    }
    if (job.labels.some((label) => String(label).toLowerCase() === "self-hosted")) {
      return {
        state: "failed",
        reason: `Embedder job '${spec.name}' in run ${run.id} ran on an untrusted self-hosted runner (${job.labels.join(", ")}).`,
      };
    }
    if (!job.labels.includes(spec.expectedLabel)) {
      return {
        state: "failed",
        reason: `Embedder job '${spec.name}' in run ${run.id} reported runner labels [${job.labels.join(", ")}], expected '${spec.expectedLabel}'.`,
      };
    }
    const conflictingLabels = requiredJobs
      .filter((other) => other.name !== spec.name)
      .map((other) => other.expectedLabel);
    const badCrossLabel = conflictingLabels.find((label) => job.labels.includes(label));
    if (badCrossLabel) {
      return {
        state: "failed",
        reason: `Embedder job '${spec.name}' in run ${run.id} reported conflicting architecture label '${badCrossLabel}'.`,
      };
    }
    if (expectedRunnerGroup && job.runner_group_name !== expectedRunnerGroup) {
      return {
        state: "failed",
        reason: `Embedder job '${spec.name}' in run ${run.id} reported runner_group_name '${job.runner_group_name ?? ""}', expected '${expectedRunnerGroup}'.`,
      };
    }

    if (!Array.isArray(job.steps) || job.steps.length === 0) {
      return {
        state: "failed",
        reason: `Embedder job '${spec.name}' in run ${run.id} (attempt ${run.run_attempt}) has no step details.`,
      };
    }

    const stepsByName = new Map();
    for (const step of job.steps) {
      if (!step || typeof step !== "object") continue;
      const list = stepsByName.get(step.name) ?? [];
      list.push(step);
      stepsByName.set(step.name, list);
    }

    for (const stepName of requiredSteps) {
      const stepMatches = stepsByName.get(stepName) ?? [];
      if (stepMatches.length !== 1) {
        return {
          state: "failed",
          reason: `Mandatory Embedder step '${stepName}' in '${spec.name}' ${stepMatches.length === 0 ? "is missing" : `appeared ${stepMatches.length} times`} in run ${run.id} (attempt ${run.run_attempt}).`,
        };
      }
      const step = stepMatches[0];
      if (step.status !== "completed" || step.conclusion !== "success") {
        return {
          state: "failed",
          reason: `Mandatory Embedder step '${stepName}' in '${spec.name}' did not succeed (status='${step.status}', conclusion='${step.conclusion}').`,
        };
      }
    }
  }

  return {
    state: "passed",
    run,
    reason: `Embedder run ${run.id} (attempt ${run.run_attempt}, event=${run.event}, commit=${run.head_sha}) passed AMD64 and ARM64 real-model tests.`,
  };
}

function toIsoUtcSeconds(epochSec) {
  return new Date(epochSec * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function maxCreatedAtSec(runs) {
  if (!Array.isArray(runs)) return 0;
  let maxSec = 0;
  for (const run of runs) {
    const ms = parseTimestampMs(run?.created_at);
    if (ms > 0) {
      const sec = Math.floor(ms / 1000);
      if (sec > maxSec) maxSec = sec;
    }
  }
  return maxSec;
}

/**
 * Partitions retained workflow runs across exact second-level UTC `created` ranges when the
 * unfiltered `branch=main` query exceeds GitHub's 1,000-result cap.
 * Verifies zero runs exist before the lower horizon (95 days, expanding to 405 days) and
 * adaptively bisects slices exceeding 1,000 runs without dropping historical or recent runs.
 */
async function fetchRunsByCreatedPartitions({
  baseUrl,
  repo,
  workflowId,
  branch,
  token,
  fetchImpl,
  maxPartitionRequests,
  wallClockNowImpl,
  initialSampleRuns,
  log,
}) {
  const runsBaseUrl =
    `${baseUrl}/repos/${repo}/actions/workflows/${workflowId}/runs` +
    `?branch=${encodeURIComponent(branch)}`;
  const anchorSec = Math.max(
    Math.floor(wallClockNowImpl() / 1000),
    maxCreatedAtSec(initialSampleRuns)
  );
  let partitionRequests = 0;

  const consumeBudget = () => {
    partitionRequests += 1;
    if (partitionRequests > maxPartitionRequests) {
      throw new ApiRequestError(
        `Workflow run date-range partitioning exceeded safety budget (${maxPartitionRequests} slice queries).`,
        { status: 0, retryable: false, code: "API_PAGINATION_TRUNCATED" }
      );
    }
  };

  // Prove zero retained runs predate our lower horizon before partitioning [loSec, +inf).
  let loSec = null;
  let lastEarlierCount = 0;
  for (const horizonDays of PARTITION_HORIZON_DAYS) {
    consumeBudget();
    const candidateLo = Math.max(0, anchorSec - horizonDays * 86400);
    const probeUrl = `${runsBaseUrl}&created=${encodeURIComponent(`<${toIsoUtcSeconds(candidateLo)}`)}&per_page=1`;
    const { data: probeData } = await githubGetJson(probeUrl, token, fetchImpl);
    if (!Number.isInteger(probeData?.total_count)) {
      throw new ApiRequestError(
        `GitHub API omitted integer total_count for boundary probe ${probeUrl}.`,
        { status: 0, retryable: false, code: "API_PAGINATION_TRUNCATED" }
      );
    }
    if (probeData.total_count === 0) {
      loSec = candidateLo;
      break;
    }
    lastEarlierCount = probeData.total_count;
  }

  if (loSec === null) {
    throw new ApiRequestError(
      `Cannot establish complete workflow run history: ${lastEarlierCount} run(s) predate the ${PARTITION_HORIZON_DAYS[PARTITION_HORIZON_DAYS.length - 1]}-day partition horizon.`,
      { status: 0, retryable: false, code: "API_PAGINATION_TRUNCATED" }
    );
  }

  log(
    `Workflow run history exceeded GitHub's 1,000-result cap; partitioning retained runs by created timestamp from ${toIsoUtcSeconds(loSec)}.`
  );

  // Since total_count(all) > 1000 and total_count(< loSec) === 0, immediately split [loSec, +inf).
  const initialEnd = Math.max(loSec + 1, anchorSec);
  const initialMid = Math.floor((loSec + initialEnd) / 2);
  const stack = [
    { startSec: initialMid + 1, endSec: null },
    { startSec: loSec, endSec: initialMid },
  ];
  const byId = new Map();

  while (stack.length > 0) {
    const { startSec, endSec } = stack.pop();
    consumeBudget();
    const createdExpr =
      endSec === null
        ? `>=${toIsoUtcSeconds(startSec)}`
        : `${toIsoUtcSeconds(startSec)}..${toIsoUtcSeconds(endSec)}`;
    const sliceUrl = `${runsBaseUrl}&created=${encodeURIComponent(createdExpr)}&per_page=100`;

    try {
      const sliceRuns = await fetchAllPages(
        sliceUrl,
        "workflow_runs",
        token,
        fetchImpl,
        MAX_EMBEDDER_RUN_PAGES,
        { totalCountKey: "total_count", dedupeKey: "id" }
      );
      for (const run of sliceRuns) {
        if (run && Number.isInteger(run.id)) {
          byId.set(run.id, run);
        }
      }
    } catch (sliceErr) {
      if (!(sliceErr instanceof ApiRequestError) || sliceErr.code !== "API_PAGINATION_TRUNCATED") {
        throw sliceErr;
      }
      if (endSec !== null && startSec >= endSec) {
        throw new ApiRequestError(
          `Cannot partition workflow runs further: >1,000 runs share second ${toIsoUtcSeconds(startSec)}.`,
          { status: 0, retryable: false, code: "API_PAGINATION_TRUNCATED" }
        );
      }
      const effectiveEnd =
        endSec === null
          ? Math.max(startSec + 1, anchorSec, maxCreatedAtSec(sliceErr.firstPageItems))
          : endSec;
      const midSec = Math.floor((startSec + effectiveEnd) / 2);
      stack.push({ startSec: midSec + 1, endSec });
      stack.push({ startSec, endSec: midSec });
    }
  }

  return [...byId.values()];
}

/**
 * Fetches all retained embedder workflow runs on `branch`.
 * Uses the unfiltered `branch=main` query first; if GitHub's 1,000-result cap truncates that
 * response, partitions by exact `created` UTC timestamps to guarantee completeness regardless
 * of unchanged commit window size.
 */
async function fetchRunsForWindow({
  baseUrl,
  repo,
  workflowId,
  branch,
  token,
  fetchImpl,
  maxPartitionRequests,
  wallClockNowImpl,
  log,
}) {
  const runsUrl =
    `${baseUrl}/repos/${repo}/actions/workflows/${workflowId}/runs` +
    `?branch=${encodeURIComponent(branch)}` +
    `&per_page=100`;

  try {
    return await fetchAllPages(
      runsUrl,
      "workflow_runs",
      token,
      fetchImpl,
      MAX_EMBEDDER_RUN_PAGES,
      { totalCountKey: "total_count", dedupeKey: "id" }
    );
  } catch (err) {
    if (!(err instanceof ApiRequestError) || err.code !== "API_PAGINATION_TRUNCATED") {
      throw err;
    }

    return await fetchRunsByCreatedPartitions({
      baseUrl,
      repo,
      workflowId,
      branch,
      token,
      fetchImpl,
      maxPartitionRequests,
      wallClockNowImpl,
      initialSampleRuns: err.firstPageItems,
      log,
    });
  }
}

/**
 * Verifies trustworthy AMD64 and ARM64 real-model embedder test evidence matching the candidate's
 * embedder build inputs on main, reusing valid evidence within the contiguous unchanged-input window.
 */
export async function verifyEmbedderEvidence({
  repo,
  token,
  sha,
  workflowFile = EMBEDDER_WORKFLOW_FILE,
  branch = "main",
  branchRef = `refs/remotes/origin/${branch}`,
  apiUrl = "https://api.github.com",
  serverUrl = "https://github.com",
  cwd = process.cwd(),
  noWait = false,
  pollIntervalMs = 15_000,
  timeoutMs = 20 * 60 * 1000,
  missingRunGraceMs = 2 * 60 * 1000,
  maxConsecutiveApiErrors = 5,
  maxWindowCommits = DEFAULT_MAX_WINDOW_COMMITS,
  maxForwardCommits = DEFAULT_MAX_FORWARD_COMMITS,
  maxPartitionRequests = DEFAULT_MAX_PARTITION_REQUESTS,
  fetchImpl = fetch,
  gitExec = defaultGitExec,
  refreshMainRefImpl = defaultRefreshMainRef,
  sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  nowImpl = () => Date.now(),
  wallClockNowImpl = () => Date.now(),
  log = (msg) => console.log(msg),
}) {
  if (!REPO_RE.test(repo ?? "")) {
    throw new Error(`Invalid GH_REPO '${repo ?? ""}'.`);
  }
  if (!token) {
    throw new Error("Missing GH_TOKEN for embedder evidence verification.");
  }
  if (!SHA_RE.test(sha ?? "")) {
    throw new Error(`Invalid release commit SHA '${sha ?? ""}'.`);
  }
  assertValidNumber(pollIntervalMs, "pollIntervalMs", { min: 0 });
  assertValidNumber(timeoutMs, "timeoutMs", { min: 0 });
  assertValidNumber(missingRunGraceMs, "missingRunGraceMs", { min: 0, allowZero: true });
  assertValidNumber(maxConsecutiveApiErrors, "maxConsecutiveApiErrors", { min: 1, allowZero: true, integer: true });
  assertValidNumber(maxWindowCommits, "maxWindowCommits", { min: 1, allowZero: true, integer: true });
  assertValidNumber(maxForwardCommits, "maxForwardCommits", { min: 0, allowZero: true, integer: true });
  assertValidNumber(maxPartitionRequests, "maxPartitionRequests", { min: 1, allowZero: true, integer: true });

  const baseUrl = apiUrl.replace(/\/+$/, "");
  const expectedWorkflowPath = `.github/workflows/${workflowFile}`;
  const startTime = nowImpl();
  let consecutiveApiErrors = 0;

  async function runWithTransientRetry(label, fn) {
    while (true) {
      try {
        const result = await fn();
        consecutiveApiErrors = 0;
        return result;
      } catch (err) {
        if (!(err instanceof ApiRequestError) || !err.retryable || noWait) {
          throw err;
        }
        consecutiveApiErrors += 1;
        if (consecutiveApiErrors >= maxConsecutiveApiErrors || nowImpl() - startTime >= timeoutMs) {
          throw new Error(`Failed to ${label} after ${consecutiveApiErrors} API error(s): ${err.message}`);
        }
        log(`Transient API error while attempting to ${label} (${consecutiveApiErrors}/${maxConsecutiveApiErrors}): ${err.message}`);
        await sleepImpl(pollIntervalMs);
      }
    }
  }

  async function syncMainWindow() {
    const mainRefCheck = await verifyMainBranchRef({
      repo,
      token,
      branch,
      branchRef,
      apiUrl: baseUrl,
      serverUrl,
      cwd,
      gitExec,
      fetchImpl,
      refreshMainRefImpl,
    });
    return resolveUnchangedEmbedderWindow({
      sha,
      branchRef: mainRefCheck.localMainSha,
      cwd,
      gitExec,
      maxWindowCommits,
      maxForwardCommits,
    });
  }

  // 1. Resolve exact workflow identity.
  const workflow = await runWithTransientRetry(`resolve workflow '${workflowFile}'`, async () => {
    const { data } = await githubGetJson(
      `${baseUrl}/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}`,
      token,
      fetchImpl
    );
    return data;
  });

  if (
    !workflow ||
    !Number.isInteger(workflow.id) ||
    workflow.id <= 0 ||
    workflow.path !== expectedWorkflowPath ||
    workflow.state !== "active"
  ) {
    throw new Error(
      `Workflow identity mismatch for '${workflowFile}': id=${workflow?.id}, path=${workflow?.path}, state=${workflow?.state}.`
    );
  }

  let loggedWindowSignature = "";

  while (true) {
    try {
      // 2. Always evaluate against the current authoritative main ref (refreshing if main advanced).
      const windowInfo = await syncMainWindow();
      const windowSignature = `${windowInfo.branchTipSha}:${windowInfo.fingerprint}:${windowInfo.windowCommits.size}`;
      if (windowSignature !== loggedWindowSignature) {
        loggedWindowSignature = windowSignature;
        const boundNote = windowInfo.backwardBounded ? `; backward walk capped at ${maxWindowCommits}` : "";
        log(
          `Embedder input fingerprint ${windowInfo.fingerprint} (${windowInfo.fileCount} files; unchanged window ${windowInfo.introducingCommit.slice(0, 8)}..${windowInfo.forwardEndCommit.slice(0, 8)}, ${windowInfo.windowCommits.size} commit(s)${boundNote}).`
        );
      }

      const allRuns = await fetchRunsForWindow({
        baseUrl,
        repo,
        workflowId: workflow.id,
        branch,
        token,
        fetchImpl,
        maxPartitionRequests,
        wallClockNowImpl,
        log,
      });
      const matchingRuns = filterMatchingEmbedderRuns(allRuns, {
        repo,
        workflowId: workflow.id,
        workflowPath: expectedWorkflowPath,
        branch,
        windowCommits: windowInfo.windowCommits,
      });
      const evaluatedMatchingById = new Map(
        matchingRuns.map((r) => [
          r.id,
          {
            run_attempt: r.run_attempt,
            status: r.status,
            conclusion: r.conclusion,
            updated_at: r.updated_at,
          },
        ])
      );
      const topSeenRunIds = new Set(
        [...allRuns]
          .filter((r) => r && Number.isInteger(r.id))
          .sort((a, b) => {
            const cDiff = parseTimestampMs(b.created_at) - parseTimestampMs(a.created_at);
            return cDiff !== 0 ? cDiff : (b.id ?? 0) - (a.id ?? 0);
          })
          .slice(0, 10)
          .map((r) => r.id)
      );

      const runEval = evaluateEmbedderRuns(matchingRuns, {
        workflowPath: expectedWorkflowPath,
        branch,
      });
      consecutiveApiErrors = 0;

      if (runEval.state === "failed") {
        throw new Error(runEval.reason);
      }

      if (runEval.state === "missing") {
        const elapsed = nowImpl() - startTime;
        if (noWait || elapsed >= missingRunGraceMs) {
          throw new Error(
            `${runEval.reason} (fingerprint=${windowInfo.fingerprint}, introduced=${windowInfo.introducingCommit}, release=${windowInfo.releaseSha}). ` +
              `Historical workflow runs expire after 90 days on public repositories; trigger '${expectedWorkflowPath}' via workflow_dispatch on '${branch}' before merging new embedder changes, then rerun failed jobs on Release.`
          );
        }
        log(`Waiting for Embedder run covering ${windowInfo.fingerprint} (${Math.round(elapsed / 1000)}s elapsed)...`);
      } else if (runEval.state === "pending") {
        if (noWait) {
          throw new Error(`${runEval.reason} Promotion requires completed successful AMD64 and ARM64 Embedder tests.`);
        }
        log(runEval.reason);
      } else if (runEval.state === "inspect_jobs") {
        const { run } = runEval;
        // Defense-in-depth: re-verify the run's commit has the exact same embedder input fingerprint.
        const runInputs = computeEmbedderInputFingerprint(run.head_sha, { cwd, gitExec });
        if (runInputs.fingerprint !== windowInfo.fingerprint) {
          throw new Error(
            `Embedder run ${run.id} commit ${run.head_sha} fingerprint (${runInputs.fingerprint}) does not match release commit ${windowInfo.releaseSha} (${windowInfo.fingerprint}).`
          );
        }

        const jobsUrl =
          `${baseUrl}/repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`;
        const jobs = await fetchAllPages(
          jobsUrl,
          "jobs",
          token,
          fetchImpl,
          MAX_EMBEDDER_JOB_PAGES,
          { totalCountKey: "total_count", dedupeKey: "id" }
        );

        // Re-confirm the selected run, authoritative main ref, and newest main runs did not change
        // mid-verification (catches newly started runs on the same SHA or unchanged window).
        // Unavoidable race boundaries remain for reruns of older historical runs beyond page 1
        // (>100 newer runs) and for runs started strictly after verification returns.
        const latestRunsPageUrl =
          `${baseUrl}/repos/${repo}/actions/workflows/${workflow.id}/runs` +
          `?branch=${encodeURIComponent(branch)}` +
          `&per_page=100`;
        const [{ data: refreshedRun }, { data: refreshedRef }, { data: latestRunsPage }] = await Promise.all([
          githubGetJson(`${baseUrl}/repos/${repo}/actions/runs/${run.id}`, token, fetchImpl),
          githubGetJson(`${baseUrl}/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, token, fetchImpl),
          githubGetJson(latestRunsPageUrl, token, fetchImpl),
        ]);
        const currentRemoteMainSha = String(refreshedRef?.object?.sha ?? "").trim().toLowerCase();
        const mainAdvanced =
          refreshedRef?.object?.type !== "commit" ||
          !SHA_RE.test(currentRemoteMainSha) ||
          currentRemoteMainSha !== windowInfo.branchTipSha;

        const latestPageRuns = latestRunsPage?.workflow_runs;
        let runSelectionInvalidated = null;
        if (!Array.isArray(latestPageRuns)) {
          runSelectionInvalidated = "GitHub API returned invalid workflow_runs payload during final re-check.";
        } else {
          const latestMatching = filterMatchingEmbedderRuns(latestPageRuns, {
            repo,
            workflowId: workflow.id,
            workflowPath: expectedWorkflowPath,
            branch,
            windowCommits: windowInfo.windowCommits,
          });
          for (const latestRun of latestMatching) {
            const prev = evaluatedMatchingById.get(latestRun.id);
            if (!prev) {
              runSelectionInvalidated = `new matching Embedder run ${latestRun.id} (status=${latestRun.status}, commit=${latestRun.head_sha}) started during verification`;
              break;
            }
            if (
              latestRun.run_attempt !== prev.run_attempt ||
              latestRun.status !== prev.status ||
              latestRun.conclusion !== prev.conclusion ||
              latestRun.updated_at !== prev.updated_at
            ) {
              runSelectionInvalidated = `matching Embedder run ${latestRun.id} changed state during verification (attempt=${latestRun.run_attempt}, status=${latestRun.status}, conclusion=${latestRun.conclusion})`;
              break;
            }
          }
          if (
            !runSelectionInvalidated &&
            latestPageRuns.length >= 100 &&
            topSeenRunIds.size > 0 &&
            !latestPageRuns.some((r) => topSeenRunIds.has(r?.id))
          ) {
            runSelectionInvalidated = "more than 100 new workflow runs arrived on main during verification";
          }
        }

        if (mainAdvanced) {
          if (noWait) {
            throw new Error(
              `Authoritative '${branch}' advanced during Embedder verification (${windowInfo.branchTipSha} -> ${currentRemoteMainSha || "invalid"}). Refusing to authorize using an outdated evidence window.`
            );
          }
          log(`Authoritative '${branch}' advanced during verification; refreshing and re-evaluating...`);
        } else if (
          !refreshedRun ||
          refreshedRun.run_attempt !== run.run_attempt ||
          refreshedRun.status !== "completed" ||
          refreshedRun.conclusion !== "success" ||
          String(refreshedRun.head_sha ?? "").toLowerCase() !== String(run.head_sha).toLowerCase()
        ) {
          if (noWait) {
            throw new Error(
              `Embedder run ${run.id} changed state during verification (attempt=${refreshedRun?.run_attempt}, status=${refreshedRun?.status}, conclusion=${refreshedRun?.conclusion}).`
            );
          }
          log(`Embedder run ${run.id} changed state during verification; re-checking...`);
        } else if (runSelectionInvalidated) {
          if (noWait) {
            throw new Error(
              `Embedder workflow runs on '${branch}' changed during verification (${runSelectionInvalidated}). Refusing to authorize stale selection.`
            );
          }
          log(`Embedder workflow runs on '${branch}' changed during verification (${runSelectionInvalidated}); re-evaluating...`);
        } else {
          const jobEval = evaluateEmbedderAttemptJobs(jobs, { run, branch });
          if (jobEval.state === "passed") {
            const reused = run.head_sha.toLowerCase() !== windowInfo.releaseSha;
            const detail = `${jobEval.reason} Input-equivalent evidence ${reused ? "reused" : "matched"} for ${windowInfo.fingerprint}.`;
            log(detail);
            return {
              ...jobEval,
              fingerprint: windowInfo.fingerprint,
              introducingCommit: windowInfo.introducingCommit,
              backwardBounded: windowInfo.backwardBounded,
              reused,
              reason: detail,
            };
          }
          if (jobEval.state === "failed") {
            throw new Error(jobEval.reason);
          }
          if (noWait) {
            throw new Error(jobEval.reason);
          }
          log(jobEval.reason);
        }
      }
    } catch (err) {
      if (err instanceof ApiRequestError && err.retryable && !noWait) {
        consecutiveApiErrors += 1;
        if (consecutiveApiErrors >= maxConsecutiveApiErrors) {
          throw new Error(
            `Aborting Embedder verification after ${consecutiveApiErrors} consecutive GitHub API errors: ${err.message}`
          );
        }
        log(`Transient GitHub API error during Embedder verification (${consecutiveApiErrors}/${maxConsecutiveApiErrors}): ${err.message}`);
      } else {
        throw err;
      }
    }

    if (noWait || nowImpl() - startTime >= timeoutMs) {
      throw new Error(
        `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for Embedder evidence on ${sha}.`
      );
    }

    await sleepImpl(pollIntervalMs);
  }
}

async function main() {
  const noWait = process.argv.includes("--no-wait");

  try {
    const pollIntervalSeconds = parseNumericEnv(process.env.POLL_INTERVAL_SECONDS, 15, "POLL_INTERVAL_SECONDS", {
      min: 0,
    });
    const timeoutSeconds = parseNumericEnv(process.env.TIMEOUT_SECONDS, 1200, "TIMEOUT_SECONDS", { min: 0 });
    const missingRunGraceSeconds = parseNumericEnv(
      process.env.MISSING_RUN_GRACE_SECONDS,
      120,
      "MISSING_RUN_GRACE_SECONDS",
      { min: 0, allowZero: true }
    );
    const maxConsecutiveApiErrors = parseNumericEnv(
      process.env.MAX_CONSECUTIVE_API_ERRORS,
      5,
      "MAX_CONSECUTIVE_API_ERRORS",
      { min: 1, allowZero: true, integer: true }
    );
    const branch = process.env.BRANCH ?? "main";

    await verifyEmbedderEvidence({
      repo: process.env.GH_REPO ?? "",
      token: process.env.GH_TOKEN ?? "",
      sha: process.env.SHA ?? "",
      workflowFile: process.env.EMBEDDER_WORKFLOW_FILE ?? EMBEDDER_WORKFLOW_FILE,
      branch,
      branchRef: process.env.MAIN_BRANCH_REF ?? `refs/remotes/origin/${branch}`,
      apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com",
      serverUrl: process.env.GITHUB_SERVER_URL ?? "https://github.com",
      noWait,
      pollIntervalMs: pollIntervalSeconds * 1000,
      timeoutMs: timeoutSeconds * 1000,
      missingRunGraceMs: missingRunGraceSeconds * 1000,
      maxConsecutiveApiErrors,
    });
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
