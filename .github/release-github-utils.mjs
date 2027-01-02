const MAX_PAGES = 20;

export class ApiRequestError extends Error {
  constructor(message, { status = 0, retryable = false, code = null, firstPageItems = null, totalCount = null } = {}) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.retryable = retryable;
    this.code = code;
    this.firstPageItems = firstPageItems;
    this.totalCount = totalCount;
  }
}

/** Validates a numeric option and fails closed on NaN, Infinity, empty strings, or out-of-range values. */
export function assertValidNumber(value, name, { min = 0, allowZero = false, integer = false } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Invalid numeric configuration '${name}': expected a finite number.`);
  }
  if (integer && !Number.isInteger(value)) {
    throw new Error(`Invalid numeric configuration '${name}': expected an integer, got ${value}.`);
  }
  if (allowZero ? value < min : value <= min) {
    throw new Error(
      `Invalid numeric configuration '${name}': expected ${allowZero ? `>= ${min}` : `> ${min}`}, got ${value}.`
    );
  }
  return value;
}

/** Parses a strict numeric CLI/environment variable string (rejecting empty strings and NaN). */
export function parseNumericEnv(raw, defaultValue, name, constraints = {}) {
  if (raw === undefined) {
    return assertValidNumber(defaultValue, name, constraints);
  }
  const trimmed = String(raw).trim();
  if (trimmed === "") {
    throw new Error(`Invalid numeric configuration '${name}': value must not be empty.`);
  }
  const parsed = Number(trimmed);
  return assertValidNumber(parsed, name, constraints);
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

/**
 * Fetches all pages of a GitHub REST API collection endpoint.
 * Detects duplicate entries and mid-pagination total_count drift as retryable inconsistencies,
 * and fails closed on hard pagination caps or truncated responses.
 */
export async function fetchAllPages(
  initialUrl,
  itemsKey,
  token,
  fetchImpl = fetch,
  maxPages = MAX_PAGES,
  { totalCountKey = null, dedupeKey = null, perPage = 100 } = {}
) {
  const items = [];
  const seenKeys = dedupeKey ? new Set() : null;
  let url = initialUrl;
  let pages = 0;
  let firstTotalCount = null;
  let lastTotalCount = null;

  while (url) {
    if (pages >= maxPages) {
      throw new ApiRequestError(
        `Pagination exceeded safety limit (${maxPages} pages) for ${initialUrl}.`,
        { status: 0, retryable: false, code: "API_PAGINATION_TRUNCATED" }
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
    if (totalCountKey && Number.isInteger(data?.[totalCountKey])) {
      const pageTotal = data[totalCountKey];
      if (pageTotal > maxPages * perPage) {
        throw new ApiRequestError(
          `GitHub API response truncated for ${initialUrl}: total_count ${pageTotal} exceeds ${maxPages * perPage} item limit.`,
          {
            status: 0,
            retryable: false,
            code: "API_PAGINATION_TRUNCATED",
            firstPageItems: pages === 0 ? pageItems : null,
            totalCount: pageTotal,
          }
        );
      }
      if (firstTotalCount === null) {
        firstTotalCount = pageTotal;
      } else if (pageTotal !== firstTotalCount) {
        throw new ApiRequestError(
          `GitHub API total_count changed during pagination for ${initialUrl} (${firstTotalCount} -> ${pageTotal}).`,
          { status: 0, retryable: true, code: "API_PAGINATION_DRIFT" }
        );
      }
      lastTotalCount = pageTotal;
    }

    for (const item of pageItems) {
      if (seenKeys) {
        const keyVal = item?.[dedupeKey];
        if (keyVal !== undefined && keyVal !== null) {
          if (seenKeys.has(keyVal)) {
            throw new ApiRequestError(
              `Duplicate item '${dedupeKey}=${keyVal}' detected across pages for ${initialUrl} (concurrent pagination shift).`,
              { status: 0, retryable: true, code: "API_PAGINATION_DRIFT" }
            );
          }
          seenKeys.add(keyVal);
        }
      }
      items.push(item);
    }

    pages += 1;
    url = nextUrl;
  }

  if (lastTotalCount !== null && items.length !== lastTotalCount) {
    const hardTruncated = items.length < lastTotalCount && lastTotalCount > maxPages * perPage;
    throw new ApiRequestError(
      `GitHub API response ${items.length < lastTotalCount ? "truncated" : "inconsistent"} for ${initialUrl}: received ${items.length} of ${lastTotalCount} items.`,
      {
        status: 0,
        retryable: !hardTruncated,
        code: hardTruncated ? "API_PAGINATION_TRUNCATED" : "API_PAGINATION_INCOMPLETE",
      }
    );
  }

  return items;
}

/** Parses common environment and CLI options shared by release CI and embedder evidence verifiers. */
export function parseGateCliOptions(env = process.env, argv = process.argv) {
  const noWait = argv.includes("--no-wait");
  const pollIntervalSeconds = parseNumericEnv(env.POLL_INTERVAL_SECONDS, 15, "POLL_INTERVAL_SECONDS", { min: 0 });
  const timeoutSeconds = parseNumericEnv(env.TIMEOUT_SECONDS, 1200, "TIMEOUT_SECONDS", { min: 0 });
  const missingRunGraceSeconds = parseNumericEnv(env.MISSING_RUN_GRACE_SECONDS, 120, "MISSING_RUN_GRACE_SECONDS", {
    min: 0,
    allowZero: true,
  });
  const maxConsecutiveApiErrors = parseNumericEnv(env.MAX_CONSECUTIVE_API_ERRORS, 5, "MAX_CONSECUTIVE_API_ERRORS", {
    min: 1,
    allowZero: true,
    integer: true,
  });
  const branch = env.BRANCH ?? "main";
  return {
    repo: env.GH_REPO ?? "",
    token: env.GH_TOKEN ?? "",
    sha: env.SHA ?? "",
    branch,
    branchRef: env.MAIN_BRANCH_REF ?? `refs/remotes/origin/${branch}`,
    apiUrl: env.GITHUB_API_URL ?? "https://api.github.com",
    serverUrl: env.GITHUB_SERVER_URL ?? "https://github.com",
    noWait,
    pollIntervalMs: pollIntervalSeconds * 1000,
    timeoutMs: timeoutSeconds * 1000,
    missingRunGraceMs: missingRunGraceSeconds * 1000,
    maxConsecutiveApiErrors,
  };
}
