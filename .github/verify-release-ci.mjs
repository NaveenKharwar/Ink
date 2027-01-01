import { pathToFileURL } from "node:url";
import {
  ApiRequestError,
  assertValidNumber,
  fetchAllPages,
  githubGetJson,
  parseNextLink,
  parseNumericEnv,
} from "./release-github-utils.mjs";

export {
  ApiRequestError,
  assertValidNumber,
  fetchAllPages,
  githubGetJson,
  parseNextLink,
  parseNumericEnv,
};

const SHA_RE = /^[0-9a-f]{40}$/i;
const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const MAX_PAGES = 20;

export const REQUIRED_JOBS = ["preflight", "build", "api-checks", "browser-checks"];

export const REQUIRED_API_CHECKS_STEPS = [
  "Check preflight gate",
  "Start a local Supabase",
  "Apply the migrations and create two writers",
  "Database tests",
  "Build the API image",
  "Start the stand-in embedder and the API",
  "Run the Bruno collection",
  "The embeddings were really made",
  "Check the API contract",
  "Check trusted tunnel ingress against the real API",
];

export const REQUIRED_BROWSER_CHECKS_STEPS = [
  "Check preflight gate",
  "Start a local Supabase",
  "Apply the migrations and create two writers",
  "Build the API image",
  "Build the web image",
  "Start the stand-in embedder and the API",
  "Serve the web app",
  "Browser tests",
  "Targeted WebKit block-control regression tests",
  "Generate accessibility evaluation evidence",
  "Lighthouse accessibility and performance",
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

/** Filters workflow runs to exact repository, workflow, branch, event, and commit SHA. */
export function filterMatchingRuns(runs, { repo, workflowId, workflowPath, branch, event, sha }) {
  const targetRepo = repo.toLowerCase();
  const targetSha = sha.toLowerCase();

  return runs.filter((run) => {
    if (!run || typeof run !== "object") return false;
    if (!Number.isInteger(run.id) || run.id <= 0) return false;
    if (!Number.isInteger(run.run_attempt) || run.run_attempt < 1) return false;
    if (run.workflow_id !== workflowId) return false;
    if (run.path !== workflowPath) return false;
    if (typeof run.repository?.full_name !== "string" || run.repository.full_name.toLowerCase() !== targetRepo) {
      return false;
    }
    if (run.head_branch !== branch) return false;
    if (run.event !== event) return false;
    if (typeof run.head_sha !== "string" || run.head_sha.toLowerCase() !== targetSha) {
      return false;
    }
    return true;
  });
}

/** Sorts matching runs newest-first by run_number, created_at, then id. */
export function sortRunsNewestFirst(runs) {
  return [...runs].sort((a, b) => {
    const numDiff = (b.run_number ?? 0) - (a.run_number ?? 0);
    if (numDiff !== 0) return numDiff;
    const timeA = Date.parse(a.created_at ?? "") || 0;
    const timeB = Date.parse(b.created_at ?? "") || 0;
    if (timeB !== timeA) return timeB - timeA;
    return (b.id ?? 0) - (a.id ?? 0);
  });
}

/** Evaluates matching workflow runs for the target commit SHA. */
export function evaluateWorkflowRuns(matchingRuns) {
  if (matchingRuns.length === 0) {
    return { state: "missing", reason: "No matching CI push workflow run found for commit." };
  }

  const sorted = sortRunsNewestFirst(matchingRuns);
  const latest = sorted[0];

  // If any matching run for this SHA is still in flight, never authorize early.
  const activeRun = sorted.find((run) => run.status !== "completed");
  if (activeRun) {
    return {
      state: "pending",
      run: activeRun,
      reason: `CI run ${activeRun.id} (attempt ${activeRun.run_attempt}) is ${activeRun.status}.`,
    };
  }

  if (latest.conclusion !== "success") {
    return {
      state: "failed",
      run: latest,
      reason: `Latest CI run ${latest.id} (attempt ${latest.run_attempt}) concluded '${latest.conclusion ?? "unknown"}'.`,
    };
  }

  return { state: "inspect_jobs", run: latest };
}

/** Validates all jobs and mandatory integration steps for a specific completed workflow run attempt. */
export function evaluateAttemptJobs(
  jobs,
  {
    run,
    sha,
    requiredJobs = REQUIRED_JOBS,
    requiredApiSteps = REQUIRED_API_CHECKS_STEPS,
    requiredBrowserSteps = REQUIRED_BROWSER_CHECKS_STEPS,
  }
) {
  const targetSha = sha.toLowerCase();

  if (!Array.isArray(jobs) || jobs.length === 0) {
    return {
      state: "failed",
      reason: `CI run ${run.id} (attempt ${run.run_attempt}) returned no jobs.`,
    };
  }

  // Detect if a newer attempt started while we were querying, or if any job is still running.
  for (const job of jobs) {
    if (!job || typeof job !== "object") {
      return { state: "failed", reason: `CI run ${run.id} returned a malformed job entry.` };
    }
    if (!Number.isInteger(job.run_attempt) || job.run_attempt < run.run_attempt) {
      return {
        state: "failed",
        reason: `CI job '${job.name}' in run ${run.id} has stale or missing run_attempt (${job.run_attempt}, expected ${run.run_attempt}).`,
      };
    }
    if (job.run_attempt > run.run_attempt) {
      return {
        state: "pending",
        reason: `CI run ${run.id} advanced to attempt ${job.run_attempt} during verification.`,
      };
    }
    if (job.status !== "completed") {
      return {
        state: "pending",
        reason: `CI job '${job.name}' in run ${run.id} (attempt ${run.run_attempt}) is still '${job.status}'.`,
      };
    }
    if (job.head_sha && job.head_sha.toLowerCase() !== targetSha) {
      return {
        state: "failed",
        reason: `CI job '${job.name}' ran on SHA ${job.head_sha}, expected ${sha}.`,
      };
    }
    if (FAIL_CONCLUSIONS.has(job.conclusion)) {
      return {
        state: "failed",
        reason: `CI job '${job.name}' in run ${run.id} (attempt ${run.run_attempt}) concluded '${job.conclusion}'.`,
      };
    }
  }

  const jobsByName = new Map();
  for (const job of jobs) {
    const existing = jobsByName.get(job.name) ?? [];
    existing.push(job);
    jobsByName.set(job.name, existing);
  }

  for (const requiredName of requiredJobs) {
    const matches = jobsByName.get(requiredName) ?? [];
    if (matches.length === 0) {
      return {
        state: "failed",
        reason: `Required CI job '${requiredName}' is missing from run ${run.id} (attempt ${run.run_attempt}).`,
      };
    }
    if (matches.length > 1) {
      return {
        state: "failed",
        reason: `Ambiguous CI state: found ${matches.length} '${requiredName}' jobs in run ${run.id} (attempt ${run.run_attempt}).`,
      };
    }
    const job = matches[0];
    if (job.conclusion !== "success") {
      return {
        state: "failed",
        reason: `Required CI job '${requiredName}' concluded '${job.conclusion ?? "unknown"}'.`,
      };
    }
  }

  // Verify every mandatory integration phase executed and succeeded in both api-checks and browser-checks.
  const verifyJobSteps = (jobName, requiredSteps) => {
    const job = jobsByName.get(jobName)?.[0];
    if (!job || !Array.isArray(job.steps) || job.steps.length === 0) {
      return {
        state: "failed",
        reason: `CI job '${jobName}' in run ${run.id} (attempt ${run.run_attempt}) has no step details.`,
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
      const matches = stepsByName.get(stepName) ?? [];
      if (matches.length !== 1) {
        return {
          state: "failed",
          reason: `Mandatory ${jobName} step '${stepName}' ${matches.length === 0 ? "is missing" : `appeared ${matches.length} times`} in run ${run.id} (attempt ${run.run_attempt}).`,
        };
      }
      const step = matches[0];
      if (step.status !== "completed" || step.conclusion !== "success") {
        return {
          state: "failed",
          reason: `Mandatory ${jobName} step '${stepName}' did not succeed (status='${step.status}', conclusion='${step.conclusion}'). Fast-path or partial validation cannot authorize release publication.`,
        };
      }
    }
    return null;
  };

  const apiStepError = verifyJobSteps("api-checks", requiredApiSteps);
  if (apiStepError) return apiStepError;
  const browserStepError = verifyJobSteps("browser-checks", requiredBrowserSteps);
  if (browserStepError) return browserStepError;

  return {
    state: "passed",
    run,
    reason: `CI run ${run.id} (attempt ${run.run_attempt}) passed all required jobs and full api-checks and browser-checks integration phases for ${sha}.`,
  };
}

/** Polls (or checks once with noWait=true) until CI validates the exact release commit or fails closed. */
export async function verifyReleaseCi({
  repo,
  token,
  sha,
  workflowFile = "ci.yml",
  branch = "main",
  event = "push",
  apiUrl = "https://api.github.com",
  noWait = false,
  pollIntervalMs = 15_000,
  timeoutMs = 20 * 60 * 1000,
  missingRunGraceMs = 2 * 60 * 1000,
  maxConsecutiveApiErrors = 5,
  fetchImpl = fetch,
  sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  nowImpl = () => Date.now(),
  log = (msg) => console.log(msg),
}) {
  if (!REPO_RE.test(repo ?? "")) {
    throw new Error(`Invalid GH_REPO '${repo ?? ""}'.`);
  }
  if (!token) {
    throw new Error("Missing GH_TOKEN for CI verification.");
  }
  if (!SHA_RE.test(sha ?? "")) {
    throw new Error(`Invalid release commit SHA '${sha ?? ""}'.`);
  }
  assertValidNumber(pollIntervalMs, "pollIntervalMs", { min: 0 });
  assertValidNumber(timeoutMs, "timeoutMs", { min: 0 });
  assertValidNumber(missingRunGraceMs, "missingRunGraceMs", { min: 0, allowZero: true });
  assertValidNumber(maxConsecutiveApiErrors, "maxConsecutiveApiErrors", { min: 1, allowZero: true, integer: true });

  const baseUrl = apiUrl.replace(/\/+$/, "");
  const expectedWorkflowPath = `.github/workflows/${workflowFile}`;
  const startTime = nowImpl();
  let consecutiveApiErrors = 0;

  // Resolve exact workflow identity first.
  let workflow;
  while (true) {
    try {
      const { data } = await githubGetJson(
        `${baseUrl}/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}`,
        token,
        fetchImpl
      );
      workflow = data;
      consecutiveApiErrors = 0;
      break;
    } catch (err) {
      if (!(err instanceof ApiRequestError) || !err.retryable || noWait) {
        throw err;
      }
      consecutiveApiErrors += 1;
      if (consecutiveApiErrors >= maxConsecutiveApiErrors || nowImpl() - startTime >= timeoutMs) {
        throw new Error(`Failed to resolve workflow '${workflowFile}' after ${consecutiveApiErrors} API error(s): ${err.message}`);
      }
      log(`Transient API error resolving workflow (${consecutiveApiErrors}/${maxConsecutiveApiErrors}): ${err.message}`);
      await sleepImpl(pollIntervalMs);
    }
  }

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

  const runsUrl =
    `${baseUrl}/repos/${repo}/actions/workflows/${workflow.id}/runs` +
    `?head_sha=${encodeURIComponent(sha)}` +
    `&event=${encodeURIComponent(event)}` +
    `&branch=${encodeURIComponent(branch)}` +
    `&per_page=100`;

  while (true) {
    try {
      const allRuns = await fetchAllPages(runsUrl, "workflow_runs", token, fetchImpl, MAX_PAGES, {
        totalCountKey: "total_count",
        dedupeKey: "id",
      });
      const matchingRuns = filterMatchingRuns(allRuns, {
        repo,
        workflowId: workflow.id,
        workflowPath: expectedWorkflowPath,
        branch,
        event,
        sha,
      });

      const runEval = evaluateWorkflowRuns(matchingRuns);
      consecutiveApiErrors = 0;

      if (runEval.state === "failed") {
        throw new Error(runEval.reason);
      }

      if (runEval.state === "missing") {
        const elapsed = nowImpl() - startTime;
        if (noWait || elapsed >= missingRunGraceMs) {
          throw new Error(
            `${runEval.reason} (repo=${repo}, workflow=${expectedWorkflowPath}, branch=${branch}, event=${event}, sha=${sha})`
          );
        }
        log(`Waiting for CI run on ${sha} (${Math.round(elapsed / 1000)}s elapsed)...`);
      } else if (runEval.state === "pending") {
        if (noWait) {
          throw new Error(`${runEval.reason} Promotion requires completed successful CI.`);
        }
        log(runEval.reason);
      } else if (runEval.state === "inspect_jobs") {
        const { run } = runEval;
        const jobsUrl =
          `${baseUrl}/repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`;
        const jobs = await fetchAllPages(jobsUrl, "jobs", token, fetchImpl, MAX_PAGES, {
          totalCountKey: "total_count",
          dedupeKey: "id",
        });

        // Re-confirm the run itself has not advanced to a newer attempt while fetching jobs.
        const { data: refreshedRun } = await githubGetJson(
          `${baseUrl}/repos/${repo}/actions/runs/${run.id}`,
          token,
          fetchImpl
        );
        if (
          !refreshedRun ||
          refreshedRun.run_attempt !== run.run_attempt ||
          refreshedRun.status !== "completed" ||
          refreshedRun.conclusion !== "success"
        ) {
          if (noWait) {
            throw new Error(
              `CI run ${run.id} changed state during verification (attempt=${refreshedRun?.run_attempt}, status=${refreshedRun?.status}, conclusion=${refreshedRun?.conclusion}).`
            );
          }
          log(`CI run ${run.id} changed state during verification; re-checking...`);
        } else {
          const jobEval = evaluateAttemptJobs(jobs, { run, sha });
          if (jobEval.state === "passed") {
            log(jobEval.reason);
            return jobEval;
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
            `Aborting CI verification after ${consecutiveApiErrors} consecutive GitHub API errors: ${err.message}`
          );
        }
        log(`Transient GitHub API error (${consecutiveApiErrors}/${maxConsecutiveApiErrors}): ${err.message}`);
      } else {
        throw err;
      }
    }

    if (noWait || nowImpl() - startTime >= timeoutMs) {
      throw new Error(
        `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for CI validation on ${sha}.`
      );
    }

    await sleepImpl(pollIntervalMs);
  }
}

/** Runs both full CI verification and AMD64/ARM64 embedder evidence verification as one fail-closed gate. */
export async function verifyReleaseGate({
  repo,
  token,
  sha,
  branch = "main",
  branchRef = `refs/remotes/origin/${branch}`,
  ciWorkflowFile = "ci.yml",
  ciEvent = "push",
  embedderWorkflowFile = "embedder.yml",
  apiUrl = "https://api.github.com",
  serverUrl = "https://github.com",
  cwd = process.cwd(),
  noWait = false,
  pollIntervalMs = 15_000,
  timeoutMs = 20 * 60 * 1000,
  missingRunGraceMs = 2 * 60 * 1000,
  maxConsecutiveApiErrors = 5,
  verifyCiImpl = verifyReleaseCi,
  verifyEmbedderImpl = null,
  fetchImpl = fetch,
  sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  nowImpl = () => Date.now(),
  log = (msg) => console.log(msg),
}) {
  assertValidNumber(pollIntervalMs, "pollIntervalMs", { min: 0 });
  assertValidNumber(timeoutMs, "timeoutMs", { min: 0 });
  assertValidNumber(missingRunGraceMs, "missingRunGraceMs", { min: 0, allowZero: true });
  assertValidNumber(maxConsecutiveApiErrors, "maxConsecutiveApiErrors", { min: 1, allowZero: true, integer: true });

  const embedderVerifier =
    verifyEmbedderImpl ?? (await import("./verify-embedder-evidence.mjs")).verifyEmbedderEvidence;

  const shared = {
    repo,
    token,
    sha,
    branch,
    apiUrl,
    noWait,
    pollIntervalMs,
    timeoutMs,
    missingRunGraceMs,
    maxConsecutiveApiErrors,
    fetchImpl,
    sleepImpl,
    nowImpl,
    log,
  };

  const [ciResult, embedderResult] = await Promise.all([
    verifyCiImpl({
      ...shared,
      workflowFile: ciWorkflowFile,
      event: ciEvent,
    }),
    embedderVerifier({
      ...shared,
      workflowFile: embedderWorkflowFile,
      branchRef,
      serverUrl,
      cwd,
    }),
  ]);

  return { ciResult, embedderResult };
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

    await verifyReleaseGate({
      repo: process.env.GH_REPO ?? "",
      token: process.env.GH_TOKEN ?? "",
      sha: process.env.SHA ?? "",
      branch,
      branchRef: process.env.MAIN_BRANCH_REF ?? `refs/remotes/origin/${branch}`,
      ciWorkflowFile: process.env.WORKFLOW_FILE ?? "ci.yml",
      ciEvent: process.env.EVENT ?? "push",
      embedderWorkflowFile: process.env.EMBEDDER_WORKFLOW_FILE ?? "embedder.yml",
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
