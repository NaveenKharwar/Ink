import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import {
  REQUIRED_API_CHECKS_STEPS,
  REQUIRED_BROWSER_CHECKS_STEPS,
  REQUIRED_JOBS,
  assertValidNumber,
  parseNumericEnv,
  verifyReleaseCi,
  verifyReleaseGate,
} from "./verify-release-ci.mjs";
import {
  EMBEDDER_WORKFLOW_PATH,
  EMBEDDER_WORKFLOW_TRIGGERS,
  EXPECTED_RUNNER_GROUP_NAME,
  REQUIRED_EMBEDDER_JOBS,
  REQUIRED_EMBEDDER_STEPS,
  computeEmbedderInputFingerprint,
  evaluateEmbedderAttemptJobs,
  evaluateEmbedderRuns,
  resolveUnchangedEmbedderWindow,
  verifyEmbedderEvidence,
  verifyMainBranchRef,
} from "./verify-embedder-evidence.mjs";
import {
  REQUIRED_PLATFORMS,
  findLatestStableTag,
  verifyAndPromoteRelease,
  verifyPublishOrdering,
  verifyVersionOrdering,
} from "./promote-release.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const CI_WORKFLOW_PATH = resolve(REPO_ROOT, ".github/workflows/ci.yml");
const EMBEDDER_WORKFLOW_FILE_PATH = resolve(REPO_ROOT, ".github/workflows/embedder.yml");
const RELEASE_WORKFLOW_PATH = resolve(REPO_ROOT, ".github/workflows/release.yml");
const EMBEDDER_DOCKERFILE_PATH = resolve(REPO_ROOT, "apps/embedder/Dockerfile");
const EMBEDDER_GEMMA_PATH = resolve(REPO_ROOT, "apps/embedder/gemma.py");
const EMBEDDER_CONFIG_PATH = resolve(REPO_ROOT, "apps/embedder/gemma-configuration.json");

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

const REPO = "NaveenKharwar/Ink";
const SHA = "dc8d86679b22669fe49e80b7002611ac83692871";
const OTHER_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const WORKFLOW_ID = 368130254;
const API_BASE = "https://api.github.test";

const DIGEST_WEB = "sha256:" + "1".repeat(64);
const DIGEST_API = "sha256:" + "2".repeat(64);
const DIGEST_EMBEDDER = "sha256:" + "3".repeat(64);
const DIGEST_OTHER = "sha256:" + "9".repeat(64);

function makeResponse(body, { status = 200, headers = {} } = {}) {
  const normalized = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        return normalized.get(name.toLowerCase()) ?? null;
      },
    },
    async json() {
      return body;
    },
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    },
  };
}

function makeApiChecksSteps(overrides = {}) {
  return REQUIRED_API_CHECKS_STEPS.map((name) => ({
    name,
    status: overrides[name]?.status ?? "completed",
    conclusion: overrides[name]?.conclusion ?? "success",
  }));
}

function makeBrowserChecksSteps(overrides = {}) {
  return REQUIRED_BROWSER_CHECKS_STEPS.map((name) => ({
    name,
    status: overrides[name]?.status ?? "completed",
    conclusion: overrides[name]?.conclusion ?? "success",
  }));
}

function makeFullJobs({ sha = SHA, runAttempt = 1, apiStepOverrides = {}, browserStepOverrides = {}, jobOverrides = {} } = {}) {
  return REQUIRED_JOBS.map((name) => {
    const steps =
      name === "api-checks"
        ? makeApiChecksSteps(apiStepOverrides)
        : name === "browser-checks"
          ? makeBrowserChecksSteps(browserStepOverrides)
          : [{ name: "Run", status: "completed", conclusion: "success" }];
    const base = {
      name,
      head_sha: sha,
      run_attempt: runAttempt,
      status: "completed",
      conclusion: "success",
      steps,
    };
    return { ...base, ...(jobOverrides[name] ?? {}) };
  });
}

function makeRun({
  id = 1001,
  runNumber = 50,
  runAttempt = 1,
  status = "completed",
  conclusion = "success",
  sha = SHA,
  branch = "main",
  event = "push",
  workflowId = WORKFLOW_ID,
  path = ".github/workflows/ci.yml",
  repoFullName = REPO,
  createdAt = "2026-12-05T12:00:00Z",
} = {}) {
  return {
    id,
    run_number: runNumber,
    run_attempt: runAttempt,
    status,
    conclusion,
    head_sha: sha,
    head_branch: branch,
    event,
    workflow_id: workflowId,
    path,
    repository: { full_name: repoFullName },
    created_at: createdAt,
  };
}

function makeImageMetadataJson(version, revision = SHA) {
  const labels = { "org.opencontainers.image.version": version };
  if (revision !== null) {
    labels["org.opencontainers.image.revision"] = revision;
  }
  return JSON.stringify({
    "linux/amd64": { os: "linux", architecture: "amd64", config: { Labels: labels } },
    "linux/arm64": { os: "linux", architecture: "arm64", config: { Labels: labels } },
  });
}

function makeRouter(routes) {
  return async (url) => {
    const handler = routes[url];
    if (!handler) {
      throw new Error(`Unexpected mocked fetch URL: ${url}`);
    }
    return typeof handler === "function" ? handler(url) : handler;
  };
}

const WORKFLOW_URL = `${API_BASE}/repos/${REPO}/actions/workflows/ci.yml`;
const RUNS_URL = `${API_BASE}/repos/${REPO}/actions/workflows/${WORKFLOW_ID}/runs?head_sha=${SHA}&event=push&branch=main&per_page=100`;

function makeDefaultWorkflowResponse() {
  return makeResponse({
    id: WORKFLOW_ID,
    name: "CI",
    path: ".github/workflows/ci.yml",
    state: "active",
  });
}

describe("verify-release-ci.mjs", () => {
  test("passes when exact repo/workflow/branch/event/SHA CI run and all mandatory api-checks phases succeed", async () => {
    const run = makeRun();
    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({ workflow_runs: [run] }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${run.id}/attempts/1/jobs?per_page=100`]: makeResponse({
        jobs: makeFullJobs(),
      }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${run.id}`]: makeResponse(run),
    });

    const res = await verifyReleaseCi({
      repo: REPO,
      token: "test-token",
      sha: SHA,
      apiUrl: API_BASE,
      noWait: true,
      fetchImpl,
      log: () => {},
    });
    assert.equal(res.state, "passed");
    assert.equal(res.run.id, run.id);
  });

  test("handles pagination across workflow runs and jobs endpoints", async () => {
    const run = makeRun({ id: 2002, runNumber: 60 });
    const runsPage2 = `${RUNS_URL}&page=2`;
    const jobsPage1 = `${API_BASE}/repos/${REPO}/actions/runs/${run.id}/attempts/1/jobs?per_page=100`;
    const jobsPage2 = `${jobsPage1}&page=2`;
    const allJobs = makeFullJobs();

    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse(
        { workflow_runs: [makeRun({ id: 1999, sha: OTHER_SHA })] },
        { headers: { Link: `<${runsPage2}>; rel="next"` } }
      ),
      [runsPage2]: makeResponse({ workflow_runs: [run] }),
      [jobsPage1]: makeResponse(
        { jobs: allJobs.slice(0, 2) },
        { headers: { Link: `<${jobsPage2}>; rel="next"` } }
      ),
      [jobsPage2]: makeResponse({ jobs: allJobs.slice(2) }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${run.id}`]: makeResponse(run),
    });

    const res = await verifyReleaseCi({
      repo: REPO,
      token: "test-token",
      sha: SHA,
      apiUrl: API_BASE,
      noWait: true,
      fetchImpl,
      log: () => {},
    });
    assert.equal(res.state, "passed");
    assert.equal(res.run.id, 2002);
  });

  test("rejects mismatched repository, workflow, branch, event, or SHA", async () => {
    const badRuns = [
      makeRun({ id: 1101, repoFullName: "OtherOwner/Ink" }),
      makeRun({ id: 1102, workflowId: 999999 }),
      makeRun({ id: 1103, path: ".github/workflows/other.yml" }),
      makeRun({ id: 1104, branch: "feature/test" }),
      makeRun({ id: 1105, event: "pull_request" }),
      makeRun({ id: 1106, sha: OTHER_SHA }),
    ];

    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({ workflow_runs: badRuns }),
    });

    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          noWait: true,
          fetchImpl,
          log: () => {},
        }),
      /No matching CI push workflow run found/
    );
  });

  test("rejects superseded successful run when a newer run for the same SHA failed or was cancelled", async () => {
    const olderSuccess = makeRun({ id: 1001, runNumber: 50, conclusion: "success" });
    const newerFailed = makeRun({ id: 1002, runNumber: 51, conclusion: "failure" });

    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({ workflow_runs: [olderSuccess, newerFailed] }),
    });

    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          noWait: true,
          fetchImpl,
          log: () => {},
        }),
      /Latest CI run 1002.*concluded 'failure'/
    );
  });

  test("accepts real GitHub partial job rerun on attempt 2 where carried-forward jobs have run_attempt 2", async () => {
    // Matches actual GitHub API structure observed on run 47511536753 attempt 2:
    // GitHub clones carried-forward jobs into attempt 2 with run_attempt=2 and preserved timestamps/steps.
    const run = makeRun({ id: 3003, runAttempt: 2, conclusion: "success" });
    const jobs = makeFullJobs({ runAttempt: 2 });

    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({ workflow_runs: [run] }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${run.id}/attempts/2/jobs?per_page=100`]: makeResponse({ jobs }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${run.id}`]: makeResponse(run),
    });

    const res = await verifyReleaseCi({
      repo: REPO,
      token: "test-token",
      sha: SHA,
      apiUrl: API_BASE,
      noWait: true,
      fetchImpl,
      log: () => {},
    });
    assert.equal(res.state, "passed");
  });

  test("rejects stale job from an earlier attempt when querying attempt 2", async () => {
    const run = makeRun({ id: 3005, runAttempt: 2, conclusion: "success" });
    const jobs = makeFullJobs({
      runAttempt: 2,
      jobOverrides: {
        "api-checks": { run_attempt: 1 },
      },
    });

    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({ workflow_runs: [run] }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${run.id}/attempts/2/jobs?per_page=100`]: makeResponse({ jobs }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${run.id}`]: makeResponse(run),
    });

    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          noWait: true,
          fetchImpl,
          log: () => {},
        }),
      /stale or missing run_attempt \(1, expected 2\)/
    );
  });

  test("rejects in --no-wait mode if run advances to a newer attempt during verification", async () => {
    const runAttempt1 = makeRun({ id: 3004, runAttempt: 1, status: "completed", conclusion: "success" });
    const runAttempt2 = makeRun({ id: 3004, runAttempt: 2, status: "in_progress", conclusion: null });

    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({ workflow_runs: [runAttempt1] }),
      [`${API_BASE}/repos/${REPO}/actions/runs/3004/attempts/1/jobs?per_page=100`]: makeResponse({
        jobs: makeFullJobs({ runAttempt: 1 }),
      }),
      [`${API_BASE}/repos/${REPO}/actions/runs/3004`]: makeResponse(runAttempt2),
    });

    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          noWait: true,
          fetchImpl,
          log: () => {},
        }),
      /changed state during verification/
    );
  });

  test("rejects fast-path api-checks where integration steps were skipped", async () => {
    const run = makeRun({ id: 4001 });
    const skippedOverrides = {};
    for (const step of REQUIRED_API_CHECKS_STEPS) {
      if (step !== "Check preflight gate") {
        skippedOverrides[step] = { status: "completed", conclusion: "skipped" };
      }
    }

    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({ workflow_runs: [run] }),
      [`${API_BASE}/repos/${REPO}/actions/runs/4001/attempts/1/jobs?per_page=100`]: makeResponse({
        jobs: makeFullJobs({ apiStepOverrides: skippedOverrides }),
      }),
      [`${API_BASE}/repos/${REPO}/actions/runs/4001`]: makeResponse(run),
    });

    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          noWait: true,
          fetchImpl,
          log: () => {},
        }),
      /Fast-path or partial validation cannot authorize release publication/
    );
  });

  test("rejects fast-path browser-checks where browser steps were skipped", async () => {
    const run = makeRun({ id: 4003 });
    const skippedOverrides = {};
    for (const step of REQUIRED_BROWSER_CHECKS_STEPS) {
      if (step !== "Check preflight gate") {
        skippedOverrides[step] = { status: "completed", conclusion: "skipped" };
      }
    }

    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({ workflow_runs: [run] }),
      [`${API_BASE}/repos/${REPO}/actions/runs/4003/attempts/1/jobs?per_page=100`]: makeResponse({
        jobs: makeFullJobs({ browserStepOverrides: skippedOverrides }),
      }),
      [`${API_BASE}/repos/${REPO}/actions/runs/4003`]: makeResponse(run),
    });

    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          noWait: true,
          fetchImpl,
          log: () => {},
        }),
      /Fast-path or partial validation cannot authorize release publication/
    );
  });

  test("rejects when Bruno passed but another mandatory integration step (e.g. Check the API contract) was skipped", async () => {
    const run = makeRun({ id: 4002 });
    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({ workflow_runs: [run] }),
      [`${API_BASE}/repos/${REPO}/actions/runs/4002/attempts/1/jobs?per_page=100`]: makeResponse({
        jobs: makeFullJobs({
          apiStepOverrides: {
            "Check the API contract": { status: "completed", conclusion: "skipped" },
          },
        }),
      }),
      [`${API_BASE}/repos/${REPO}/actions/runs/4002`]: makeResponse(run),
    });

    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          noWait: true,
          fetchImpl,
          log: () => {},
        }),
      /Mandatory api-checks step 'Check the API contract' did not succeed/
    );
  });

  test("polls through in_progress and transient 500 error until CI completes and succeeds", async () => {
    let runsCalls = 0;
    const completedRun = makeRun({ id: 5001, status: "completed", conclusion: "success" });

    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: () => {
        runsCalls += 1;
        if (runsCalls === 1) return makeResponse("internal error", { status: 500 });
        if (runsCalls === 2) return makeResponse({ workflow_runs: [makeRun({ id: 5001, status: "in_progress", conclusion: null })] });
        return makeResponse({ workflow_runs: [completedRun] });
      },
      [`${API_BASE}/repos/${REPO}/actions/runs/5001/attempts/1/jobs?per_page=100`]: makeResponse({
        jobs: makeFullJobs(),
      }),
      [`${API_BASE}/repos/${REPO}/actions/runs/5001`]: makeResponse(completedRun),
    });

    let now = 0;
    const res = await verifyReleaseCi({
      repo: REPO,
      token: "test-token",
      sha: SHA,
      apiUrl: API_BASE,
      pollIntervalMs: 1000,
      timeoutMs: 10_000,
      fetchImpl,
      sleepImpl: async (ms) => {
        now += ms;
      },
      nowImpl: () => now,
      log: () => {},
    });
    assert.equal(res.state, "passed");
    assert.equal(runsCalls, 3);
  });

  test("fails closed on persistent API errors and never authorizes publication", async () => {
    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: () => makeResponse("bad gateway", { status: 502 }),
    });

    let now = 0;
    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          pollIntervalMs: 1000,
          timeoutMs: 60_000,
          maxConsecutiveApiErrors: 3,
          fetchImpl,
          sleepImpl: async (ms) => {
            now += ms;
          },
          nowImpl: () => now,
          log: () => {},
        }),
      /Aborting CI verification after 3 consecutive GitHub API errors/
    );
  });

  test("fails closed on polling timeout when CI remains in_progress", async () => {
    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: () =>
        makeResponse({ workflow_runs: [makeRun({ id: 5002, status: "in_progress", conclusion: null })] }),
    });

    let now = 0;
    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          pollIntervalMs: 1000,
          timeoutMs: 3000,
          fetchImpl,
          sleepImpl: async (ms) => {
            now += ms;
          },
          nowImpl: () => now,
          log: () => {},
        }),
      /Timed out after 3s/
    );
  });
  test("fails closed on truncated paginated workflow_runs response when total_count exceeds fetched items", async () => {
    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({
        total_count: 250,
        workflow_runs: [makeRun()],
      }),
    });

    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          noWait: true,
          fetchImpl,
          log: () => {},
        }),
      /GitHub API response truncated.*received 1 of 250/
    );
  });

  test("rejects workflow run missing path field", async () => {
    const missingPathRun = makeRun({ path: "" });
    const fetchImpl = makeRouter({
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [RUNS_URL]: makeResponse({ workflow_runs: [missingPathRun] }),
    });

    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          noWait: true,
          fetchImpl,
          log: () => {},
        }),
      /No matching CI push workflow run found/
    );
  });

  test("detects duplicate IDs and mid-pagination total_count drift, retrying in wait mode and failing closed in --no-wait", async () => {
    const run = makeRun({ id: 6001, runNumber: 70 });
    const otherRun = makeRun({ id: 6000, runNumber: 69, sha: OTHER_SHA });
    const page2Url = `${RUNS_URL}&page=2`;

    // 1. Duplicate ID across pages fails closed in --no-wait.
    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          noWait: true,
          fetchImpl: makeRouter({
            [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
            [RUNS_URL]: makeResponse(
              { total_count: 2, workflow_runs: [run] },
              { headers: { Link: `<${page2Url}>; rel="next"` } }
            ),
            [page2Url]: makeResponse({ total_count: 2, workflow_runs: [run] }),
          }),
          log: () => {},
        }),
      /Duplicate item 'id=6001' detected across pages/
    );

    // 2. Mid-pagination total_count drift retries cleanly in wait mode and succeeds once stable.
    let attempt = 0;
    let now = 0;
    const res = await verifyReleaseCi({
      repo: REPO,
      token: "test-token",
      sha: SHA,
      apiUrl: API_BASE,
      pollIntervalMs: 1000,
      timeoutMs: 10_000,
      sleepImpl: async (ms) => {
        now += ms;
      },
      nowImpl: () => now,
      fetchImpl: makeRouter({
        [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
        [RUNS_URL]: () => {
          attempt += 1;
          return makeResponse(
            { total_count: 2, workflow_runs: [otherRun] },
            { headers: { Link: `<${page2Url}>; rel="next"` } }
          );
        },
        [page2Url]: () =>
          makeResponse({
            total_count: attempt === 1 ? 3 : 2,
            workflow_runs: [run],
          }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${run.id}/attempts/1/jobs?per_page=100`]: makeResponse({
          total_count: REQUIRED_JOBS.length,
          jobs: makeFullJobs(),
        }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${run.id}`]: makeResponse(run),
      }),
      log: () => {},
    });
    assert.equal(res.state, "passed");
    assert.equal(attempt, 2);

    // 3. Persistent total_count drift fails closed after maxConsecutiveApiErrors.
    let driftNow = 0;
    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          apiUrl: API_BASE,
          pollIntervalMs: 1000,
          timeoutMs: 60_000,
          maxConsecutiveApiErrors: 2,
          sleepImpl: async (ms) => {
            driftNow += ms;
          },
          nowImpl: () => driftNow,
          fetchImpl: makeRouter({
            [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
            [RUNS_URL]: () =>
              makeResponse(
                { total_count: 2, workflow_runs: [otherRun] },
                { headers: { Link: `<${page2Url}>; rel="next"` } }
              ),
            [page2Url]: () => makeResponse({ total_count: 3, workflow_runs: [run] }),
          }),
          log: () => {},
        }),
      /Aborting CI verification after 2 consecutive GitHub API errors.*total_count changed during pagination/
    );
  });

  test("validates numeric configuration options and rejects NaN, Infinity, empty, negative, or non-integer values", async () => {
    assert.throws(() => assertValidNumber(Number.NaN, "timeoutMs"), /Invalid numeric configuration 'timeoutMs'/);
    assert.throws(() => assertValidNumber(Number.POSITIVE_INFINITY, "timeoutMs"), /Invalid numeric configuration 'timeoutMs'/);
    assert.throws(() => assertValidNumber(0, "pollIntervalMs", { min: 0 }), /expected > 0/);
    assert.throws(() => assertValidNumber(-1, "missingRunGraceMs", { min: 0, allowZero: true }), /expected >= 0/);
    assert.throws(() => assertValidNumber(2.5, "maxConsecutiveApiErrors", { min: 1, allowZero: true, integer: true }), /expected an integer/);
    assert.throws(() => parseNumericEnv("", 15, "POLL_INTERVAL_SECONDS", { min: 0 }), /must not be empty/);
    assert.throws(() => parseNumericEnv("abc", 15, "POLL_INTERVAL_SECONDS", { min: 0 }), /expected a finite number/);
    assert.equal(parseNumericEnv("0", 120, "MISSING_RUN_GRACE_SECONDS", { min: 0, allowZero: true }), 0);

    await assert.rejects(
      () =>
        verifyReleaseCi({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          timeoutMs: Number.NaN,
          log: () => {},
        }),
      /Invalid numeric configuration 'timeoutMs'/
    );

    const cliBadEnv = spawnSync(
      process.execPath,
      [resolve(REPO_ROOT, ".github/verify-release-ci.mjs"), "--no-wait"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          GH_REPO: REPO,
          GH_TOKEN: "test-token",
          SHA,
          TIMEOUT_SECONDS: "not-a-number",
        },
      }
    );
    assert.notEqual(cliBadEnv.status, 0);
    assert.match(cliBadEnv.stderr, /Invalid numeric configuration 'TIMEOUT_SECONDS'/);
  });

  test("verifyReleaseGate enforces both CI and Embedder evidence gates and fails closed if either fails", async () => {
    const passCi = async () => ({ state: "passed", run: { id: 1 } });
    const passEmbedder = async () => ({ state: "passed", run: { id: 2 } });
    const failCi = async () => {
      throw new Error("CI failed");
    };
    const failEmbedder = async () => {
      throw new Error("Embedder evidence missing");
    };

    const ok = await verifyReleaseGate({
      repo: REPO,
      token: "test-token",
      sha: SHA,
      noWait: true,
      verifyCiImpl: passCi,
      verifyEmbedderImpl: passEmbedder,
      log: () => {},
    });
    assert.equal(ok.ciResult.state, "passed");
    assert.equal(ok.embedderResult.state, "passed");

    await assert.rejects(
      () =>
        verifyReleaseGate({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          noWait: true,
          verifyCiImpl: passCi,
          verifyEmbedderImpl: failEmbedder,
          log: () => {},
        }),
      /Embedder evidence missing/
    );

    await assert.rejects(
      () =>
        verifyReleaseGate({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          noWait: true,
          verifyCiImpl: failCi,
          verifyEmbedderImpl: passEmbedder,
          log: () => {},
        }),
      /CI failed/
    );

    // Real combined verifyReleaseGate wiring (real verifyReleaseCi + real verifyEmbedderEvidence) against a temp Git repo.
    const dir = makeTempDir("ink-release-gate-");
    const runGit = (...args) =>
      execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    runGit("init", "-q", "-b", "main");
    runGit("config", "user.name", "Test Maintainer");
    runGit("config", "user.email", "maintainer@example.invalid");
    const writeFile = (rel, body) => {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, body, "utf8");
    };
    writeFile(".dockerignore", ".git\n");
    writeFile(".github/workflows/embedder.yml", "name: Embedder\n");
    writeFile("apps/embedder/Dockerfile", `FROM python:3.11-slim@sha256:${"a".repeat(64)} AS base\n`);
    writeFile("apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n');
    writeFile("apps/embedder/gemma_service.py", "def main(): pass\n");
    writeFile("apps/embedder/gemma-configuration.json", "{}\n");
    writeFile("apps/embedder/gemma-checksums.json", "{}\n");
    writeFile("apps/embedder/test_gemma.py", "def test_gemma(): pass\n");
    writeFile("apps/embedder/test_gemma_service.py", "def test_service(): pass\n");
    writeFile("apps/embedder/test_gemma_model.py", "def test_model(): pass\n");
    writeFile("apps/embedder/requirements-pip.txt", "pip==26.0.1\n");
    writeFile("apps/embedder/requirements-ci.txt", "torch==2.14.0+cpu\n");
    writeFile("apps/embedder/requirements-arm64.txt", "torch==2.14.0+cpu\n");
    writeFile("apps/embedder/requirements-dev.txt", "pytest==9.2.0\n");
    runGit("add", ".");
    runGit("commit", "-q", "-m", "chore: gate fixture");
    const gateSha = runGit("rev-parse", "HEAD");
    runGit("update-ref", "refs/remotes/origin/main", gateSha);

    const embWfId = 393639912;
    const ciRun = makeRun({ id: 8101, sha: gateSha });
    const embRun = {
      id: 8201,
      run_number: 10,
      run_attempt: 1,
      status: "completed",
      conclusion: "success",
      head_sha: gateSha,
      head_branch: "main",
      event: "push",
      workflow_id: embWfId,
      path: EMBEDDER_WORKFLOW_PATH,
      repository: { full_name: REPO },
      head_repository: { full_name: REPO },
      created_at: "2026-12-26T03:38:40Z",
      run_started_at: "2026-12-26T03:38:40Z",
      updated_at: "2026-12-26T03:43:37Z",
    };
    const embJobs = REQUIRED_EMBEDDER_JOBS.map((spec, idx) => ({
      id: 8300 + idx,
      name: spec.name,
      head_sha: gateSha,
      head_branch: "main",
      run_attempt: 1,
      status: "completed",
      conclusion: "success",
      labels: [spec.expectedLabel],
      runner_group_name: EXPECTED_RUNNER_GROUP_NAME,
      steps: REQUIRED_EMBEDDER_STEPS.map((name) => ({ name, status: "completed", conclusion: "success" })),
    }));
    const gateRoutes = {
      [WORKFLOW_URL]: makeDefaultWorkflowResponse(),
      [`${API_BASE}/repos/${REPO}/actions/workflows/${WORKFLOW_ID}/runs?head_sha=${gateSha}&event=push&branch=main&per_page=100`]:
        makeResponse({ total_count: 1, workflow_runs: [ciRun] }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${ciRun.id}/attempts/1/jobs?per_page=100`]: makeResponse({
        total_count: REQUIRED_JOBS.length,
        jobs: makeFullJobs({ sha: gateSha }),
      }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${ciRun.id}`]: makeResponse(ciRun),
      [`${API_BASE}/repos/${REPO}/git/ref/heads/main`]: makeResponse({
        ref: "refs/heads/main",
        object: { sha: gateSha, type: "commit" },
      }),
      [`${API_BASE}/repos/${REPO}/actions/workflows/embedder.yml`]: makeResponse({
        id: embWfId,
        name: "Embedder",
        path: EMBEDDER_WORKFLOW_PATH,
        state: "active",
      }),
      [`${API_BASE}/repos/${REPO}/actions/workflows/${embWfId}/runs?branch=main&per_page=100`]: makeResponse({
        total_count: 1,
        workflow_runs: [embRun],
      }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${embRun.id}/attempts/1/jobs?per_page=100`]: makeResponse({
        total_count: 2,
        jobs: embJobs,
      }),
      [`${API_BASE}/repos/${REPO}/actions/runs/${embRun.id}`]: makeResponse(embRun),
    };

    const realOk = await verifyReleaseGate({
      repo: REPO,
      token: "test-token",
      sha: gateSha,
      apiUrl: API_BASE,
      cwd: dir,
      noWait: true,
      fetchImpl: makeRouter(gateRoutes),
      log: () => {},
    });
    assert.equal(realOk.ciResult.state, "passed");
    assert.equal(realOk.embedderResult.state, "passed");

    // When CI passes but Embedder lacks ARM64, the real combined gate rejects.
    const missingArmRoutes = {
      ...gateRoutes,
      [`${API_BASE}/repos/${REPO}/actions/runs/${embRun.id}/attempts/1/jobs?per_page=100`]: makeResponse({
        total_count: 1,
        jobs: [embJobs[0]],
      }),
    };
    await assert.rejects(
      () =>
        verifyReleaseGate({
          repo: REPO,
          token: "test-token",
          sha: gateSha,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          fetchImpl: makeRouter(missingArmRoutes),
          log: () => {},
        }),
      /Required Embedder matrix job 'embedder-tests \(arm64\)'/
    );
  });
});

describe("promote-release.mjs", () => {
  function makeMockEnv({
    tags = ["v0.3.3", "v0.4.0-rc.1", "v0.4.0.1"],
    releases = [{ tag_name: "v0.3.3", draft: false, prerelease: false }],
    existingTagSha = null,
    pullsPages = [
      [
        {
          number: 95,
          merged_at: "2026-12-05T11:56:16Z",
          base: { ref: "main" },
          head: { ref: "release-please--branches--main--components--ink" },
          merge_commit_sha: SHA,
          labels: [{ name: "autorelease: pending" }],
        },
      ],
    ],
    candidateDigests = { web: DIGEST_WEB, api: DIGEST_API, embedder: DIGEST_EMBEDDER },
    candidateMetadataJson = {
      web: makeImageMetadataJson("0.4.0", SHA),
      api: makeImageMetadataJson("0.4.0", SHA),
      embedder: makeImageMetadataJson("0.4.0", SHA),
    },
    existingExactDigests = { web: null, api: null, embedder: null },
    rollingVersions = {
      "web:latest": "0.3.3",
      "api:latest": "0.3.3",
      "embedder:latest": "0.3.3",
      "web:0.4": null,
      "api:0.4": null,
      "embedder:0.4": null,
    },
    exactMetadataJson = {
      "web:0.4.0": makeImageMetadataJson("0.4.0", SHA),
      "api:0.4.0": makeImageMetadataJson("0.4.0", SHA),
      "embedder:0.4.0": makeImageMetadataJson("0.4.0", SHA),
    },
    postPromoteDigestOverrides = {},
    inspectErrors = {},
  } = {}) {
    const promotedCalls = [];
    const registryDigests = new Map();

    for (const [name, digest] of Object.entries(existingExactDigests)) {
      if (digest) registryDigests.set(`ghcr.io/naveenkharwar/ink-${name}:0.4.0`, digest);
    }

    const execImpl = (cmd, args) => {
      if (cmd === "git" && args[0] === "tag") {
        return { ok: true, stdout: tags.join("\n") + "\n", stderr: "" };
      }
      if (cmd === "git" && args[0] === "show-ref") {
        return { ok: existingTagSha !== null, stdout: "", stderr: "" };
      }
      if (cmd === "git" && args[0] === "rev-list") {
        return { ok: true, stdout: `${existingTagSha}\n`, stderr: "" };
      }
      if (cmd === "docker" && args[0] === "buildx" && args[1] === "imagetools" && args[2] === "inspect") {
        const format = args[4];
        const ref = args[args.length - 1];
        if (inspectErrors[ref]) {
          return { ok: false, stdout: "", stderr: inspectErrors[ref] };
        }
        const m = ref.match(/ink-(web|api|embedder)(?::(.+)|@(sha256:[0-9a-f]{64}))$/i);
        if (!m) return { ok: false, stdout: "", stderr: "unexpected ref" };
        const [, name, tag, digest] = m;

        if (format === "{{json .Image}}") {
          if (digest) {
            if (candidateDigests[name] !== digest.toLowerCase()) {
              return { ok: false, stdout: "", stderr: "ERROR: manifest unknown" };
            }
            const raw = candidateMetadataJson[name];
            if (!raw) return { ok: false, stdout: "", stderr: "ERROR: not found" };
            return { ok: true, stdout: raw, stderr: "" };
          }
          const key = `${name}:${tag}`;
          if (Object.prototype.hasOwnProperty.call(exactMetadataJson, key)) {
            const raw = exactMetadataJson[key];
            if (!raw) return { ok: false, stdout: "", stderr: "ERROR: not found" };
            return { ok: true, stdout: raw, stderr: "" };
          }
          const ver = rollingVersions[key];
          if (!ver) return { ok: false, stdout: "", stderr: "ERROR: not found" };
          return { ok: true, stdout: makeImageMetadataJson(ver), stderr: "" };
        }

        if (tag && tag.startsWith("candidate-")) {
          const d = candidateDigests[name];
          if (!d) return { ok: false, stdout: "", stderr: "ERROR: manifest unknown" };
          return { ok: true, stdout: `${d}\n`, stderr: "" };
        }
        const existing = registryDigests.get(ref);
        if (!existing) return { ok: false, stdout: "", stderr: "ERROR: not found" };
        return { ok: true, stdout: `${existing}\n`, stderr: "" };
      }
      if (cmd === "docker" && args[0] === "buildx" && args[1] === "imagetools" && args[2] === "create") {
        promotedCalls.push(args);
        const source = args[args.length - 1];
        const digestMatch = source.match(/@(sha256:[0-9a-f]{64})$/i);
        const sourceDigest = digestMatch ? digestMatch[1] : null;
        for (let i = 0; i < args.length; i++) {
          if (args[i] === "--tag" && args[i + 1]) {
            const targetRef = args[i + 1];
            registryDigests.set(targetRef, postPromoteDigestOverrides[targetRef] ?? sourceDigest);
          }
        }
        return { ok: true, stdout: "", stderr: "" };
      }
      throw new Error(`Unexpected exec: ${cmd} ${args.join(" ")}`);
    };

    const pullsBase = `${API_BASE}/repos/${REPO}/commits/${SHA}/pulls?per_page=100`;
    const releasesUrl = `${API_BASE}/repos/${REPO}/releases?per_page=100`;
    const routes = {
      [releasesUrl]: makeResponse(releases),
    };
    pullsPages.forEach((page, idx) => {
      const url = idx === 0 ? pullsBase : `${pullsBase}&page=${idx + 1}`;
      const nextUrl = idx + 1 < pullsPages.length ? `${pullsBase}&page=${idx + 2}` : null;
      routes[url] = makeResponse(page, {
        headers: nextUrl ? { Link: `<${nextUrl}>; rel="next"` } : {},
      });
    });

    return { execImpl, fetchImpl: makeRouter(routes), promotedCalls };
  }

  test("strictly filters stable semantic version tags and ignores prereleases", () => {
    const latest = findLatestStableTag(["v0.3.3", "v9.9.9-rc.1", "v1.2.3.4", "vnot-a-version", "v0.4.0"]);
    assert.equal(latest.tag, "v0.4.0");
    assert.throws(() => verifyVersionOrdering("0.3.9", ["v0.4.0"]), /older than the published release v0\.4\.0/);
  });

  test("promotes all three images by immutable digest and verifies resulting digests", async () => {
    const { execImpl, fetchImpl, promotedCalls } = makeMockEnv();
    const res = await verifyAndPromoteRelease({
      repo: REPO,
      token: "test-token",
      sha: SHA,
      version: "0.4.0",
      minor: "0.4",
      apiUrl: API_BASE,
      execImpl,
      fetchImpl,
      log: () => {},
    });
    assert.equal(res.prOrigin.prNumber, 95);
    assert.equal(promotedCalls.length, 3);
    // Verify immutable @sha256:... source refs (never mutable :candidate-<sha> tags).
    assert.equal(promotedCalls[0][promotedCalls[0].length - 1], `ghcr.io/naveenkharwar/ink-web@${DIGEST_WEB}`);
    assert.equal(promotedCalls[1][promotedCalls[1].length - 1], `ghcr.io/naveenkharwar/ink-api@${DIGEST_API}`);
    assert.equal(promotedCalls[2][promotedCalls[2].length - 1], `ghcr.io/naveenkharwar/ink-embedder@${DIGEST_EMBEDDER}`);
  });

  test("fails closed if post-promotion digest verification detects a mismatch", async () => {
    const { execImpl, fetchImpl } = makeMockEnv({
      postPromoteDigestOverrides: {
        "ghcr.io/naveenkharwar/ink-web:latest": DIGEST_OTHER,
      },
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl,
          fetchImpl,
          log: () => {},
        }),
      /Post-promotion digest mismatch for ghcr\.io\/naveenkharwar\/ink-web:latest/
    );
  });

  test("blocks moving rolling GHCR tags backwards when a newer promotion exists without a Git tag yet", async () => {
    const { execImpl, fetchImpl, promotedCalls } = makeMockEnv({
      tags: ["v0.3.3"],
      releases: [{ tag_name: "v0.3.3", draft: false, prerelease: false }],
      rollingVersions: {
        "web:latest": "0.5.0",
        "api:latest": "0.5.0",
        "embedder:latest": "0.5.0",
        "web:0.4": null,
        "api:0.4": null,
        "embedder:0.4": null,
      },
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl,
          fetchImpl,
          log: () => {},
        }),
      /Rolling tag ghcr\.io\/naveenkharwar\/ink-web:latest already points to newer version 0\.5\.0/
    );
    assert.equal(promotedCalls.length, 0);
  });

  test("verifyPublishOrdering blocks retrying publish-release for an older version when a newer GitHub Release exists", async () => {
    const { execImpl, fetchImpl } = makeMockEnv({
      tags: ["v0.4.0"],
      releases: [
        { tag_name: "v0.5.0", draft: false, prerelease: false },
        { tag_name: "v0.4.0", draft: false, prerelease: false },
      ],
    });

    await assert.rejects(
      () =>
        verifyPublishOrdering({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl,
          fetchImpl,
          log: () => {},
        }),
      /v0\.4\.0 is older than the published GitHub Release v0\.5\.0/
    );
  });

  test("verifyPublishOrdering blocks publish-release retry when a newer version is partially promoted in GHCR without a Git tag or Release", async () => {
    const { execImpl, fetchImpl } = makeMockEnv({
      tags: ["v0.3.3"],
      releases: [{ tag_name: "v0.3.3", draft: false, prerelease: false }],
      rollingVersions: {
        "web:latest": "0.5.0",
        "api:latest": "0.4.0",
        "embedder:latest": "0.4.0",
        "web:0.4": "0.4.0",
        "api:0.4": "0.4.0",
        "embedder:0.4": "0.4.0",
      },
    });

    await assert.rejects(
      () =>
        verifyPublishOrdering({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl,
          fetchImpl,
          log: () => {},
        }),
      /Rolling tag ghcr\.io\/naveenkharwar\/ink-web:latest already points to newer version 0\.5\.0/
    );
  });

  test("verifyPublishOrdering rejects missing exact-version image", async () => {
    const { execImpl, fetchImpl } = makeMockEnv({
      tags: ["v0.3.3"],
      releases: [{ tag_name: "v0.3.3", draft: false, prerelease: false }],
      rollingVersions: {
        "web:latest": "0.4.0",
        "api:latest": "0.4.0",
        "embedder:latest": "0.4.0",
        "web:0.4": "0.4.0",
        "api:0.4": "0.4.0",
        "embedder:0.4": "0.4.0",
      },
      exactMetadataJson: {
        "web:0.4.0": makeImageMetadataJson("0.4.0", SHA),
        "api:0.4.0": null,
        "embedder:0.4.0": makeImageMetadataJson("0.4.0", SHA),
      },
    });

    await assert.rejects(
      () =>
        verifyPublishOrdering({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl,
          fetchImpl,
          log: () => {},
        }),
      /Exact-version image ghcr\.io\/naveenkharwar\/ink-api:0\.4\.0 is missing or inaccessible/
    );
  });

  test("verifyPublishOrdering rejects mismatched version, revision, missing os/arch, or malformed metadata on exact-version image", async () => {
    // Mismatched revision on arm64 platform (ambiguous multi-arch metadata).
    const mismatchedArchJson = JSON.stringify({
      "linux/amd64": {
        os: "linux",
        architecture: "amd64",
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } },
      },
      "linux/arm64": {
        os: "linux",
        architecture: "arm64",
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": OTHER_SHA } },
      },
    });
    const envMismatch = makeMockEnv({
      tags: ["v0.3.3"],
      releases: [{ tag_name: "v0.3.3", draft: false, prerelease: false }],
      rollingVersions: {
        "web:latest": "0.4.0",
        "api:latest": "0.4.0",
        "embedder:latest": "0.4.0",
        "web:0.4": "0.4.0",
        "api:0.4": "0.4.0",
        "embedder:0.4": "0.4.0",
      },
      exactMetadataJson: {
        "web:0.4.0": makeImageMetadataJson("0.4.0", SHA),
        "api:0.4.0": mismatchedArchJson,
        "embedder:0.4.0": makeImageMetadataJson("0.4.0", SHA),
      },
    });

    await assert.rejects(
      () =>
        verifyPublishOrdering({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl: envMismatch.execImpl,
          fetchImpl: envMismatch.fetchImpl,
          log: () => {},
        }),
      /reports org\.opencontainers\.image\.revision/
    );

    // Missing os/architecture fields on a required platform fails closed.
    const missingOsArchJson = JSON.stringify({
      "linux/amd64": {
        os: "linux",
        architecture: "amd64",
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } },
      },
      "linux/arm64": {
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } },
      },
    });
    const envMissingOsArch = makeMockEnv({
      tags: ["v0.3.3"],
      releases: [{ tag_name: "v0.3.3", draft: false, prerelease: false }],
      rollingVersions: {
        "web:latest": "0.4.0",
        "api:latest": "0.4.0",
        "embedder:latest": "0.4.0",
        "web:0.4": "0.4.0",
        "api:0.4": "0.4.0",
        "embedder:0.4": "0.4.0",
      },
      exactMetadataJson: {
        "web:0.4.0": makeImageMetadataJson("0.4.0", SHA),
        "api:0.4.0": makeImageMetadataJson("0.4.0", SHA),
        "embedder:0.4.0": missingOsArchJson,
      },
    });

    await assert.rejects(
      () =>
        verifyPublishOrdering({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl: envMissingOsArch.execImpl,
          fetchImpl: envMissingOsArch.fetchImpl,
          log: () => {},
        }),
      /missing required os\/architecture metadata/
    );

    // Malformed JSON metadata fails closed.
    const envMalformed = makeMockEnv({
      tags: ["v0.3.3"],
      releases: [{ tag_name: "v0.3.3", draft: false, prerelease: false }],
      rollingVersions: {
        "web:latest": "0.4.0",
        "api:latest": "0.4.0",
        "embedder:latest": "0.4.0",
        "web:0.4": "0.4.0",
        "api:0.4": "0.4.0",
        "embedder:0.4": "0.4.0",
      },
      exactMetadataJson: {
        "web:0.4.0": "{not-json",
        "api:0.4.0": makeImageMetadataJson("0.4.0", SHA),
        "embedder:0.4.0": makeImageMetadataJson("0.4.0", SHA),
      },
    });

    await assert.rejects(
      () =>
        verifyPublishOrdering({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl: envMalformed.execImpl,
          fetchImpl: envMalformed.fetchImpl,
          log: () => {},
        }),
      /Failed to parse image metadata JSON/
    );
  });

  test("verifyPublishOrdering fails closed on registry errors", async () => {
    const { execImpl, fetchImpl } = makeMockEnv({
      tags: ["v0.3.3"],
      releases: [{ tag_name: "v0.3.3", draft: false, prerelease: false }],
      inspectErrors: {
        "ghcr.io/naveenkharwar/ink-embedder:latest": "ERROR: 503 Service Unavailable",
      },
    });

    await assert.rejects(
      () =>
        verifyPublishOrdering({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl,
          fetchImpl,
          log: () => {},
        }),
      /503 Service Unavailable/
    );
  });

  test("verifyPublishOrdering succeeds for an idempotent retry when all three exact images and rolling tags match", async () => {
    const { execImpl, fetchImpl } = makeMockEnv({
      tags: ["v0.4.0"],
      existingTagSha: SHA,
      releases: [{ tag_name: "v0.4.0", draft: false, prerelease: false }],
      rollingVersions: {
        "web:latest": "0.4.0",
        "api:latest": "0.4.0",
        "embedder:latest": "0.4.0",
        "web:0.4": "0.4.0",
        "api:0.4": "0.4.0",
        "embedder:0.4": "0.4.0",
      },
    });

    const res = await verifyPublishOrdering({
      repo: REPO,
      token: "test-token",
      sha: SHA,
      version: "0.4.0",
      minor: "0.4",
      apiUrl: API_BASE,
      execImpl,
      fetchImpl,
      log: () => {},
    });
    assert.deepEqual(res.verifiedImages, ["web", "api", "embedder"]);
    assert.equal(res.tagCheck.exists, true);
  });

  test("rejects direct push or non-Release-Please PR before mutating any GHCR tags", async () => {
    const { execImpl, fetchImpl, promotedCalls } = makeMockEnv({
      pullsPages: [
        [
          {
            number: 99,
            merged_at: "2026-12-05T11:56:16Z",
            base: { ref: "main" },
            head: { ref: "feature/manual-bump" },
            merge_commit_sha: SHA,
            labels: [],
          },
        ],
      ],
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl,
          fetchImpl,
          log: () => {},
        }),
      /Expected exactly one merged Release Please pull request/
    );
    assert.equal(promotedCalls.length, 0);
  });

  test("rejects existing Git tag pointing to a different commit before mutating GHCR tags", async () => {
    const { execImpl, fetchImpl, promotedCalls } = makeMockEnv({
      tags: ["v0.4.0"],
      existingTagSha: OTHER_SHA,
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl,
          fetchImpl,
          log: () => {},
        }),
      /Existing tag v0\.4\.0 points to/
    );
    assert.equal(promotedCalls.length, 0);
  });

  test("refuses to overwrite already-published exact-version image with a different digest", async () => {
    const { execImpl, fetchImpl, promotedCalls } = makeMockEnv({
      existingExactDigests: { web: null, api: DIGEST_OTHER, embedder: null },
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl,
          fetchImpl,
          log: () => {},
        }),
      /Immutability violation for ghcr\.io\/naveenkharwar\/ink-api:0\.4\.0/
    );
    assert.equal(promotedCalls.length, 0);
  });

  test("allows safe recovery from partial promotion when existing exact tag matches candidate digest", async () => {
    const { execImpl, fetchImpl, promotedCalls } = makeMockEnv({
      existingExactDigests: { web: DIGEST_WEB, api: null, embedder: null },
      rollingVersions: {
        "web:latest": "0.4.0",
        "api:latest": "0.3.3",
        "embedder:latest": "0.3.3",
        "web:0.4": "0.4.0",
        "api:0.4": null,
        "embedder:0.4": null,
      },
    });

    const res = await verifyAndPromoteRelease({
      repo: REPO,
      token: "test-token",
      sha: SHA,
      version: "0.4.0",
      minor: "0.4",
      apiUrl: API_BASE,
      execImpl,
      fetchImpl,
      log: () => {},
    });
    assert.equal(res.inspected[0].alreadyPublishedExact, true);
    assert.equal(res.inspected[1].alreadyPublishedExact, false);
    assert.equal(promotedCalls.length, 3);
  });

  test("rejects candidate image missing linux/arm64 or single-platform manifest before promoting", async () => {
    const missingArm64 = JSON.stringify({
      "linux/amd64": {
        os: "linux",
        architecture: "amd64",
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } },
      },
    });
    const envMissingArm = makeMockEnv({
      candidateMetadataJson: {
        web: makeImageMetadataJson("0.4.0", SHA),
        api: makeImageMetadataJson("0.4.0", SHA),
        embedder: missingArm64,
      },
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl: envMissingArm.execImpl,
          fetchImpl: envMissingArm.fetchImpl,
          log: () => {},
        }),
      /missing required platform 'linux\/arm64'/
    );
    assert.equal(envMissingArm.promotedCalls.length, 0);

    const singlePlatform = JSON.stringify({
      os: "linux",
      architecture: "amd64",
      config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } },
    });
    const envSingle = makeMockEnv({
      candidateMetadataJson: {
        web: makeImageMetadataJson("0.4.0", SHA),
        api: makeImageMetadataJson("0.4.0", SHA),
        embedder: singlePlatform,
      },
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl: envSingle.execImpl,
          fetchImpl: envSingle.fetchImpl,
          log: () => {},
        }),
      /single-platform manifest/
    );
    assert.equal(envSingle.promotedCalls.length, 0);
  });

  test("rejects candidate image with missing os/architecture, mismatched architecture, or mismatched arm64 revision before promoting", async () => {
    const spoofedPlatform = JSON.stringify({
      "linux/amd64": {
        os: "linux",
        architecture: "amd64",
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } },
      },
      "linux/arm64": {
        os: "linux",
        architecture: "amd64",
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } },
      },
    });
    const envSpoofed = makeMockEnv({
      candidateMetadataJson: {
        web: makeImageMetadataJson("0.4.0", SHA),
        api: makeImageMetadataJson("0.4.0", SHA),
        embedder: spoofedPlatform,
      },
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl: envSpoofed.execImpl,
          fetchImpl: envSpoofed.fetchImpl,
          log: () => {},
        }),
      /mismatched os\/architecture 'linux\/amd64'/
    );
    assert.equal(envSpoofed.promotedCalls.length, 0);

    // Missing os/architecture fields on linux/arm64 fails closed before promoting any tag.
    const missingOsArch = JSON.stringify({
      "linux/amd64": {
        os: "linux",
        architecture: "amd64",
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } },
      },
      "linux/arm64": {
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } },
      },
    });
    const envMissingOsArch = makeMockEnv({
      candidateMetadataJson: {
        web: makeImageMetadataJson("0.4.0", SHA),
        api: makeImageMetadataJson("0.4.0", SHA),
        embedder: missingOsArch,
      },
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl: envMissingOsArch.execImpl,
          fetchImpl: envMissingOsArch.fetchImpl,
          log: () => {},
        }),
      /missing required os\/architecture metadata/
    );
    assert.equal(envMissingOsArch.promotedCalls.length, 0);

    // Mismatched OCI revision on linux/arm64 fails closed before promoting any tag.
    const mismatchedArmRev = JSON.stringify({
      "linux/amd64": {
        os: "linux",
        architecture: "amd64",
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } },
      },
      "linux/arm64": {
        os: "linux",
        architecture: "arm64",
        config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": OTHER_SHA } },
      },
    });
    const envBadRev = makeMockEnv({
      candidateMetadataJson: {
        web: makeImageMetadataJson("0.4.0", SHA),
        api: makeImageMetadataJson("0.4.0", SHA),
        embedder: mismatchedArmRev,
      },
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl: envBadRev.execImpl,
          fetchImpl: envBadRev.fetchImpl,
          log: () => {},
        }),
      /reports org\.opencontainers\.image\.revision/
    );
    assert.equal(envBadRev.promotedCalls.length, 0);
  });

  test("fails closed on transient registry error during exact-tag inspection", async () => {
    const { execImpl, fetchImpl, promotedCalls } = makeMockEnv({
      inspectErrors: {
        "ghcr.io/naveenkharwar/ink-api:0.4.0": "ERROR: 503 Service Unavailable",
      },
    });

    await assert.rejects(
      () =>
        verifyAndPromoteRelease({
          repo: REPO,
          token: "test-token",
          sha: SHA,
          version: "0.4.0",
          minor: "0.4",
          apiUrl: API_BASE,
          execImpl,
          fetchImpl,
          log: () => {},
        }),
      /503 Service Unavailable/
    );
    assert.equal(promotedCalls.length, 0);
  });
});

describe("verify-embedder-evidence.mjs", () => {
  const EMBEDDER_WF_ID = 393639912;
  const EMBEDDER_WF_URL = `${API_BASE}/repos/${REPO}/actions/workflows/embedder.yml`;
  const EMBEDDER_RUNS_URL = `${API_BASE}/repos/${REPO}/actions/workflows/${EMBEDDER_WF_ID}/runs?branch=main&per_page=100`;
  const MAIN_REF_URL = `${API_BASE}/repos/${REPO}/git/ref/heads/main`;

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

  function updateOriginMain(dir, sha = null) {
    const target = sha ?? git(dir, "rev-parse", "main");
    git(dir, "update-ref", "refs/remotes/origin/main", target);
    return target;
  }

  function initEmbedderRepo() {
    const dir = makeTempDir("ink-embedder-ev-");
    git(dir, "init", "-q", "-b", "main");
    git(dir, "config", "user.name", "Test Maintainer");
    git(dir, "config", "user.email", "maintainer@example.invalid");
    writeRepoFile(dir, ".dockerignore", ".git\n.venv\n");
    writeRepoFile(dir, ".github/workflows/embedder.yml", "name: Embedder\n");
    writeRepoFile(dir, "apps/embedder/Dockerfile", "FROM python:3.11-slim@sha256:" + "a".repeat(64) + " AS base\n");
    writeRepoFile(dir, "apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n');
    writeRepoFile(dir, "apps/embedder/gemma_service.py", "def main(): pass\n");
    writeRepoFile(dir, "apps/embedder/gemma-configuration.json", "{}\n");
    writeRepoFile(dir, "apps/embedder/gemma-checksums.json", "{}\n");
    writeRepoFile(dir, "apps/embedder/test_gemma.py", "def test_gemma(): pass\n");
    writeRepoFile(dir, "apps/embedder/test_gemma_service.py", "def test_service(): pass\n");
    writeRepoFile(dir, "apps/embedder/test_gemma_model.py", "def test_model(): pass\n");
    writeRepoFile(dir, "apps/embedder/requirements-pip.txt", "pip==26.0.1\n");
    writeRepoFile(dir, "apps/embedder/requirements-ci.txt", "torch==2.14.0+cpu\n");
    writeRepoFile(dir, "apps/embedder/requirements-arm64.txt", "torch==2.14.0+cpu\n");
    writeRepoFile(dir, "apps/embedder/requirements-dev.txt", "pytest==9.2.0\n");
    writeRepoFile(dir, "apps/web/index.html", "<html></html>\n");
    writeRepoFile(dir, "version.txt", "0.15.0\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "chore: initial embedder fixture");
    const c0 = updateOriginMain(dir);
    return { dir, c0 };
  }

  function makeEmbedderRun({
    id = 7001,
    runNumber = 21,
    runAttempt = 1,
    status = "completed",
    conclusion = "success",
    sha,
    branch = "main",
    event = "push",
    workflowId = EMBEDDER_WF_ID,
    path = EMBEDDER_WORKFLOW_PATH,
    repoFullName = REPO,
    headRepoFullName = REPO,
    createdAt = "2026-12-26T03:38:40Z",
    runStartedAt = "2026-12-26T03:38:40Z",
    updatedAt = "2026-12-26T03:43:37Z",
  } = {}) {
    return {
      id,
      run_number: runNumber,
      run_attempt: runAttempt,
      status,
      conclusion,
      head_sha: sha,
      head_branch: branch,
      event,
      workflow_id: workflowId,
      path,
      repository: { full_name: repoFullName },
      head_repository: headRepoFullName === null ? null : { full_name: headRepoFullName },
      created_at: createdAt,
      run_started_at: runStartedAt,
      updated_at: updatedAt,
    };
  }

  function makeEmbedderSteps(overrides = {}) {
    return [
      { name: "Set up job", status: "completed", conclusion: "success" },
      ...REQUIRED_EMBEDDER_STEPS.map((name) => ({
        name,
        status: overrides[name]?.status ?? "completed",
        conclusion: overrides[name]?.conclusion ?? "success",
      })),
    ];
  }

  function makeEmbedderJobs({ sha, runAttempt = 1, jobOverrides = {}, stepOverrides = {} } = {}) {
    return REQUIRED_EMBEDDER_JOBS.map((spec) => {
      const base = {
        name: spec.name,
        head_sha: sha,
        head_branch: "main",
        run_attempt: runAttempt,
        status: "completed",
        conclusion: "success",
        labels: [spec.expectedLabel],
        runner_group_name: EXPECTED_RUNNER_GROUP_NAME,
        steps: makeEmbedderSteps(stepOverrides[spec.arch] ?? {}),
      };
      return { ...base, ...(jobOverrides[spec.arch] ?? {}) };
    });
  }

  function makeEmbedderWorkflowResp(overrides = {}) {
    return makeResponse({
      id: EMBEDDER_WF_ID,
      name: "Embedder",
      path: EMBEDDER_WORKFLOW_PATH,
      state: "active",
      ...overrides,
    });
  }

  function makeMainRefResp(sha) {
    return makeResponse({
      ref: "refs/heads/main",
      object: { sha, type: "commit" },
    });
  }

  test("computeEmbedderInputFingerprint is deterministic, sensitive to all embedder inputs, and rejects symlinks/submodules/missing files", () => {
    const { dir, c0 } = initEmbedderRepo();
    const fp0 = computeEmbedderInputFingerprint(c0, { cwd: dir });

    // Unrelated web change preserves fingerprint.
    writeRepoFile(dir, "apps/web/index.html", "<html><body>v2</body></html>\n");
    git(dir, "commit", "-q", "-am", "feat(web): tweak page");
    const cWeb = git(dir, "rev-parse", "HEAD");
    assert.equal(computeEmbedderInputFingerprint(cWeb, { cwd: dir }).fingerprint, fp0.fingerprint);

    // Every tracked input path alters the fingerprint.
    const mutations = [
      ["apps/embedder/Dockerfile", "FROM python:3.11-slim@sha256:" + "b".repeat(64) + " AS base\n"],
      ["apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n# tweak\n'],
      ["apps/embedder/test_gemma_model.py", "def test_model(): assert True\n"],
      ["apps/embedder/requirements-pip.txt", "pip==26.0.2\n"],
      ["apps/embedder/requirements-arm64.txt", "torch==2.14.1+cpu\n"],
      ["apps/embedder/Dockerfile.dockerignore", "*.tmp\n"],
      [".dockerignore", ".git\n.venv\n*.log\n"],
      [".github/workflows/embedder.yml", "name: Embedder\n# updated\n"],
    ];
    let prevFp = fp0.fingerprint;
    for (const [rel, content] of mutations) {
      writeRepoFile(dir, rel, content);
      git(dir, "add", rel);
      git(dir, "commit", "-q", "-m", `chore: change ${rel}`);
      const cNext = git(dir, "rev-parse", "HEAD");
      const nextFp = computeEmbedderInputFingerprint(cNext, { cwd: dir }).fingerprint;
      assert.notEqual(nextFp, prevFp, `Expected fingerprint change for ${rel}`);
      prevFp = nextFp;
    }

    // Symlink inside apps/embedder fails closed.
    symlinkSync("../../version.txt", join(dir, "apps/embedder/link.py"));
    git(dir, "add", "apps/embedder/link.py");
    git(dir, "commit", "-q", "-m", "chore: add symlink");
    const cSymlink = git(dir, "rev-parse", "HEAD");
    assert.throws(() => computeEmbedderInputFingerprint(cSymlink, { cwd: dir }), /Unsupported Git object.*120000/);

    // Reset before symlink and test gitlink/submodule rejection.
    git(dir, "reset", "--hard", "-q", "HEAD~1");
    git(dir, "update-index", "--add", "--cacheinfo", `160000,${"c".repeat(40)},apps/embedder/submod`);
    git(dir, "commit", "-q", "-m", "chore: add gitlink");
    const cSubmod = git(dir, "rev-parse", "HEAD");
    assert.throws(() => computeEmbedderInputFingerprint(cSubmod, { cwd: dir }), /Unsupported Git object.*160000/);

    // Reset and test missing required test_gemma_model.py rejection.
    git(dir, "reset", "--hard", "-q", "HEAD~1");
    git(dir, "rm", "-q", "apps/embedder/test_gemma_model.py");
    git(dir, "commit", "-q", "-m", "chore: remove test_gemma_model");
    const cMissing = git(dir, "rev-parse", "HEAD");
    assert.throws(
      () => computeEmbedderInputFingerprint(cMissing, { cwd: dir }),
      /Missing required embedder input 'apps\/embedder\/test_gemma_model\.py'/
    );
  });

  test("resolves contiguous unchanged-input window across merges, reverts, multi-commit pushes, and bounded forward recovery", () => {
    const { dir, c0 } = initEmbedderRepo();

    // Non-embedder merge commit on main stays inside C0's window.
    git(dir, "checkout", "-q", "-b", "feature/web-only");
    writeRepoFile(dir, "apps/web/index.html", "<html>web</html>\n");
    git(dir, "commit", "-q", "-am", "feat(web): branch edit");
    git(dir, "checkout", "-q", "main");
    git(dir, "merge", "-q", "--no-ff", "feature/web-only", "-m", "Merge web-only");
    const cMergeWeb = git(dir, "rev-parse", "HEAD");

    // Merge commit changing embedder starts a new window.
    git(dir, "checkout", "-q", "-b", "feature/embedder-change");
    writeRepoFile(dir, "apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n# v2\n');
    git(dir, "commit", "-q", "-am", "fix(embedder): update server");
    git(dir, "checkout", "-q", "main");
    git(dir, "merge", "-q", "--no-ff", "feature/embedder-change", "-m", "Merge embedder change");
    const cEmbedMerge = git(dir, "rev-parse", "HEAD");

    // Revert back to original embedder inputs creates a NEW contiguous window excluding c0 and cMergeWeb.
    writeRepoFile(dir, "apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n');
    git(dir, "commit", "-q", "-am", "revert: restore original embedder");
    const cRevert = git(dir, "rev-parse", "HEAD");

    // Release commit on reverted inputs.
    writeRepoFile(dir, "version.txt", "0.16.0\n");
    git(dir, "commit", "-q", "-am", "chore(main): release 0.16.0");
    const cRelease = git(dir, "rev-parse", "HEAD");

    // Non-embedder commit after release (eligible for bounded forward workflow_dispatch recovery).
    writeRepoFile(dir, "apps/web/index.html", "<html>post-release</html>\n");
    git(dir, "commit", "-q", "-am", "docs: post-release note");
    const cForwardSame = git(dir, "rev-parse", "HEAD");

    // Later embedder-changing commit after release MUST NOT enter cRelease's window.
    writeRepoFile(dir, "apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n# v3\n');
    git(dir, "commit", "-q", "-am", "fix(embedder): v3");
    const cForwardChanged = updateOriginMain(dir);

    git(dir, "checkout", "-q", "--detach", cRelease);
    const win = resolveUnchangedEmbedderWindow({ sha: cRelease, cwd: dir });

    assert.equal(win.introducingCommit, cRevert);
    assert.equal(win.forwardEndCommit, cForwardSame);
    assert.ok(win.windowCommits.has(cRevert));
    assert.ok(win.windowCommits.has(cRelease));
    assert.ok(win.windowCommits.has(cForwardSame));
    // Must exclude pre-revert commits (same fingerprint!) and post-change commit.
    assert.equal(win.windowCommits.has(c0), false);
    assert.equal(win.windowCommits.has(cMergeWeb), false);
    assert.equal(win.windowCommits.has(cEmbedMerge), false);
    assert.equal(win.windowCommits.has(cForwardChanged), false);

    // Also confirm cMergeWeb's window includes c0 (non-embedder merge did not split window).
    git(dir, "checkout", "-q", "--detach", cMergeWeb);
    const webWin = resolveUnchangedEmbedderWindow({ sha: cMergeWeb, cwd: dir });
    assert.equal(webWin.introducingCommit, c0);
    assert.ok(webWin.windowCommits.has(c0));
    assert.ok(webWin.windowCommits.has(cMergeWeb));
    assert.equal(webWin.windowCommits.has(cEmbedMerge), false);
  });

  test("verifyMainBranchRef requires exact match, refreshes stale local ref when supplied, and fails closed otherwise", async () => {
    const { dir, c0 } = initEmbedderRepo();
    writeRepoFile(dir, "apps/web/index.html", "<html>v2</html>\n");
    git(dir, "commit", "-q", "-am", "feat(web): advance main");
    const c1 = git(dir, "rev-parse", "HEAD");
    // Leave refs/remotes/origin/main pointing at stale c0.

    const exact = await verifyMainBranchRef({
      repo: REPO,
      token: "test-token",
      apiUrl: API_BASE,
      cwd: dir,
      fetchImpl: makeRouter({ [MAIN_REF_URL]: makeMainRefResp(c0) }),
    });
    assert.equal(exact.localMainSha, c0);
    assert.equal(exact.refreshed, false);

    // Without refresh callback, stale local origin/main fails closed.
    await assert.rejects(
      () =>
        verifyMainBranchRef({
          repo: REPO,
          token: "test-token",
          apiUrl: API_BASE,
          cwd: dir,
          fetchImpl: makeRouter({ [MAIN_REF_URL]: makeMainRefResp(c1) }),
        }),
      /does not match authoritative GitHub 'main'/
    );

    // With refresh callback updating refs/remotes/origin/main to c1, verification succeeds.
    let refreshCalls = 0;
    const refreshed = await verifyMainBranchRef({
      repo: REPO,
      token: "test-token",
      apiUrl: API_BASE,
      cwd: dir,
      fetchImpl: makeRouter({ [MAIN_REF_URL]: makeMainRefResp(c1) }),
      refreshMainRefImpl: () => {
        refreshCalls += 1;
        updateOriginMain(dir, c1);
      },
    });
    assert.equal(refreshCalls, 1);
    assert.equal(refreshed.localMainSha, c1);
    assert.equal(refreshed.refreshed, true);

    // If remote still does not match even after refresh, fail closed with MAIN_REF_ADVANCED.
    const remoteOther = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    await assert.rejects(
      () =>
        verifyMainBranchRef({
          repo: REPO,
          token: "test-token",
          apiUrl: API_BASE,
          cwd: dir,
          fetchImpl: makeRouter({ [MAIN_REF_URL]: makeMainRefResp(remoteOther) }),
          refreshMainRefImpl: () => {},
        }),
      /Refusing to verify against an outdated evidence window/
    );
  });

  test("reuses valid historical main push evidence when embedder inputs are unchanged, and accepts workflow_dispatch recovery", async () => {
    const { dir, c0 } = initEmbedderRepo();
    writeRepoFile(dir, "version.txt", "0.16.0\n");
    git(dir, "commit", "-q", "-am", "chore(main): release 0.16.0");
    const cRelease = updateOriginMain(dir);

    // 1. Reused historical push run on c0.
    const histRun = makeEmbedderRun({ id: 7101, runNumber: 21, sha: c0, event: "push" });
    const reusedRes = await verifyEmbedderEvidence({
      repo: REPO,
      token: "test-token",
      sha: cRelease,
      apiUrl: API_BASE,
      cwd: dir,
      noWait: true,
      fetchImpl: makeRouter({
        [MAIN_REF_URL]: makeMainRefResp(cRelease),
        [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
        [EMBEDDER_RUNS_URL]: makeResponse({ total_count: 1, workflow_runs: [histRun] }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${histRun.id}/attempts/1/jobs?per_page=100`]: makeResponse({
          total_count: 2,
          jobs: makeEmbedderJobs({ sha: c0 }),
        }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${histRun.id}`]: makeResponse(histRun),
      }),
      log: () => {},
    });
    assert.equal(reusedRes.state, "passed");
    assert.equal(reusedRes.reused, true);
    assert.equal(reusedRes.run.id, 7101);

    // 2. workflow_dispatch recovery on cRelease after an earlier failure finished before dispatch started.
    const oldFail = makeEmbedderRun({
      id: 7101,
      runNumber: 21,
      sha: c0,
      event: "push",
      conclusion: "failure",
      createdAt: "2026-12-26T03:00:00Z",
      runStartedAt: "2026-12-26T03:00:00Z",
      updatedAt: "2026-12-26T03:05:00Z",
    });
    const dispatchPass = makeEmbedderRun({
      id: 7102,
      runNumber: 22,
      sha: cRelease,
      event: "workflow_dispatch",
      conclusion: "success",
      createdAt: "2026-12-26T03:10:00Z",
      runStartedAt: "2026-12-26T03:10:00Z",
      updatedAt: "2026-12-26T03:15:00Z",
    });
    const dispatchRes = await verifyEmbedderEvidence({
      repo: REPO,
      token: "test-token",
      sha: cRelease,
      apiUrl: API_BASE,
      cwd: dir,
      noWait: true,
      fetchImpl: makeRouter({
        [MAIN_REF_URL]: makeMainRefResp(cRelease),
        [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
        [EMBEDDER_RUNS_URL]: makeResponse({ total_count: 2, workflow_runs: [dispatchPass, oldFail] }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${dispatchPass.id}/attempts/1/jobs?per_page=100`]: makeResponse({
          total_count: 2,
          jobs: makeEmbedderJobs({ sha: cRelease }),
        }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${dispatchPass.id}`]: makeResponse(dispatchPass),
      }),
      log: () => {},
    });
    assert.equal(dispatchRes.state, "passed");
    assert.equal(dispatchRes.reused, false);
    assert.equal(dispatchRes.run.id, 7102);
  });

  test("blocks promotion when embedder inputs changed or reverted without passing evidence inside the new window", async () => {
    const { dir, c0 } = initEmbedderRepo();
    writeRepoFile(dir, "apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n# changed\n');
    git(dir, "commit", "-q", "-am", "fix(embedder): change");
    writeRepoFile(dir, "apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n');
    git(dir, "commit", "-q", "-am", "revert: back to initial");
    writeRepoFile(dir, "version.txt", "0.16.0\n");
    git(dir, "commit", "-q", "-am", "chore(main): release 0.16.0");
    const cRelease = updateOriginMain(dir);

    // Only c0 (before the change+revert) has a passing run -> must NOT be reused!
    const preRevertRun = makeEmbedderRun({ id: 7201, sha: c0 });
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: cRelease,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(cRelease),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: makeResponse({ total_count: 1, workflow_runs: [preRevertRun] }),
          }),
          log: () => {},
        }),
      /No matching Embedder workflow run found/
    );
  });

  test("rejects untrusted runs (PR event, fork, wrong branch, wrong workflow/path, inactive workflow)", async () => {
    const { dir, c0 } = initEmbedderRepo();
    const badRuns = [
      makeEmbedderRun({ id: 7301, sha: c0, event: "pull_request" }),
      makeEmbedderRun({ id: 7302, sha: c0, branch: "feature/embedder" }),
      makeEmbedderRun({ id: 7303, sha: c0, repoFullName: "OtherOwner/Ink" }),
      makeEmbedderRun({ id: 7304, sha: c0, headRepoFullName: "Attacker/Ink" }),
      makeEmbedderRun({ id: 7305, sha: c0, headRepoFullName: null }),
      makeEmbedderRun({ id: 7306, sha: c0, workflowId: 999999 }),
      makeEmbedderRun({ id: 7307, sha: c0, path: ".github/workflows/fake.yml" }),
      makeEmbedderRun({ id: 7308, sha: c0, path: "" }),
    ];

    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(c0),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: makeResponse({ total_count: badRuns.length, workflow_runs: badRuns }),
          }),
          log: () => {},
        }),
      /No matching Embedder workflow run found/
    );

    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(c0),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp({ state: "disabled_manually" }),
          }),
          log: () => {},
        }),
      /Workflow identity mismatch/
    );
  });

  test("rejects newer conflicting evidence including reruns of older runs and overlapping failures", () => {
    // Case 1: Newer run_number failed blocks older pass.
    const olderPass = makeEmbedderRun({
      id: 7401,
      runNumber: 20,
      sha: SHA,
      conclusion: "success",
      createdAt: "2026-12-26T03:00:00Z",
      runStartedAt: "2026-12-26T03:00:00Z",
      updatedAt: "2026-12-26T03:05:00Z",
    });
    const newerFail = makeEmbedderRun({
      id: 7402,
      runNumber: 21,
      sha: SHA,
      conclusion: "cancelled",
      createdAt: "2026-12-26T03:10:00Z",
      runStartedAt: "2026-12-26T03:10:00Z",
      updatedAt: "2026-12-26T03:12:00Z",
    });
    const newerFailEval = evaluateEmbedderRuns([olderPass, newerFail]);
    assert.equal(newerFailEval.state, "failed");
    assert.match(newerFailEval.reason, /workflow_dispatch run on 'main'/);

    // Case 2: Older run_number re-run at a later run_started_at failed blocks newer run_number that passed earlier.
    const rerunOldFailed = makeEmbedderRun({
      id: 7401,
      runNumber: 20,
      runAttempt: 2,
      sha: SHA,
      conclusion: "failure",
      createdAt: "2026-12-26T03:00:00Z",
      runStartedAt: "2026-12-26T03:20:00Z",
      updatedAt: "2026-12-26T03:24:00Z",
    });
    const midPass = makeEmbedderRun({
      id: 7402,
      runNumber: 21,
      sha: SHA,
      conclusion: "success",
      createdAt: "2026-12-26T03:10:00Z",
      runStartedAt: "2026-12-26T03:10:00Z",
      updatedAt: "2026-12-26T03:15:00Z",
    });
    assert.equal(evaluateEmbedderRuns([rerunOldFailed, midPass]).state, "failed");

    // Case 2b: Higher-numbered run cancelled earlier than older run's successful rerun still blocks and directs workflow_dispatch.
    const olderRerunPass = makeEmbedderRun({
      id: 7401,
      runNumber: 20,
      runAttempt: 2,
      sha: SHA,
      conclusion: "success",
      createdAt: "2026-12-26T03:00:00Z",
      runStartedAt: "2026-12-26T03:25:00Z",
      updatedAt: "2026-12-26T03:30:00Z",
    });
    const higherCancelled = makeEmbedderRun({
      id: 7402,
      runNumber: 21,
      sha: SHA,
      conclusion: "cancelled",
      createdAt: "2026-12-26T03:10:00Z",
      runStartedAt: "2026-12-26T03:10:00Z",
      updatedAt: "2026-12-26T03:12:00Z",
    });
    const higherCancelEval = evaluateEmbedderRuns([olderRerunPass, higherCancelled]);
    assert.equal(higherCancelEval.state, "failed");
    assert.match(higherCancelEval.reason, /blocks reusing older run 7401.*workflow_dispatch run on 'main'/);

    // Case 3: Overlapping earlier run finished failure AFTER newer run started.
    const slowFail = makeEmbedderRun({
      id: 7401,
      runNumber: 20,
      sha: SHA,
      conclusion: "failure",
      createdAt: "2026-12-26T03:00:00Z",
      runStartedAt: "2026-12-26T03:00:00Z",
      updatedAt: "2026-12-26T03:15:00Z",
    });
    const fastPass = makeEmbedderRun({
      id: 7402,
      runNumber: 21,
      sha: SHA,
      conclusion: "success",
      createdAt: "2026-12-26T03:01:00Z",
      runStartedAt: "2026-12-26T03:01:00Z",
      updatedAt: "2026-12-26T03:06:00Z",
    });
    const overlapEval = evaluateEmbedderRuns([slowFail, fastPass]);
    assert.equal(overlapEval.state, "failed");
    assert.match(overlapEval.reason, /Conflicting Embedder run 7401.*workflow_dispatch run on 'main'/);

    // Case 4: Active in-flight run blocks reusing older pass.
    const inFlight = makeEmbedderRun({ id: 7403, runNumber: 22, sha: SHA, status: "in_progress", conclusion: null });
    assert.equal(evaluateEmbedderRuns([olderPass, inFlight]).state, "pending");
  });

  test("rejects missing architecture, spoofed runner labels, skipped steps, and incomplete partial reruns, while accepting verified attempt 2", () => {
    const run = makeEmbedderRun({ id: 7501, runAttempt: 2, sha: SHA });

    // Valid verified attempt 2 (carried-forward amd64 + rerun arm64 both run_attempt=2 with full labels/steps).
    assert.equal(evaluateEmbedderAttemptJobs(makeEmbedderJobs({ sha: SHA, runAttempt: 2 }), { run }).state, "passed");

    // Missing ARM64 architecture.
    const onlyAmd64 = makeEmbedderJobs({ sha: SHA, runAttempt: 2 }).filter((j) => j.name.includes("amd64"));
    const missingArm = evaluateEmbedderAttemptJobs(onlyAmd64, { run });
    assert.equal(missingArm.state, "failed");
    assert.match(missingArm.reason, /embedder-tests \(arm64\).*missing/);

    // Stale run_attempt=1 on carried-forward job fails closed (forces complete rerun).
    const staleAttempt = evaluateEmbedderAttemptJobs(
      makeEmbedderJobs({ sha: SHA, runAttempt: 2, jobOverrides: { amd64: { run_attempt: 1 } } }),
      { run }
    );
    assert.equal(staleAttempt.state, "failed");
    assert.match(staleAttempt.reason, /Complete rerun required/);

    // Spoofed labels on ARM64 job (ran on ubuntu-24.04 instead of ubuntu-24.04-arm).
    const spoofedArch = evaluateEmbedderAttemptJobs(
      makeEmbedderJobs({ sha: SHA, runAttempt: 2, jobOverrides: { arm64: { labels: ["ubuntu-24.04"] } } }),
      { run }
    );
    assert.equal(spoofedArch.state, "failed");
    assert.match(spoofedArch.reason, /expected 'ubuntu-24\.04-arm'/);

    // Self-hosted runner rejected.
    const selfHosted = evaluateEmbedderAttemptJobs(
      makeEmbedderJobs({ sha: SHA, runAttempt: 2, jobOverrides: { amd64: { labels: ["self-hosted", "ubuntu-24.04"] } } }),
      { run }
    );
    assert.equal(selfHosted.state, "failed");
    assert.match(selfHosted.reason, /untrusted self-hosted runner/);

    // Wrong runner_group_name rejected.
    const badGroup = evaluateEmbedderAttemptJobs(
      makeEmbedderJobs({ sha: SHA, runAttempt: 2, jobOverrides: { arm64: { runner_group_name: "Custom" } } }),
      { run }
    );
    assert.equal(badGroup.state, "failed");
    assert.match(badGroup.reason, /runner_group_name/);

    // Skipped mandatory test step rejected.
    const skippedStep = evaluateEmbedderAttemptJobs(
      makeEmbedderJobs({
        sha: SHA,
        runAttempt: 2,
        stepOverrides: { arm64: { "Run the tests in the image": { status: "completed", conclusion: "skipped" } } },
      }),
      { run }
    );
    assert.equal(skippedStep.state, "failed");
    assert.match(skippedStep.reason, /Mandatory Embedder step 'Run the tests in the image' in 'embedder-tests \(arm64\)' did not succeed/);

    // Incomplete partial rerun missing steps array on carried-forward job fails closed.
    const missingSteps = evaluateEmbedderAttemptJobs(
      makeEmbedderJobs({ sha: SHA, runAttempt: 2, jobOverrides: { amd64: { steps: [] } } }),
      { run }
    );
    assert.equal(missingSteps.state, "failed");
    assert.match(missingSteps.reason, /has no step details/);
  });

  test("rejects release commit outside main first-parent history and enforces unambiguous canonical path/mode serialization", () => {
    const { dir, c0 } = initEmbedderRepo();
    git(dir, "checkout", "-q", "-b", "feature/side-branch");
    writeRepoFile(dir, "version.txt", "0.16.0\n");
    git(dir, "commit", "-q", "-am", "chore: side branch release");
    const cSide = git(dir, "rev-parse", "HEAD");

    assert.throws(
      () => resolveUnchangedEmbedderWindow({ sha: cSide, cwd: dir }),
      /is not on 'refs\/remotes\/origin\/main' first-parent history/
    );

    // Canonical serialization distinguishes ambiguous delimiter pairs (colons, spaces, tabs) and mode flips (100644 vs 100755).
    git(dir, "checkout", "-q", "main");
    writeRepoFile(dir, "apps/embedder/a:b.py", "x = 1\n");
    git(dir, "add", "apps/embedder/a:b.py");
    git(dir, "commit", "-q", "-m", "chore: colon filename");
    const cColon = git(dir, "rev-parse", "HEAD");
    const fpColon = computeEmbedderInputFingerprint(cColon, { cwd: dir }).fingerprint;
    const fpBase = computeEmbedderInputFingerprint(c0, { cwd: dir }).fingerprint;
    assert.notEqual(fpColon, fpBase);

    // Mode flip 100644 -> 100755 on identical content changes fingerprint.
    chmodSync(join(dir, "apps/embedder/a:b.py"), 0o755);
    git(dir, "add", "apps/embedder/a:b.py");
    git(dir, "commit", "-q", "-m", "chore: make executable");
    const cExec = git(dir, "rev-parse", "HEAD");
    const fpExec = computeEmbedderInputFingerprint(cExec, { cwd: dir }).fingerprint;
    assert.notEqual(fpExec, fpColon);

    // Ambiguous space vs tab filenames with identical content produce distinct fingerprints.
    git(dir, "reset", "--hard", "-q", c0);
    writeRepoFile(dir, "apps/embedder/a b.py", "same = 1\n");
    git(dir, "add", "apps/embedder/a b.py");
    git(dir, "commit", "-q", "-m", "chore: space filename");
    const fpSpace = computeEmbedderInputFingerprint(git(dir, "rev-parse", "HEAD"), { cwd: dir }).fingerprint;

    git(dir, "reset", "--hard", "-q", c0);
    writeRepoFile(dir, "apps/embedder/a\tb.py", "same = 1\n");
    git(dir, "add", "apps/embedder/a\tb.py");
    git(dir, "commit", "-q", "-m", "chore: tab filename");
    const fpTab = computeEmbedderInputFingerprint(git(dir, "rev-parse", "HEAD"), { cwd: dir }).fingerprint;
    assert.notEqual(fpSpace, fpTab);
  });

  test("caps long unchanged backward history without deadlocking and allows workflow_dispatch recovery", async () => {
    const { dir } = initEmbedderRepo();
    for (let i = 1; i <= 4; i += 1) {
      writeRepoFile(dir, "apps/web/index.html", `<html>v${i}</html>\n`);
      git(dir, "commit", "-q", "-am", `feat(web): change ${i}`);
    }
    const cRelease = updateOriginMain(dir);

    const win = resolveUnchangedEmbedderWindow({ sha: cRelease, cwd: dir, maxWindowCommits: 2 });
    assert.equal(win.backwardBounded, true);
    assert.equal(win.windowCommits.size, 3); // cRelease + 2 backward commits

    const dispatchRun = makeEmbedderRun({ id: 7551, sha: cRelease, event: "workflow_dispatch" });
    const res = await verifyEmbedderEvidence({
      repo: REPO,
      token: "test-token",
      sha: cRelease,
      apiUrl: API_BASE,
      cwd: dir,
      noWait: true,
      maxWindowCommits: 2,
      fetchImpl: makeRouter({
        [MAIN_REF_URL]: makeMainRefResp(cRelease),
        [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
        [EMBEDDER_RUNS_URL]: makeResponse({ total_count: 1, workflow_runs: [dispatchRun] }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${dispatchRun.id}/attempts/1/jobs?per_page=100`]: makeResponse({
          total_count: 2,
          jobs: makeEmbedderJobs({ sha: cRelease }),
        }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${dispatchRun.id}`]: makeResponse(dispatchRun),
      }),
      log: () => {},
    });
    assert.equal(res.state, "passed");
    assert.equal(res.backwardBounded, true);
  });

  test("fails closed when git ls-tree execution fails on backward or forward neighbor commits", () => {
    const { dir, c0 } = initEmbedderRepo();
    writeRepoFile(dir, "apps/web/index.html", "<html>release</html>\n");
    git(dir, "commit", "-q", "-am", "chore(main): release");
    const cRelease = git(dir, "rev-parse", "HEAD");
    writeRepoFile(dir, "apps/web/index.html", "<html>forward</html>\n");
    git(dir, "commit", "-q", "-am", "docs: forward");
    updateOriginMain(dir);
    git(dir, "checkout", "-q", "--detach", cRelease);

    const realGit = (args, cwd) => {
      try {
        return { ok: true, stdout: execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), stderr: "" };
      } catch (err) {
        return { ok: false, stdout: String(err.stdout ?? ""), stderr: String(err.stderr ?? err.message ?? "") };
      }
    };

    // Fail on backward neighbor c0.
    assert.throws(
      () =>
        resolveUnchangedEmbedderWindow({
          sha: cRelease,
          cwd: dir,
          gitExec: (args, cwd) => {
            if (args[0] === "ls-tree" && args.includes(c0)) {
              return { ok: false, stdout: "", stderr: "fatal: corrupt object" };
            }
            return realGit(args, cwd);
          },
        }),
      /Failed to inspect embedder inputs.*corrupt object/
    );

    // Fail on forward neighbor cForward.
    const cForward = git(dir, "rev-parse", "refs/remotes/origin/main");
    assert.throws(
      () =>
        resolveUnchangedEmbedderWindow({
          sha: cRelease,
          cwd: dir,
          gitExec: (args, cwd) => {
            if (args[0] === "ls-tree" && args.includes(cForward)) {
              return { ok: false, stdout: "", stderr: "fatal: missing blob" };
            }
            return realGit(args, cwd);
          },
        }),
      /Failed to inspect embedder inputs.*missing blob/
    );
  });

  test("supports multi-commit push reuse and bounded forward recovery while rejecting forward recovery after an embedder change", async () => {
    const { dir } = initEmbedderRepo();
    // C1 changes embedder, C2 is pushed head (embedder.yml runs on C2), C3 is release commit.
    writeRepoFile(dir, "apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n# multi-commit\n');
    git(dir, "commit", "-q", "-am", "fix(embedder): update model helper");
    writeRepoFile(dir, "apps/web/index.html", "<html>c2</html>\n");
    git(dir, "commit", "-q", "-am", "feat(web): pair with embedder");
    const c2 = git(dir, "rev-parse", "HEAD");
    writeRepoFile(dir, "version.txt", "0.17.0\n");
    git(dir, "commit", "-q", "-am", "chore(main): release 0.17.0");
    const c3 = git(dir, "rev-parse", "HEAD");
    writeRepoFile(dir, "apps/web/index.html", "<html>c4-same</html>\n");
    git(dir, "commit", "-q", "-am", "docs: forward unchanged");
    const c4ForwardSame = git(dir, "rev-parse", "HEAD");
    writeRepoFile(dir, "apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n# changed-later\n');
    git(dir, "commit", "-q", "-am", "fix(embedder): later change");
    const c5ForwardChanged = updateOriginMain(dir);

    git(dir, "checkout", "-q", "--detach", c3);

    // 1. Multi-commit push run on C2 authorizes C3.
    const c2Run = makeEmbedderRun({ id: 7561, sha: c2, event: "push" });
    const multiRes = await verifyEmbedderEvidence({
      repo: REPO,
      token: "test-token",
      sha: c3,
      apiUrl: API_BASE,
      cwd: dir,
      noWait: true,
      fetchImpl: makeRouter({
        [MAIN_REF_URL]: makeMainRefResp(c5ForwardChanged),
        [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
        [EMBEDDER_RUNS_URL]: makeResponse({ total_count: 1, workflow_runs: [c2Run] }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${c2Run.id}/attempts/1/jobs?per_page=100`]: makeResponse({
          total_count: 2,
          jobs: makeEmbedderJobs({ sha: c2 }),
        }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${c2Run.id}`]: makeResponse(c2Run),
      }),
      log: () => {},
    });
    assert.equal(multiRes.state, "passed");
    assert.equal(multiRes.reused, true);

    // 2. Bounded forward workflow_dispatch on C4 (unchanged inputs) authorizes C3.
    const c4Run = makeEmbedderRun({ id: 7562, sha: c4ForwardSame, event: "workflow_dispatch" });
    const forwardRes = await verifyEmbedderEvidence({
      repo: REPO,
      token: "test-token",
      sha: c3,
      apiUrl: API_BASE,
      cwd: dir,
      noWait: true,
      fetchImpl: makeRouter({
        [MAIN_REF_URL]: makeMainRefResp(c5ForwardChanged),
        [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
        [EMBEDDER_RUNS_URL]: makeResponse({ total_count: 1, workflow_runs: [c4Run] }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${c4Run.id}/attempts/1/jobs?per_page=100`]: makeResponse({
          total_count: 2,
          jobs: makeEmbedderJobs({ sha: c4ForwardSame }),
        }),
        [`${API_BASE}/repos/${REPO}/actions/runs/${c4Run.id}`]: makeResponse(c4Run),
      }),
      log: () => {},
    });
    assert.equal(forwardRes.state, "passed");

    // 3. workflow_dispatch on C5 (after embedder changed) MUST NOT authorize C3.
    const c5Run = makeEmbedderRun({ id: 7563, sha: c5ForwardChanged, event: "workflow_dispatch" });
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c3,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(c5ForwardChanged),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: makeResponse({ total_count: 1, workflow_runs: [c5Run] }),
          }),
          log: () => {},
        }),
      /No matching Embedder workflow run found/
    );
  });

  test("partitions >1,000 retained runs by created timestamp across >25 unchanged commits, detects conflicts, and fails closed on horizon/budget/second overflow", async () => {
    const { dir, c0 } = initEmbedderRepo();
    // Create 30 unchanged commits (>25) to prove date-range partitioning has no commit-window cap.
    for (let i = 1; i <= 30; i += 1) {
      writeRepoFile(dir, "apps/web/index.html", `<html>unchanged-${i}</html>\n`);
      git(dir, "commit", "-q", "-am", `feat(web): change ${i}`);
    }
    const cRelease = updateOriginMain(dir);

    const wallNowMs = Date.parse("2026-12-29T10:00:00Z");

    /** Faithful mock GitHub `created` filter engine matching verified live API semantics. */
    function makeCreatedPartitionFetch({
      runs,
      mainSha,
      jobsByRunId = {},
      forceTotalCount = null,
    }) {
      const sortedAll = [...runs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);

      function matchesCreated(run, expr) {
        if (!expr) return true;
        const ts = Date.parse(run.created_at);
        if (expr.startsWith("<=")) return ts <= Date.parse(expr.slice(2));
        if (expr.startsWith("<")) return ts < Date.parse(expr.slice(1));
        if (expr.startsWith(">=")) return ts >= Date.parse(expr.slice(2));
        if (expr.startsWith(">")) return ts > Date.parse(expr.slice(1));
        if (expr.includes("..")) {
          const [startStr, endStr] = expr.split("..");
          return ts >= Date.parse(startStr) && ts <= Date.parse(endStr);
        }
        return true;
      }

      return async (urlStr) => {
        if (urlStr === MAIN_REF_URL) return makeMainRefResp(mainSha);
        if (urlStr === EMBEDDER_WF_URL) return makeEmbedderWorkflowResp();

        const runMatch = urlStr.match(/\/actions\/runs\/(\d+)$/);
        if (runMatch) {
          const id = Number(runMatch[1]);
          const found = sortedAll.find((r) => r.id === id);
          return makeResponse(found ?? {}, { status: found ? 200 : 404 });
        }

        const jobsMatch = urlStr.match(/\/actions\/runs\/(\d+)\/attempts\/\d+\/jobs/);
        if (jobsMatch) {
          const id = Number(jobsMatch[1]);
          const jobs = jobsByRunId[id] ?? [];
          return makeResponse({ total_count: jobs.length, jobs });
        }

        const parsed = new URL(urlStr);
        if (parsed.pathname === `/repos/${REPO}/actions/workflows/${EMBEDDER_WF_ID}/runs`) {
          const createdExpr = parsed.searchParams.get("created");
          const perPage = Number(parsed.searchParams.get("per_page") ?? "100");
          const page = Number(parsed.searchParams.get("page") ?? "1");
          const filtered = sortedAll.filter((r) => matchesCreated(r, createdExpr));
          const totalCount =
            typeof forceTotalCount === "function" ? forceTotalCount(createdExpr, filtered) : filtered.length;
          const start = (page - 1) * perPage;
          const pageItems = filtered.slice(start, start + perPage);
          const hasNext = start + perPage < filtered.length && page < 10;
          const headers = {};
          if (hasNext) {
            const nextUrl = new URL(urlStr);
            nextUrl.searchParams.set("page", String(page + 1));
            headers.Link = `<${nextUrl.toString()}>; rel="next"`;
          }
          return makeResponse({ total_count: totalCount, workflow_runs: pageItems }, { headers });
        }

        throw new Error(`Unexpected URL in partition mock: ${urlStr}`);
      };
    }

    // Generate 1,400 unrelated historical runs spread across 60 days so unfiltered branch=main exceeds 1,000.
    const fillerRuns = [];
    const baseMs = Date.parse("2026-10-25T00:00:00Z");
    for (let i = 0; i < 1400; i += 1) {
      const iso = new Date(baseMs + i * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
      fillerRuns.push(
        makeEmbedderRun({
          id: 10000 + i,
          runNumber: 100 + i,
          sha: OTHER_SHA,
          createdAt: iso,
          runStartedAt: iso,
          updatedAt: iso,
        })
      );
    }

    const oldFailOnC0 = makeEmbedderRun({
      id: 20001,
      runNumber: 2001,
      sha: c0,
      event: "push",
      conclusion: "failure",
      createdAt: "2026-11-01T10:00:00Z",
      runStartedAt: "2026-11-01T10:00:00Z",
      updatedAt: "2026-11-01T10:05:00Z",
    });
    const freshDispatchPass = makeEmbedderRun({
      id: 20002,
      runNumber: 2002,
      sha: cRelease,
      event: "workflow_dispatch",
      conclusion: "success",
      createdAt: "2026-12-29T09:50:00Z",
      runStartedAt: "2026-12-29T09:50:00Z",
      updatedAt: "2026-12-29T09:55:00Z",
    });

    // 1. >1,000 retained runs + 31-commit unchanged window + fresh workflow_dispatch succeeds cleanly.
    const passRes = await verifyEmbedderEvidence({
      repo: REPO,
      token: "test-token",
      sha: cRelease,
      apiUrl: API_BASE,
      cwd: dir,
      noWait: true,
      wallClockNowImpl: () => wallNowMs,
      fetchImpl: makeCreatedPartitionFetch({
        runs: [...fillerRuns, oldFailOnC0, freshDispatchPass],
        mainSha: cRelease,
        jobsByRunId: { 20002: makeEmbedderJobs({ sha: cRelease }) },
      }),
      log: () => {},
    });
    assert.equal(passRes.state, "passed");
    assert.equal(passRes.run.id, 20002);

    // 2. Detects a conflicting higher-numbered failure hidden in another time partition.
    const olderPassOnC0 = makeEmbedderRun({
      id: 20010,
      runNumber: 2010,
      sha: c0,
      event: "push",
      conclusion: "success",
      createdAt: "2026-11-01T10:00:00Z",
      runStartedAt: "2026-11-01T10:00:00Z",
      updatedAt: "2026-11-01T10:05:00Z",
    });
    const newerFailOnRelease = makeEmbedderRun({
      id: 20011,
      runNumber: 2011,
      sha: cRelease,
      event: "workflow_dispatch",
      conclusion: "failure",
      createdAt: "2026-12-29T09:50:00Z",
      runStartedAt: "2026-12-29T09:50:00Z",
      updatedAt: "2026-12-29T09:55:00Z",
    });
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: cRelease,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          wallClockNowImpl: () => wallNowMs,
          fetchImpl: makeCreatedPartitionFetch({
            runs: [...fillerRuns, olderPassOnC0, newerFailOnRelease],
            mainSha: cRelease,
          }),
          log: () => {},
        }),
      /Most recent Embedder run 20011.*concluded 'failure'/
    );

    // 3. Expands horizon from 95 days to 405 days when retained runs exist at 120 days old.
    const agedRun = makeEmbedderRun({
      id: 19999,
      runNumber: 50,
      sha: OTHER_SHA,
      createdAt: "2026-08-20T00:00:00Z",
      runStartedAt: "2026-08-20T00:00:00Z",
      updatedAt: "2026-08-20T00:05:00Z",
    });
    const expandedRes = await verifyEmbedderEvidence({
      repo: REPO,
      token: "test-token",
      sha: cRelease,
      apiUrl: API_BASE,
      cwd: dir,
      noWait: true,
      wallClockNowImpl: () => wallNowMs,
      fetchImpl: makeCreatedPartitionFetch({
        runs: [agedRun, ...fillerRuns, freshDispatchPass],
        mainSha: cRelease,
        jobsByRunId: { 20002: makeEmbedderJobs({ sha: cRelease }) },
      }),
      log: () => {},
    });
    assert.equal(expandedRes.state, "passed");

    // 4. Fails closed when runs predate the 405-day maximum retention horizon.
    const ancientRun = makeEmbedderRun({
      id: 19998,
      runNumber: 1,
      sha: OTHER_SHA,
      createdAt: "2025-01-01T00:00:00Z",
      runStartedAt: "2025-01-01T00:00:00Z",
      updatedAt: "2025-01-01T00:05:00Z",
    });
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: cRelease,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          wallClockNowImpl: () => wallNowMs,
          fetchImpl: makeCreatedPartitionFetch({
            runs: [ancientRun, ...fillerRuns, freshDispatchPass],
            mainSha: cRelease,
          }),
          log: () => {},
        }),
      /predate the 405-day partition horizon/
    );

    // 5. Fails closed when partition request budget is exceeded.
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: cRelease,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          maxPartitionRequests: 2,
          wallClockNowImpl: () => wallNowMs,
          fetchImpl: makeCreatedPartitionFetch({
            runs: [...fillerRuns, freshDispatchPass],
            mainSha: cRelease,
          }),
          log: () => {},
        }),
      /date-range partitioning exceeded safety budget \(2 slice queries\)/
    );

    // 6. Fails closed when >1,000 runs occupy a single unsplitable second.
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: cRelease,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          wallClockNowImpl: () => wallNowMs,
          fetchImpl: makeCreatedPartitionFetch({
            runs: [freshDispatchPass],
            mainSha: cRelease,
            forceTotalCount: (expr) => {
              if (expr && expr.startsWith("<")) return 0;
              if (!expr) return 1500;
              // Simulate all 1,500 runs at the exact second 2026-12-29T09:50:00Z.
              const targetMs = Date.parse("2026-12-29T09:50:00Z");
              if (expr.startsWith(">=")) return targetMs >= Date.parse(expr.slice(2)) ? 1500 : 0;
              const [s, e] = expr.split("..");
              return targetMs >= Date.parse(s) && targetMs <= Date.parse(e) ? 1500 : 0;
            },
          }),
          log: () => {},
        }),
      /Cannot partition workflow runs further: >1,000 runs share second 2026-12-29T09:50:00Z/
    );
  });

  test("catches newly started embedder run on the same main SHA during verification (both --no-wait and wait mode)", async () => {
    const { dir, c0 } = initEmbedderRepo();
    const olderPass = makeEmbedderRun({
      id: 7901,
      runNumber: 50,
      sha: c0,
      event: "push",
      conclusion: "success",
      createdAt: "2026-12-26T03:00:00Z",
      runStartedAt: "2026-12-26T03:00:00Z",
      updatedAt: "2026-12-26T03:05:00Z",
    });
    const newlyStarted = makeEmbedderRun({
      id: 7902,
      runNumber: 51,
      sha: c0,
      event: "workflow_dispatch",
      status: "in_progress",
      conclusion: null,
      createdAt: "2026-12-26T04:00:00Z",
      runStartedAt: "2026-12-26T04:00:00Z",
      updatedAt: "2026-12-26T04:00:01Z",
    });
    const newlyFailed = makeEmbedderRun({
      id: 7902,
      runNumber: 51,
      sha: c0,
      event: "workflow_dispatch",
      status: "completed",
      conclusion: "failure",
      createdAt: "2026-12-26T04:00:00Z",
      runStartedAt: "2026-12-26T04:00:00Z",
      updatedAt: "2026-12-26T04:03:00Z",
    });

    // 1. In --no-wait mode, a newly started run on the same SHA during job verification fails closed.
    let noWaitCalls = 0;
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(c0),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: () => {
              noWaitCalls += 1;
              return noWaitCalls === 1
                ? makeResponse({ total_count: 1, workflow_runs: [olderPass] })
                : makeResponse({ total_count: 2, workflow_runs: [newlyStarted, olderPass] });
            },
            [`${API_BASE}/repos/${REPO}/actions/runs/7901/attempts/1/jobs?per_page=100`]: makeResponse({
              total_count: 2,
              jobs: makeEmbedderJobs({ sha: c0 }),
            }),
            [`${API_BASE}/repos/${REPO}/actions/runs/7901`]: makeResponse(olderPass),
          }),
          log: () => {},
        }),
      /new matching Embedder run 7902.*Refusing to authorize stale selection/
    );

    // 2. In wait mode, newly started run on the same SHA forces re-evaluation and blocks promotion if it fails.
    let waitCalls = 0;
    let now = 0;
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          apiUrl: API_BASE,
          cwd: dir,
          pollIntervalMs: 1000,
          timeoutMs: 10_000,
          sleepImpl: async (ms) => {
            now += ms;
          },
          nowImpl: () => now,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(c0),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: () => {
              waitCalls += 1;
              if (waitCalls === 1) return makeResponse({ total_count: 1, workflow_runs: [olderPass] });
              if (waitCalls <= 3) return makeResponse({ total_count: 2, workflow_runs: [newlyStarted, olderPass] });
              return makeResponse({ total_count: 2, workflow_runs: [newlyFailed, olderPass] });
            },
            [`${API_BASE}/repos/${REPO}/actions/runs/7901/attempts/1/jobs?per_page=100`]: makeResponse({
              total_count: 2,
              jobs: makeEmbedderJobs({ sha: c0 }),
            }),
            [`${API_BASE}/repos/${REPO}/actions/runs/7901`]: makeResponse(olderPass),
          }),
          log: () => {},
        }),
      /Most recent Embedder run 7902.*concluded 'failure'/
    );

    // 3. In --no-wait mode, >100 brand-new unrelated runs pushing our snapshot off page 1 fails closed.
    let overflowCalls = 0;
    const hundredNewRuns = Array.from({ length: 100 }, (_, i) =>
      makeEmbedderRun({ id: 90000 + i, runNumber: 500 + i, sha: OTHER_SHA })
    );
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(c0),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: () => {
              overflowCalls += 1;
              return overflowCalls === 1
                ? makeResponse({ total_count: 1, workflow_runs: [olderPass] })
                : makeResponse({ total_count: 101, workflow_runs: hundredNewRuns });
            },
            [`${API_BASE}/repos/${REPO}/actions/runs/7901/attempts/1/jobs?per_page=100`]: makeResponse({
              total_count: 2,
              jobs: makeEmbedderJobs({ sha: c0 }),
            }),
            [`${API_BASE}/repos/${REPO}/actions/runs/7901`]: makeResponse(olderPass),
          }),
          log: () => {},
        }),
      /more than 100 new workflow runs arrived on main during verification/
    );
  });

  test("refreshes and catches conflicting evidence when main advances mid-verification in wait mode, and fails closed in --no-wait", async () => {
    const { dir, c0 } = initEmbedderRepo();
    writeRepoFile(dir, "version.txt", "0.19.0\n");
    git(dir, "commit", "-q", "-am", "chore(main): release 0.19.0");
    const cRelease = updateOriginMain(dir);
    writeRepoFile(dir, "apps/web/index.html", "<html>advanced</html>\n");
    git(dir, "commit", "-q", "-am", "docs: commit pushed during verification");
    const cForward = git(dir, "rev-parse", "HEAD");
    // Check out cRelease while refs/remotes/origin/main still points at cRelease.
    git(dir, "checkout", "-q", "--detach", cRelease);

    const passRun = makeEmbedderRun({ id: 7801, runNumber: 40, sha: c0 });
    const failOnForward = makeEmbedderRun({
      id: 7802,
      runNumber: 41,
      sha: cForward,
      event: "workflow_dispatch",
      conclusion: "failure",
      createdAt: "2026-12-26T05:00:00Z",
      runStartedAt: "2026-12-26T05:00:00Z",
      updatedAt: "2026-12-26T05:05:00Z",
    });

    // 1. In --no-wait mode, mid-verification main advance fails closed immediately.
    let refCallsNoWait = 0;
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: cRelease,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: () => {
              refCallsNoWait += 1;
              return makeMainRefResp(refCallsNoWait === 1 ? cRelease : cForward);
            },
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: makeResponse({ total_count: 1, workflow_runs: [passRun] }),
            [`${API_BASE}/repos/${REPO}/actions/runs/${passRun.id}/attempts/1/jobs?per_page=100`]: makeResponse({
              total_count: 2,
              jobs: makeEmbedderJobs({ sha: c0 }),
            }),
            [`${API_BASE}/repos/${REPO}/actions/runs/${passRun.id}`]: makeResponse(passRun),
          }),
          log: () => {},
        }),
      /Authoritative 'main' advanced during Embedder verification/
    );

    // 2. In wait mode, mid-verification main advance triggers refresh, recomputes window, and catches failOnForward!
    let refCallsWait = 0;
    let refreshCount = 0;
    let now = 0;
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: cRelease,
          apiUrl: API_BASE,
          cwd: dir,
          pollIntervalMs: 1000,
          timeoutMs: 10_000,
          sleepImpl: async (ms) => {
            now += ms;
          },
          nowImpl: () => now,
          refreshMainRefImpl: () => {
            refreshCount += 1;
            updateOriginMain(dir, cForward);
          },
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: () => {
              refCallsWait += 1;
              return makeMainRefResp(refCallsWait === 1 ? cRelease : cForward);
            },
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: () =>
              makeResponse({
                total_count: refCallsWait <= 1 ? 1 : 2,
                workflow_runs: refCallsWait <= 1 ? [passRun] : [failOnForward, passRun],
              }),
            [`${API_BASE}/repos/${REPO}/actions/runs/${passRun.id}/attempts/1/jobs?per_page=100`]: makeResponse({
              total_count: 2,
              jobs: makeEmbedderJobs({ sha: c0 }),
            }),
            [`${API_BASE}/repos/${REPO}/actions/runs/${passRun.id}`]: makeResponse(passRun),
          }),
          log: () => {},
        }),
      /Most recent Embedder run 7802.*concluded 'failure'/
    );
    assert.equal(refreshCount, 1);
  });

  test("handles multi-page pagination, polling, transient API errors, TOCTOU attempt change, timeouts, persistent 502, non-retryable 403, and invalid numeric config", async () => {
    const { dir, c0 } = initEmbedderRepo();

    // Multi-page runs + jobs pagination passes when complete.
    const pagedRun = makeEmbedderRun({ id: 7600, sha: c0 });
    const otherRun = makeEmbedderRun({ id: 7599, sha: OTHER_SHA });
    const runsPage2 = `${EMBEDDER_RUNS_URL}&page=2`;
    const jobsPage1 = `${API_BASE}/repos/${REPO}/actions/runs/7600/attempts/1/jobs?per_page=100`;
    const jobsPage2 = `${jobsPage1}&page=2`;
    const pagedJobs = makeEmbedderJobs({ sha: c0 }).map((j, idx) => ({ id: 9001 + idx, ...j }));

    const pagedRes = await verifyEmbedderEvidence({
      repo: REPO,
      token: "test-token",
      sha: c0,
      apiUrl: API_BASE,
      cwd: dir,
      noWait: true,
      fetchImpl: makeRouter({
        [MAIN_REF_URL]: makeMainRefResp(c0),
        [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
        [EMBEDDER_RUNS_URL]: makeResponse(
          { total_count: 2, workflow_runs: [otherRun] },
          { headers: { Link: `<${runsPage2}>; rel="next"` } }
        ),
        [runsPage2]: makeResponse({ total_count: 2, workflow_runs: [pagedRun] }),
        [jobsPage1]: makeResponse(
          { total_count: 2, jobs: [pagedJobs[0]] },
          { headers: { Link: `<${jobsPage2}>; rel="next"` } }
        ),
        [jobsPage2]: makeResponse({ total_count: 2, jobs: [pagedJobs[1]] }),
        [`${API_BASE}/repos/${REPO}/actions/runs/7600`]: makeResponse(pagedRun),
      }),
      log: () => {},
    });
    assert.equal(pagedRes.state, "passed");

    // Polling through 500 + duplicate-page drift + in_progress -> success.
    let runsCalls = 0;
    const completedRun = makeEmbedderRun({ id: 7601, sha: c0, status: "completed", conclusion: "success" });
    let now = 0;
    const pollRes = await verifyEmbedderEvidence({
      repo: REPO,
      token: "test-token",
      sha: c0,
      apiUrl: API_BASE,
      cwd: dir,
      pollIntervalMs: 1000,
      timeoutMs: 10_000,
      sleepImpl: async (ms) => {
        now += ms;
      },
      nowImpl: () => now,
      fetchImpl: makeRouter({
        [MAIN_REF_URL]: makeMainRefResp(c0),
        [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
        [EMBEDDER_RUNS_URL]: () => {
          runsCalls += 1;
          if (runsCalls === 1) return makeResponse("error", { status: 500 });
          if (runsCalls === 2) {
            return makeResponse(
              { total_count: 2, workflow_runs: [completedRun] },
              { headers: { Link: `<${runsPage2}>; rel="next"` } }
            );
          }
          if (runsCalls === 3) {
            return makeResponse({
              total_count: 1,
              workflow_runs: [makeEmbedderRun({ id: 7601, sha: c0, status: "in_progress", conclusion: null })],
            });
          }
          return makeResponse({ total_count: 1, workflow_runs: [completedRun] });
        },
        [runsPage2]: makeResponse({ total_count: 2, workflow_runs: [completedRun] }),
        [`${API_BASE}/repos/${REPO}/actions/runs/7601/attempts/1/jobs?per_page=100`]: makeResponse({
          total_count: 2,
          jobs: makeEmbedderJobs({ sha: c0 }),
        }),
        [`${API_BASE}/repos/${REPO}/actions/runs/7601`]: makeResponse(completedRun),
      }),
      log: () => {},
    });
    assert.equal(pollRes.state, "passed");
    assert.equal(runsCalls, 5);

    // TOCTOU: run advances to attempt 2 mid-verification fails closed in --no-wait.
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          apiUrl: API_BASE,
          cwd: dir,
          noWait: true,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(c0),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: makeResponse({ total_count: 1, workflow_runs: [completedRun] }),
            [`${API_BASE}/repos/${REPO}/actions/runs/7601/attempts/1/jobs?per_page=100`]: makeResponse({
              total_count: 2,
              jobs: makeEmbedderJobs({ sha: c0 }),
            }),
            [`${API_BASE}/repos/${REPO}/actions/runs/7601`]: makeResponse(
              makeEmbedderRun({ id: 7601, runAttempt: 2, sha: c0, status: "in_progress", conclusion: null })
            ),
          }),
          log: () => {},
        }),
      /changed state during verification/
    );

    // Polling timeout when run stays in_progress.
    let timeoutNow = 0;
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          apiUrl: API_BASE,
          cwd: dir,
          pollIntervalMs: 1000,
          timeoutMs: 3000,
          sleepImpl: async (ms) => {
            timeoutNow += ms;
          },
          nowImpl: () => timeoutNow,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(c0),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: () =>
              makeResponse({
                total_count: 1,
                workflow_runs: [makeEmbedderRun({ id: 7602, sha: c0, status: "in_progress", conclusion: null })],
              }),
          }),
          log: () => {},
        }),
      /Timed out after 3s waiting for Embedder evidence/
    );

    // Missing-run grace timeout fails closed with recovery guidance.
    let graceNow = 0;
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          apiUrl: API_BASE,
          cwd: dir,
          pollIntervalMs: 1000,
          timeoutMs: 10_000,
          missingRunGraceMs: 2000,
          sleepImpl: async (ms) => {
            graceNow += ms;
          },
          nowImpl: () => graceNow,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(c0),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: () => makeResponse({ total_count: 0, workflow_runs: [] }),
          }),
          log: () => {},
        }),
      /No matching Embedder workflow run found.*before merging new embedder changes/
    );

    // Persistent 502 aborts after maxConsecutiveApiErrors.
    let errNow = 0;
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          apiUrl: API_BASE,
          cwd: dir,
          pollIntervalMs: 1000,
          timeoutMs: 60_000,
          maxConsecutiveApiErrors: 2,
          sleepImpl: async (ms) => {
            errNow += ms;
          },
          nowImpl: () => errNow,
          fetchImpl: makeRouter({
            [MAIN_REF_URL]: makeMainRefResp(c0),
            [EMBEDDER_WF_URL]: makeEmbedderWorkflowResp(),
            [EMBEDDER_RUNS_URL]: () => makeResponse("bad gateway", { status: 502 }),
          }),
          log: () => {},
        }),
      /Aborting Embedder verification after 2 consecutive GitHub API errors/
    );

    // Non-retryable 403 fails immediately without waiting.
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          apiUrl: API_BASE,
          cwd: dir,
          pollIntervalMs: 1000,
          timeoutMs: 60_000,
          fetchImpl: makeRouter({
            [EMBEDDER_WF_URL]: makeResponse("forbidden", { status: 403 }),
          }),
          log: () => {},
        }),
      /GitHub API returned HTTP 403/
    );

    // Invalid numeric options fail closed in both library and CLI entrypoints.
    assert.throws(
      () => resolveUnchangedEmbedderWindow({ sha: c0, cwd: dir, maxWindowCommits: 0 }),
      /Invalid numeric configuration 'maxWindowCommits'/
    );
    await assert.rejects(
      () =>
        verifyEmbedderEvidence({
          repo: REPO,
          token: "test-token",
          sha: c0,
          cwd: dir,
          maxPartitionRequests: 0,
          log: () => {},
        }),
      /Invalid numeric configuration 'maxPartitionRequests'/
    );
    const cliBadEnv = spawnSync(
      process.execPath,
      [resolve(REPO_ROOT, ".github/verify-embedder-evidence.mjs"), "--no-wait"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          GH_REPO: REPO,
          GH_TOKEN: "test-token",
          SHA: c0,
          POLL_INTERVAL_SECONDS: "0",
        },
      }
    );
    assert.notEqual(cliBadEnv.status, 0);
    assert.match(cliBadEnv.stderr, /Invalid numeric configuration 'POLL_INTERVAL_SECONDS'/);
  });
});

describe("embedder.yml JUnit real-model and architecture verification script", () => {
  const embedderYaml = readFileSync(EMBEDDER_WORKFLOW_FILE_PATH, "utf8");
  const pyMatch = embedderYaml.match(/python3 - "\$report_dir\/uname\.txt" "\$report_dir\/junit\.xml" "\$EXPECTED_UNAME" <<'PY'\n([\s\S]*?)\n\s+PY\b/);
  assert.ok(pyMatch, "Could not extract JUnit verification Python script from embedder.yml");
  const scriptIndent = pyMatch[1].match(/^(\s*)/)[1].length;
  const verifyScript = pyMatch[1]
    .split("\n")
    .map((line) => (line.length >= scriptIndent ? line.slice(scriptIndent) : line))
    .join("\n");

  function runVerifier({ actualUname, expectedUname, junitXml }) {
    const dir = makeTempDir("ink-embedder-junit-");
    const unameFile = join(dir, "uname.txt");
    const junitFile = join(dir, "junit.xml");
    writeFileSync(unameFile, `${actualUname}\n`, "utf8");
    writeFileSync(junitFile, junitXml, "utf8");
    return spawnSync("python3", ["-c", verifyScript, unameFile, junitFile, expectedUname], {
      encoding: "utf8",
    });
  }

  const PASSING_JUNIT = `<?xml version="1.0" encoding="utf-8"?>
<testsuites><testsuite name="pytest" tests="4" failures="0" errors="0" skipped="0">
  <testcase classname="test_gate.PriorityGateTests" name="test_only_one_caller_runs_at_a_time" />
  <testcase classname="test_gemma_model.GemmaRealModel" name="test_one_normalised_vector_of_768_per_text_in_order" />
  <testcase classname="test_gemma_model.GemmaRealModel" name="test_close_meanings_are_closer_than_far_ones" />
  <testcase classname="test_gemma_model.GemmaRealModel" name="test_long_piece_produces_multiple_passages_covering_the_end" />
</testsuite></testsuites>`;

  test("passes when architecture matches and required real-model suites succeed, including extra discovered modules", () => {
    const amd64 = runVerifier({ actualUname: "x86_64", expectedUname: "x86_64", junitXml: PASSING_JUNIT });
    assert.equal(amd64.status, 0, amd64.stderr);
    const arm64 = runVerifier({ actualUname: "aarch64", expectedUname: "aarch64", junitXml: PASSING_JUNIT });
    assert.equal(arm64.status, 0, arm64.stderr);

    // A future non-model unit test with a conditional skip does not cause false failure while real-model suites pass.
    const withNonModelSkip = PASSING_JUNIT.replace(
      "</testsuite>",
      '  <testcase classname="test_future.FutureTests" name="test_platform_only"><skipped message="os-specific" /></testcase>\n</testsuite>'
    );
    const futureRes = runVerifier({ actualUname: "x86_64", expectedUname: "x86_64", junitXml: withNonModelSkip });
    assert.equal(futureRes.status, 0, futureRes.stderr);
  });

  test("rejects mismatched container architecture, skipped real-model test, missing test_model suite, and failed test", () => {
    const badArch = runVerifier({ actualUname: "x86_64", expectedUname: "aarch64", junitXml: PASSING_JUNIT });
    assert.notEqual(badArch.status, 0);
    assert.match(badArch.stderr, /Architecture mismatch/);

    const skippedModelXml = PASSING_JUNIT.replace(
      '<testcase classname="test_gemma_model.GemmaRealModel" name="test_close_meanings_are_closer_than_far_ones" />',
      '<testcase classname="test_gemma_model.GemmaRealModel" name="test_close_meanings_are_closer_than_far_ones"><skipped message="skipped" /></testcase>'
    );
    const skippedModel = runVerifier({ actualUname: "x86_64", expectedUname: "x86_64", junitXml: skippedModelXml });
    assert.notEqual(skippedModel.status, 0);
    assert.match(skippedModel.stderr, /Required real-model test was skipped/);

    const missingModelXml = `<?xml version="1.0" encoding="utf-8"?>
<testsuites><testsuite name="pytest" tests="1" failures="0" errors="0" skipped="0">
  <testcase classname="test_gate.PriorityGateTests" name="test_only_one_caller_runs_at_a_time" />
</testsuite></testsuites>`;
    const missingModel = runVerifier({ actualUname: "x86_64", expectedUname: "x86_64", junitXml: missingModelXml });
    assert.notEqual(missingModel.status, 0);
    assert.match(missingModel.stderr, /Missing required real-model test suites/);

    const failedCaseXml = PASSING_JUNIT.replace(
      '<testcase classname="test_gate.PriorityGateTests" name="test_only_one_caller_runs_at_a_time" />',
      '<testcase classname="test_gate.PriorityGateTests" name="test_only_one_caller_runs_at_a_time"><failure message="boom" /></testcase>'
    );
    const failedCase = runVerifier({ actualUname: "x86_64", expectedUname: "x86_64", junitXml: failedCaseXml });
    assert.notEqual(failedCase.status, 0);
    assert.match(failedCase.stderr, /Test case failed/);
  });
});

describe("static workflow alignment for ci.yml, embedder.yml, Dockerfile, and release.yml", () => {
  const ciYaml = readFileSync(CI_WORKFLOW_PATH, "utf8");
  const embedderYaml = readFileSync(EMBEDDER_WORKFLOW_FILE_PATH, "utf8");
  const releaseYaml = readFileSync(RELEASE_WORKFLOW_PATH, "utf8");
  const embedderDockerfile = readFileSync(EMBEDDER_DOCKERFILE_PATH, "utf8");
  const embedderGemma = readFileSync(EMBEDDER_GEMMA_PATH, "utf8");
  const embedderConfig = JSON.parse(readFileSync(EMBEDDER_CONFIG_PATH, "utf8"));

  test("every mandatory api-checks and browser-checks step verified by verify-release-ci.mjs exists verbatim inside its own job in ci.yml", () => {
    const extractJobBlock = (jobName) => {
      const lines = ciYaml.split("\n");
      const header = `  ${jobName}:`;
      let inJob = false;
      const block = [];
      for (const line of lines) {
        if (!inJob) {
          if (line === header) inJob = true;
          continue;
        }
        if (/^  [a-zA-Z0-9_-]+:/.test(line) && line !== header) break;
        block.push(line);
      }
      assert.ok(block.length > 0, `Job '${jobName}' missing from .github/workflows/ci.yml`);
      return block.join("\n");
    };

    for (const jobName of REQUIRED_JOBS) {
      extractJobBlock(jobName);
    }

    const apiBlock = extractJobBlock("api-checks");
    for (const stepName of REQUIRED_API_CHECKS_STEPS) {
      assert.ok(
        apiBlock.includes(`- name: ${stepName}`),
        `Mandatory api-checks step '- name: ${stepName}' missing from api-checks job in .github/workflows/ci.yml`
      );
    }

    const browserBlock = extractJobBlock("browser-checks");
    for (const stepName of REQUIRED_BROWSER_CHECKS_STEPS) {
      assert.ok(
        browserBlock.includes(`- name: ${stepName}`),
        `Mandatory browser-checks step '- name: ${stepName}' missing from browser-checks job in .github/workflows/ci.yml`
      );
    }
  });

  test("ci.yml uses per-commit push concurrency and cancels superseded PR runs", () => {
    assert.match(ciYaml, /github\.event_name == 'pull_request'.*github\.ref.*github\.sha/);
    assert.match(ciYaml, /cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'pull_request'\s*\}\}/);
  });

  test("embedder.yml aligns triggers, concurrency, AMD64/ARM64 matrix, automatic pytest discovery, and mandatory steps", () => {
    for (const triggerPath of EMBEDDER_WORKFLOW_TRIGGERS) {
      assert.ok(embedderYaml.includes(`"${triggerPath}"`), `Missing path trigger '${triggerPath}' in embedder.yml`);
    }
    assert.match(embedderYaml, /^\s+workflow_dispatch:\s*$/m);
    assert.doesNotMatch(embedderYaml, /workflow_dispatch:\s*\n\s+inputs:/);
    assert.match(embedderYaml, /github\.event_name == 'pull_request'.*github\.sha/);
    assert.match(embedderYaml, /name: embedder-tests \(\$\{\{ matrix\.arch \}\}\)/);
    assert.match(embedderYaml, /arch: amd64\n\s+runner: ubuntu-24\.04\n\s+expected_uname: x86_64/);
    assert.match(embedderYaml, /arch: arm64\n\s+runner: ubuntu-24\.04-arm\n\s+expected_uname: aarch64/);
    assert.match(embedderYaml, /fail-fast: false/);
    assert.match(embedderYaml, /pytest -v --junitxml=\/tmp\/report\/junit\.xml/);
    for (const stepName of REQUIRED_EMBEDDER_STEPS) {
      assert.ok(
        embedderYaml.includes(`- name: ${stepName}`),
        `Mandatory step '- name: ${stepName}' missing from .github/workflows/embedder.yml`
      );
    }
  });

  test("embedder Dockerfile pins multi-arch base digest, hash-locks pip, and shares base stage between test and runtime", () => {
    assert.match(embedderDockerfile, /^FROM python:3\.11-slim@sha256:[0-9a-f]{64} AS base$/m);
    assert.match(embedderDockerfile, /--require-hashes --no-deps -r requirements-pip\.txt/);
    assert.match(embedderDockerfile, /^FROM base AS test$/m);
    assert.match(embedderDockerfile, /^FROM base AS runtime$/m);
  });

  test("model revision stays synchronized across gemma.py, gemma-configuration.json, and embedder.yml cache key", () => {
    const revMatch = embedderGemma.match(/^REVISION = "([0-9a-f]{40})"$/m);
    assert.ok(revMatch, "Expected 40-char REVISION constant in apps/embedder/gemma.py");
    assert.equal(embedderConfig.revision, revMatch[1], "gemma-configuration.json revision does not match gemma.py REVISION");
    assert.ok(embedderYaml.includes(`key: embeddinggemma-2-${revMatch[1]}`), "embedder.yml cache key does not match gemma.py REVISION");
  });

  test("release.yml configures queue: max with cancel-in-progress: false", () => {
    assert.match(releaseYaml, /concurrency:\n\s+group: release-\$\{\{ github\.ref \}\}\n\s+cancel-in-progress: false\n\s+queue: max/);
  });

  test("release.yml grants least-privilege permissions, refreshes origin/main, and enforces CI/embedder/ordering gates", () => {
    assert.match(releaseYaml, /verify-ci:\n\s+needs: \[prepare, candidate-images\]/);
    assert.match(releaseYaml, /verify-ci:[\s\S]*?fetch-depth: 0/);
    assert.match(releaseYaml, /promote:\n\s+needs: \[prepare, candidate-images, verify-ci\]/);
    assert.equal((releaseYaml.match(/fetch --no-tags origin \+refs\/heads\/main:refs\/remotes\/origin\/main/g) ?? []).length, 3);
    assert.equal((releaseYaml.match(/node \.github\/verify-release-ci\.mjs --no-wait/g) ?? []).length, 2);
    assert.match(releaseYaml, /node \.github\/promote-release\.mjs\b/);
    assert.match(releaseYaml, /node \.github\/promote-release\.mjs --verify-publish-ordering/);
    assert.match(releaseYaml, /publish-release:[\s\S]*?packages: read/);
    assert.match(releaseYaml, /platforms: linux\/amd64,linux\/arm64/);
    assert.doesNotMatch(releaseYaml, /actions: write/);
    assert.doesNotMatch(releaseYaml, /upload-artifact|download-artifact/);
    assert.match(releaseYaml, /\.github\/release-notes\.sh "\$VERSION" > release-notes\.md/);
    assert.deepEqual(REQUIRED_PLATFORMS, ["linux/amd64", "linux/arm64"]);
  });

  test("release verifier scripts share release-github-utils.mjs without circular imports", () => {
    const utilsSrc = readFileSync(resolve(REPO_ROOT, ".github/release-github-utils.mjs"), "utf8");
    const ciSrc = readFileSync(resolve(REPO_ROOT, ".github/verify-release-ci.mjs"), "utf8");
    const embedderSrc = readFileSync(resolve(REPO_ROOT, ".github/verify-embedder-evidence.mjs"), "utf8");
    const promoteSrc = readFileSync(resolve(REPO_ROOT, ".github/promote-release.mjs"), "utf8");

    assert.doesNotMatch(utilsSrc, /^\s*import\s+/m);
    assert.match(ciSrc, /from "\.\/release-github-utils\.mjs"/);
    assert.match(ciSrc, /await main\(\);/);
    assert.match(embedderSrc, /from "\.\/release-github-utils\.mjs"/);
    assert.doesNotMatch(embedderSrc, /verify-release-ci\.mjs/);
    assert.match(promoteSrc, /from "\.\/release-github-utils\.mjs"/);
    assert.doesNotMatch(promoteSrc, /verify-release-ci\.mjs/);
  });
});

describe("verify-release-ci.mjs real CLI subprocess", () => {
  const EMBEDDER_WF_ID = 491827364;
  const CLI_SCRIPT = resolve(REPO_ROOT, ".github/verify-release-ci.mjs");
  const CLI_TIMEOUT_MS = 10_000;

  function createFixtureRepo() {
    const dir = makeTempDir("ink-release-cli-");
    const runGit = (...args) =>
      execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const putFile = (relPath, content) => {
      const full = join(dir, relPath);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, "utf8");
    };
    runGit("init", "-q", "-b", "main");
    runGit("config", "user.name", "Test Maintainer");
    runGit("config", "user.email", "maintainer@example.invalid");
    putFile(".dockerignore", ".git\n.venv\n");
    putFile(".github/workflows/embedder.yml", "name: Embedder\n");
    putFile("apps/embedder/Dockerfile", "FROM python:3.11-slim@sha256:" + "a".repeat(64) + " AS base\n");
    putFile("apps/embedder/gemma.py", 'MODEL = "google/embeddinggemma-2"\n');
    putFile("apps/embedder/gemma_service.py", "def main(): pass\n");
    putFile("apps/embedder/gemma-configuration.json", "{}\n");
    putFile("apps/embedder/gemma-checksums.json", "{}\n");
    putFile("apps/embedder/test_gemma.py", "def test_gemma(): pass\n");
    putFile("apps/embedder/test_gemma_service.py", "def test_service(): pass\n");
    putFile("apps/embedder/test_gemma_model.py", "def test_model(): pass\n");
    putFile("apps/embedder/requirements-pip.txt", "pip==26.0.1\n");
    putFile("apps/embedder/requirements-ci.txt", "torch==2.14.0+cpu\n");
    putFile("apps/embedder/requirements-arm64.txt", "torch==2.14.0+cpu\n");
    putFile("apps/embedder/requirements-dev.txt", "pytest==9.2.0\n");
    runGit("add", ".");
    runGit("commit", "-q", "-m", "chore: initial fixture");
    const sha = runGit("rev-parse", "main");
    runGit("update-ref", "refs/remotes/origin/main", sha);
    return { dir, sha };
  }

  function makeEmbedderCliJobs(sha, overrides = {}) {
    return REQUIRED_EMBEDDER_JOBS.map((spec) => ({
      name: spec.name,
      head_sha: sha,
      head_branch: "main",
      run_attempt: 1,
      status: "completed",
      conclusion: overrides[spec.arch] ?? "success",
      labels: [spec.expectedLabel],
      runner_group_name: EXPECTED_RUNNER_GROUP_NAME,
      steps: [
        { name: "Set up job", status: "completed", conclusion: "success" },
        ...REQUIRED_EMBEDDER_STEPS.map((name) => ({ name, status: "completed", conclusion: "success" })),
      ],
    }));
  }

  async function withMockGitHubServer(handler, fn) {
    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      const result = handler(reqUrl.pathname + reqUrl.search);
      if (!result) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: `Unmocked path: ${reqUrl.pathname}${reqUrl.search}` }));
        return;
      }
      res.writeHead(result.status ?? 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result.body));
    });
    await new Promise((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(0, "127.0.0.1", resolveListen);
    });
    const addr = server.address();
    const apiUrl = `http://127.0.0.1:${addr.port}`;
    try {
      return await fn(apiUrl);
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  }

  function runCli(cwd, apiUrl, sha) {
    return new Promise((resolveRun, rejectRun) => {
      const child = spawn(process.execPath, [CLI_SCRIPT, "--no-wait"], {
        cwd,
        env: {
          ...process.env,
          GH_TOKEN: "mock-token",
          GH_REPO: REPO,
          SHA: sha,
          GITHUB_API_URL: apiUrl,
          GITHUB_SERVER_URL: "https://github.com",
          MISSING_RUN_GRACE_SECONDS: "0",
          TIMEOUT_SECONDS: "10",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, CLI_TIMEOUT_MS);
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.once("error", (err) => {
        clearTimeout(timer);
        rejectRun(err);
      });
      child.once("close", (code, signal) => {
        clearTimeout(timer);
        resolveRun({ code, signal, timedOut, stdout, stderr });
      });
    });
  }

  function buildRoutes({
    sha,
    ciConclusion = "success",
    ciJobs = null,
    embedderRuns = null,
    embedderJobs = null,
  }) {
    const ciRun = makeRun({ id: 5001, runNumber: 100, sha, conclusion: ciConclusion });
    const embRun = {
      id: 7001,
      run_number: 50,
      run_attempt: 1,
      status: "completed",
      conclusion: "success",
      head_sha: sha,
      head_branch: "main",
      event: "push",
      workflow_id: EMBEDDER_WF_ID,
      path: EMBEDDER_WORKFLOW_PATH,
      repository: { full_name: REPO },
      head_repository: { full_name: REPO },
      created_at: "2026-12-29T08:43:17Z",
      run_started_at: "2026-12-29T08:43:17Z",
      updated_at: "2026-12-29T08:47:40Z",
    };
    const resolvedEmbRuns = embedderRuns ?? [embRun];
    return {
      [`/repos/${REPO}/actions/workflows/ci.yml`]: {
        body: { id: WORKFLOW_ID, name: "CI", path: ".github/workflows/ci.yml", state: "active" },
      },
      [`/repos/${REPO}/actions/workflows/${WORKFLOW_ID}/runs?head_sha=${sha}&event=push&branch=main&per_page=100`]: {
        body: { workflow_runs: [ciRun], total_count: 1 },
      },
      [`/repos/${REPO}/actions/runs/${ciRun.id}/attempts/1/jobs?per_page=100`]: {
        body: { jobs: ciJobs ?? makeFullJobs({ sha }), total_count: (ciJobs ?? makeFullJobs({ sha })).length },
      },
      [`/repos/${REPO}/actions/runs/${ciRun.id}`]: { body: ciRun },
      [`/repos/${REPO}/actions/workflows/embedder.yml`]: {
        body: { id: EMBEDDER_WF_ID, name: "Embedder", path: EMBEDDER_WORKFLOW_PATH, state: "active" },
      },
      [`/repos/${REPO}/git/ref/heads/main`]: {
        body: { ref: "refs/heads/main", object: { sha, type: "commit" } },
      },
      [`/repos/${REPO}/actions/workflows/${EMBEDDER_WF_ID}/runs?branch=main&per_page=100`]: {
        body: { workflow_runs: resolvedEmbRuns, total_count: resolvedEmbRuns.length },
      },
      [`/repos/${REPO}/actions/runs/${embRun.id}/attempts/1/jobs?per_page=100`]: {
        body: {
          jobs: embedderJobs ?? makeEmbedderCliJobs(sha),
          total_count: (embedderJobs ?? makeEmbedderCliJobs(sha)).length,
        },
      },
      [`/repos/${REPO}/actions/runs/${embRun.id}`]: { body: embRun },
    };
  }

  test("exits 0 with no unsettled top-level await when CI and embedder evidence pass", async () => {
    const { dir, sha } = createFixtureRepo();
    const routes = buildRoutes({ sha });
    const res = await withMockGitHubServer(
      (pathAndQuery) => routes[pathAndQuery] ?? null,
      (apiUrl) => runCli(dir, apiUrl, sha)
    );
    assert.equal(res.timedOut, false);
    assert.notEqual(res.code, 13);
    assert.equal(res.code, 0, `expected exit 0, got ${res.code}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
    assert.doesNotMatch(res.stderr, /unsettled top-level await/i);
    assert.match(res.stdout, new RegExp(`CI run 5001 .* passed all required jobs.* ${sha}`));
    assert.match(res.stdout, /Embedder run 7001 .* passed AMD64 and ARM64 real-model tests/);
  });

  test("fails closed with exit code 1 when CI evidence fails even if embedder evidence passes", async () => {
    const { dir, sha } = createFixtureRepo();
    const failingJobs = makeFullJobs({ sha, jobOverrides: { "api-checks": { conclusion: "failure" } } });
    const routes = buildRoutes({ sha, ciConclusion: "failure", ciJobs: failingJobs });
    const res = await withMockGitHubServer(
      (pathAndQuery) => routes[pathAndQuery] ?? null,
      (apiUrl) => runCli(dir, apiUrl, sha)
    );
    assert.equal(res.timedOut, false);
    assert.notEqual(res.code, 13);
    assert.equal(res.code, 1);
    assert.doesNotMatch(res.stderr, /unsettled top-level await/i);
    assert.match(res.stderr, /::error::.*(CI run|api-checks|failure)/i);
  });

  test("fails closed with exit code 1 when embedder evidence is missing even if CI passes", async () => {
    const { dir, sha } = createFixtureRepo();
    const routes = buildRoutes({ sha, embedderRuns: [] });
    const res = await withMockGitHubServer(
      (pathAndQuery) => routes[pathAndQuery] ?? null,
      (apiUrl) => runCli(dir, apiUrl, sha)
    );
    assert.equal(res.timedOut, false);
    assert.notEqual(res.code, 13);
    assert.equal(res.code, 1);
    assert.doesNotMatch(res.stderr, /unsettled top-level await/i);
    assert.match(res.stderr, /::error::.*embedder/i);
  });

  test("fails closed with exit code 1 when embedder ARM64 job fails even if CI passes", async () => {
    const { dir, sha } = createFixtureRepo();
    const routes = buildRoutes({ sha, embedderJobs: makeEmbedderCliJobs(sha, { arm64: "failure" }) });
    const res = await withMockGitHubServer(
      (pathAndQuery) => routes[pathAndQuery] ?? null,
      (apiUrl) => runCli(dir, apiUrl, sha)
    );
    assert.equal(res.timedOut, false);
    assert.notEqual(res.code, 13);
    assert.equal(res.code, 1);
    assert.doesNotMatch(res.stderr, /unsettled top-level await/i);
    assert.match(res.stderr, /::error::.*(arm64|embedder)/i);
  });
});
