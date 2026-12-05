import { pathToFileURL } from "node:url";

const SHA_RE = /^[0-9a-f]{40}$/i;
const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const MAX_PAGES = 20;

export const REQUIRED_JOBS = ["hygiene", "preflight", "build", "api-checks"];

export const REQUIRED_API_CHECKS_STEPS = [
  "Check preflight gate",
  "Start a local Supabase",
  "Apply the migrations and create two writers",
  "Database tests",
  "Build the API image",
  "Build the web image",
  "Start the stand-in embedder and the API",
  "Run the Bruno collection",
  "Serve the web app",
  "Browser tests",
  "The embeddings were really made",
  "Check the API contract",
  "Check trusted tunnel ingress against the real API",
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

export class ApiRequestError extends Error {
  constructor(message, { status = 0, retryable = false } = {}) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.retryable = retryable;
  }
}

/** Parses RFC 5988 Link header and returns the `rel="next"` URL if present. */
export function parseNextLink(linkHeader) {
  if (typeof linkHeader !== "string" || linkHeader.trim() === "") return null;
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/i);
    if (match) return match[1];
  }
  return null;
}

/** Performs a GitHub REST API JSON request and classifies transient vs fatal errors. */
export async function githubGetJson(url, token, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ink-release-ci-gate",
      },
    });
  } catch (err) {
    throw new ApiRequestError(`GitHub API network error for ${url}: ${err.message}`, {
      status: 0,
      retryable: true,
    });
  }

  const status = response.status;
  if (!response.ok) {
    const retryable = status === 429 || status >= 500;
    let bodySnippet = "";
    try {
      bodySnippet = (await response.text()).slice(0, 200);
    } catch {
      bodySnippet = "";
    }
    throw new ApiRequestError(
      `GitHub API returned HTTP ${status} for ${url}${bodySnippet ? `: ${bodySnippet}` : ""}`,
      { status, retryable }
    );
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new ApiRequestError(`GitHub API returned invalid JSON for ${url}: ${err.message}`, {
      status,
      retryable: false,
    });
  }

  const nextUrl = parseNextLink(response.headers?.get?.("link") ?? "");
  return { data, nextUrl };
}

/** Fetches all pages of a GitHub REST API collection endpoint. */
export async function fetchAllPages(initialUrl, itemsKey, token, fetchImpl = fetch, maxPages = MAX_PAGES) {
  const items = [];
  let url = initialUrl;
  let pages = 0;

  while (url) {
    if (pages >= maxPages) {
      throw new ApiRequestError(
        `Pagination exceeded safety limit (${maxPages} pages) for ${initialUrl}.`,
        { status: 0, retryable: false }
      );
    }
    const { data, nextUrl } = await githubGetJson(url, token, fetchImpl);
    const pageItems = itemsKey ? data?.[itemsKey] : data;
    if (!Array.isArray(pageItems)) {
      throw new ApiRequestError(
        `Expected array${itemsKey ? ` at '${itemsKey}'` : ""} from ${url}.`,
        { status: 0, retryable: false }
      );
    }
    items.push(...pageItems);
    pages += 1;
    url = nextUrl;
  }

  return items;
}

/** Filters workflow runs to exact repository, workflow, branch, event, and commit SHA. */
export function filterMatchingRuns(runs, { repo, workflowId, workflowPath, branch, event, sha }) {
  const targetRepo = repo.toLowerCase();
  const targetSha = sha.toLowerCase();

  return runs.filter((run) => {
    if (!run || typeof run !== "object") return false;
    if (!Number.isInteger(run.id) || run.id <= 0) return false;
    if (!Number.isInteger(run.run_attempt) || run.run_attempt < 1) return false;
    if (run.workflow_id !== workflowId) return false;
    if (run.path && run.path !== workflowPath) return false;
    if (run.repository?.full_name && run.repository.full_name.toLowerCase() !== targetRepo) {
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
export function evaluateAttemptJobs(jobs, { run, sha, requiredJobs = REQUIRED_JOBS, requiredApiSteps = REQUIRED_API_CHECKS_STEPS }) {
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

  // Verify every mandatory integration phase executed and succeeded in api-checks.
  const apiChecksJob = jobsByName.get("api-checks")[0];
  if (!Array.isArray(apiChecksJob.steps) || apiChecksJob.steps.length === 0) {
    return {
      state: "failed",
      reason: `CI job 'api-checks' in run ${run.id} (attempt ${run.run_attempt}) has no step details.`,
    };
  }

  const stepsByName = new Map();
  for (const step of apiChecksJob.steps) {
    if (!step || typeof step !== "object") continue;
    const list = stepsByName.get(step.name) ?? [];
    list.push(step);
    stepsByName.set(step.name, list);
  }

  for (const stepName of requiredApiSteps) {
    const matches = stepsByName.get(stepName) ?? [];
    if (matches.length !== 1) {
      return {
        state: "failed",
        reason: `Mandatory api-checks step '${stepName}' ${matches.length === 0 ? "is missing" : `appeared ${matches.length} times`} in run ${run.id} (attempt ${run.run_attempt}).`,
      };
    }
    const step = matches[0];
    if (step.status !== "completed" || step.conclusion !== "success") {
      return {
        state: "failed",
        reason: `Mandatory api-checks step '${stepName}' did not succeed (status='${step.status}', conclusion='${step.conclusion}'). Fast-path or partial validation cannot authorize release publication.`,
      };
    }
  }

  return {
    state: "passed",
    run,
    reason: `CI run ${run.id} (attempt ${run.run_attempt}) passed all required jobs and full api-checks integration phases for ${sha}.`,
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
      const allRuns = await fetchAllPages(runsUrl, "workflow_runs", token, fetchImpl);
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
        const jobs = await fetchAllPages(jobsUrl, "jobs", token, fetchImpl);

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

async function main() {
  const noWait = process.argv.includes("--no-wait");
  const pollIntervalSeconds = Number(process.env.POLL_INTERVAL_SECONDS ?? "15");
  const timeoutSeconds = Number(process.env.TIMEOUT_SECONDS ?? "1200");
  const missingRunGraceSeconds = Number(process.env.MISSING_RUN_GRACE_SECONDS ?? "120");
  const maxConsecutiveApiErrors = Number(process.env.MAX_CONSECUTIVE_API_ERRORS ?? "5");

  try {
    await verifyReleaseCi({
      repo: process.env.GH_REPO ?? "",
      token: process.env.GH_TOKEN ?? "",
      sha: process.env.SHA ?? "",
      workflowFile: process.env.WORKFLOW_FILE ?? "ci.yml",
      branch: process.env.BRANCH ?? "main",
      event: process.env.EVENT ?? "push",
      apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com",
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
