import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import {
  REQUIRED_API_CHECKS_STEPS,
  REQUIRED_JOBS,
  verifyReleaseCi,
} from "./verify-release-ci.mjs";
import {
  findLatestStableTag,
  verifyAndPromoteRelease,
  verifyPublishOrdering,
  verifyVersionOrdering,
} from "./promote-release.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const CI_WORKFLOW_PATH = resolve(REPO_ROOT, ".github/workflows/ci.yml");
const RELEASE_WORKFLOW_PATH = resolve(REPO_ROOT, ".github/workflows/release.yml");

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

function makeFullJobs({ sha = SHA, runAttempt = 1, apiStepOverrides = {}, jobOverrides = {} } = {}) {
  return REQUIRED_JOBS.map((name) => {
    const base = {
      name,
      head_sha: sha,
      run_attempt: runAttempt,
      status: "completed",
      conclusion: "success",
      steps: name === "api-checks" ? makeApiChecksSteps(apiStepOverrides) : [{ name: "Run", status: "completed", conclusion: "success" }],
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
    "linux/amd64": { config: { Labels: labels } },
    "linux/arm64": { config: { Labels: labels } },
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
      makeRun({ repoFullName: "OtherOwner/Ink" }),
      makeRun({ workflowId: 999999 }),
      makeRun({ path: ".github/workflows/other.yml" }),
      makeRun({ branch: "feature/test" }),
      makeRun({ event: "pull_request" }),
      makeRun({ sha: OTHER_SHA }),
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
        const m = ref.match(/ink-(web|api|embedder):(.+)$/);
        if (!m) return { ok: false, stdout: "", stderr: "unexpected ref" };
        const [, name, tag] = m;

        if (format === "{{json .Image}}") {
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

        if (tag.startsWith("candidate-")) {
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

  test("verifyPublishOrdering rejects mismatched version, revision, or malformed metadata on exact-version image", async () => {
    // Mismatched revision on arm64 platform (ambiguous multi-arch metadata).
    const mismatchedArchJson = JSON.stringify({
      "linux/amd64": { config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": SHA } } },
      "linux/arm64": { config: { Labels: { "org.opencontainers.image.version": "0.4.0", "org.opencontainers.image.revision": OTHER_SHA } } },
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

describe("static workflow alignment for ci.yml and release.yml", () => {
  const ciYaml = readFileSync(CI_WORKFLOW_PATH, "utf8");
  const releaseYaml = readFileSync(RELEASE_WORKFLOW_PATH, "utf8");

  test("every mandatory api-checks step verified by verify-release-ci.mjs exists verbatim in ci.yml", () => {
    for (const stepName of REQUIRED_API_CHECKS_STEPS) {
      assert.ok(
        ciYaml.includes(`- name: ${stepName}`),
        `Mandatory step '- name: ${stepName}' missing from .github/workflows/ci.yml`
      );
    }
  });

  test("ci.yml uses per-commit push concurrency and cancels superseded PR runs", () => {
    assert.match(ciYaml, /github\.event_name == 'pull_request'.*github\.ref.*github\.sha/);
    assert.match(ciYaml, /cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'pull_request'\s*\}\}/);
  });

  test("release.yml configures queue: max with cancel-in-progress: false", () => {
    assert.match(releaseYaml, /concurrency:\n\s+group: release-\$\{\{ github\.ref \}\}\n\s+cancel-in-progress: false\n\s+queue: max/);
  });

  test("release.yml grants least-privilege permissions and enforces CI/ordering gates on promote and publish-release", () => {
    assert.match(releaseYaml, /verify-ci:\n\s+needs: \[prepare, candidate-images\]/);
    assert.match(releaseYaml, /promote:\n\s+needs: \[prepare, candidate-images, verify-ci\]/);
    assert.equal((releaseYaml.match(/node \.github\/verify-release-ci\.mjs --no-wait/g) ?? []).length, 2);
    assert.match(releaseYaml, /node \.github\/promote-release\.mjs\b/);
    assert.match(releaseYaml, /node \.github\/promote-release\.mjs --verify-publish-ordering/);
    assert.match(releaseYaml, /publish-release:[\s\S]*?packages: read/);
    assert.doesNotMatch(releaseYaml, /upload-artifact|download-artifact/);
    assert.match(releaseYaml, /\.github\/release-notes\.sh "\$VERSION" > release-notes\.md/);
  });
});
