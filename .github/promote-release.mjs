import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { fetchAllPages } from "./release-github-utils.mjs";

const SEMVER_RE = /^([0-9]+)\.([0-9]+)\.([0-9]+)$/;
const STABLE_TAG_RE = /^v([0-9]+)\.([0-9]+)\.([0-9]+)$/;
const SHA_RE = /^[0-9a-f]{40}$/i;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/i;
const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const NOT_FOUND_RE = /\b(not found|manifest unknown|name unknown)\b/i;

export const DEFAULT_IMAGES = ["web", "api", "embedder"];
export const REQUIRED_PLATFORMS = ["linux/amd64", "linux/arm64"];

/** Parses a strict MAJOR.MINOR.PATCH version string into numeric components. */
export function parseStableVersion(version) {
  const match = SEMVER_RE.exec(String(version ?? "").trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    raw: `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`,
  };
}

/** Compares two parsed semver objects: returns -1, 0, or 1. */
export function compareVersions(a, b) {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return 0;
}

/** Strictly filters stable vMAJOR.MINOR.PATCH tags and returns the highest published version. */
export function findLatestStableTag(tags) {
  let latest = null;
  for (const rawTag of tags) {
    const tag = String(rawTag ?? "").trim();
    const match = STABLE_TAG_RE.exec(tag);
    if (!match) continue;
    const parsed = {
      major: Number(match[1]),
      minor: Number(match[2]),
      patch: Number(match[3]),
      tag,
    };
    if (!latest || compareVersions(parsed, latest) > 0) {
      latest = parsed;
    }
  }
  return latest;
}

/** Verifies exact version does not move rolling tags backwards behind a higher stable tag. */
export function verifyVersionOrdering(exactVersion, tags, sourceLabel = "published release") {
  const exact = parseStableVersion(exactVersion);
  if (!exact) {
    throw new Error(`Invalid release version '${exactVersion}'. Expected MAJOR.MINOR.PATCH.`);
  }
  const latest = findLatestStableTag(tags);
  if (latest && compareVersions(exact, latest) < 0) {
    throw new Error(`v${exact.raw} is older than the ${sourceLabel} ${latest.tag}.`);
  }
  return { exact, latest };
}

/** Default command runner returning { ok, stdout, stderr }. */
export function defaultExec(cmd, args, cwd) {
  try {
    const stdout = execFileSync(cmd, args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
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

/** Verifies that if refs/tags/v<version> already exists, it points to the exact release SHA. */
export function verifyTagOwnership({ version, sha, cwd = process.cwd(), execImpl = defaultExec }) {
  const tag = `v${version}`;
  const exists = execImpl("git", ["show-ref", "--verify", "--quiet", `refs/tags/${tag}`], cwd);
  if (!exists.ok) {
    return { exists: false, tag };
  }

  const resolved = execImpl("git", ["rev-list", "-n", "1", tag], cwd);
  if (!resolved.ok) {
    throw new Error(`Unable to resolve existing tag ${tag}: ${resolved.stderr.trim()}`);
  }
  const tagSha = resolved.stdout.trim().toLowerCase();
  if (tagSha !== sha.toLowerCase()) {
    throw new Error(`Existing tag ${tag} points to ${tagSha}, expected ${sha}. Refusing to modify release state.`);
  }
  return { exists: true, tag, sha: tagSha };
}

/** Fetches published stable GitHub Release tags and verifies exact version is not older than any of them. */
export async function verifyGithubReleaseOrdering({
  repo,
  token,
  version,
  apiUrl = "https://api.github.com",
  fetchImpl = fetch,
}) {
  if (!REPO_RE.test(repo ?? "")) {
    throw new Error(`Invalid GH_REPO '${repo ?? ""}'.`);
  }
  if (!token) {
    throw new Error("Missing GH_TOKEN for GitHub Release ordering verification.");
  }

  const baseUrl = apiUrl.replace(/\/+$/, "");
  const releasesUrl = `${baseUrl}/repos/${repo}/releases?per_page=100`;
  const releases = await fetchAllPages(releasesUrl, null, token, fetchImpl);
  const stableReleaseTags = releases
    .filter((rel) => rel && typeof rel === "object" && !rel.draft && !rel.prerelease && typeof rel.tag_name === "string")
    .map((rel) => rel.tag_name);

  return verifyVersionOrdering(version, stableReleaseTags, "published GitHub Release");
}

/** Validates that the release commit originates from exactly one merged Release Please PR targeting main. */
export async function verifyReleasePrOrigin({
  repo,
  token,
  sha,
  branch = "main",
  apiUrl = "https://api.github.com",
  fetchImpl = fetch,
}) {
  if (!REPO_RE.test(repo ?? "")) {
    throw new Error(`Invalid GH_REPO '${repo ?? ""}'.`);
  }
  if (!token) {
    throw new Error("Missing GH_TOKEN for release PR origin verification.");
  }
  if (!SHA_RE.test(sha ?? "")) {
    throw new Error(`Invalid release commit SHA '${sha ?? ""}'.`);
  }

  const baseUrl = apiUrl.replace(/\/+$/, "");
  const pullsUrl = `${baseUrl}/repos/${repo}/commits/${encodeURIComponent(sha)}/pulls?per_page=100`;
  const pulls = await fetchAllPages(pullsUrl, null, token, fetchImpl);

  const targetSha = sha.toLowerCase();
  const matching = pulls.filter((pr) => {
    if (!pr || typeof pr !== "object") return false;
    if (!pr.merged_at) return false;
    if (pr.base?.ref !== branch) return false;
    if (typeof pr.head?.ref !== "string" || !pr.head.ref.startsWith("release-please--")) {
      return false;
    }
    if (pr.merge_commit_sha && pr.merge_commit_sha.toLowerCase() !== targetSha) {
      return false;
    }
    return true;
  });

  if (matching.length !== 1) {
    throw new Error(
      `Expected exactly one merged Release Please pull request targeting '${branch}' for ${sha}, found ${matching.length}.`
    );
  }

  const pr = matching[0];
  const labelNames = Array.isArray(pr.labels) ? pr.labels.map((l) => l?.name).filter(Boolean) : [];
  const hasPending = labelNames.includes("autorelease: pending");
  const hasTagged = labelNames.includes("autorelease: tagged");
  if (!hasPending && !hasTagged) {
    throw new Error(
      `Release pull request #${pr.number} has neither 'autorelease: pending' nor 'autorelease: tagged' label.`
    );
  }

  return { prNumber: pr.number, labels: labelNames };
}

/** Inspects a GHCR image reference and returns its manifest digest, or null when explicitly absent. */
export function inspectImageDigest(ref, { allowNotFound = false, cwd = process.cwd(), execImpl = defaultExec } = {}) {
  const res = execImpl(
    "docker",
    ["buildx", "imagetools", "inspect", "--format", "{{.Manifest.Digest}}", ref],
    cwd
  );

  if (!res.ok) {
    const detail = `${res.stderr}\n${res.stdout}`.trim();
    if (allowNotFound && NOT_FOUND_RE.test(detail)) {
      return null;
    }
    throw new Error(`Failed to inspect image ${ref}: ${detail || "unknown error"}`);
  }

  const digest = res.stdout.trim();
  if (!DIGEST_RE.test(digest)) {
    throw new Error(`Unexpected manifest digest '${digest}' for ${ref}.`);
  }
  return digest.toLowerCase();
}

/** Extracts stable OCI image metadata (version and optional revision) from `imagetools inspect --format '{{json .Image}}'`. */
export function extractImageMetadataFromJson(
  rawJson,
  ref,
  { requireRevision = false, requiredPlatforms = null } = {}
) {
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(`Failed to parse image metadata JSON for ${ref}: ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Unexpected image metadata structure for ${ref}.`);
  }

  let platformEntries;
  if (Array.isArray(requiredPlatforms) && requiredPlatforms.length > 0) {
    if (parsed.config) {
      throw new Error(
        `Image ${ref} is a single-platform manifest; required multi-architecture platforms: ${requiredPlatforms.join(", ")}.`
      );
    }
    for (const platform of requiredPlatforms) {
      if (!Object.prototype.hasOwnProperty.call(parsed, platform) || !parsed[platform] || typeof parsed[platform] !== "object") {
        throw new Error(`Image ${ref} is missing required platform '${platform}'.`);
      }
      const entry = parsed[platform];
      if (
        typeof entry.os !== "string" ||
        entry.os.trim() === "" ||
        typeof entry.architecture !== "string" ||
        entry.architecture.trim() === ""
      ) {
        throw new Error(
          `Image ${ref} platform entry '${platform}' is missing required os/architecture metadata.`
        );
      }
      const declared = `${entry.os.trim()}/${entry.architecture.trim()}`;
      if (declared !== platform) {
        throw new Error(
          `Image ${ref} platform entry '${platform}' reports mismatched os/architecture '${declared}'.`
        );
      }
    }
    platformEntries = Object.entries(parsed);
  } else {
    // Handle single-platform ({ config: { Labels } }) and multi-platform ({ "linux/amd64": { config: { Labels } }, ... }).
    platformEntries = parsed.config ? [["single", parsed]] : Object.entries(parsed);
  }

  const metadata = [];
  for (const [platform, entry] of platformEntries) {
    if (!entry || typeof entry !== "object") {
      throw new Error(`Malformed platform image metadata entry for ${ref}.`);
    }
    const labels = entry?.config?.Labels;
    const versionLabel = labels?.["org.opencontainers.image.version"];
    if (typeof versionLabel !== "string" || versionLabel.trim() === "") {
      throw new Error(`Image ${ref} is missing org.opencontainers.image.version label.`);
    }
    const version = parseStableVersion(versionLabel);
    if (!version) {
      throw new Error(`Image ${ref} has non-semver org.opencontainers.image.version '${versionLabel}'.`);
    }

    const revisionLabel = labels?.["org.opencontainers.image.revision"];
    let revision = null;
    if (requireRevision) {
      if (typeof revisionLabel !== "string" || !SHA_RE.test(revisionLabel.trim())) {
        throw new Error(`Image ${ref} is missing or has invalid org.opencontainers.image.revision '${revisionLabel ?? ""}'.`);
      }
      revision = revisionLabel.trim().toLowerCase();
    } else if (typeof revisionLabel === "string" && SHA_RE.test(revisionLabel.trim())) {
      revision = revisionLabel.trim().toLowerCase();
    }

    metadata.push({ platform, version, revision });
  }

  if (metadata.length === 0) {
    throw new Error(`Image ${ref} returned no platform image metadata.`);
  }
  return metadata;
}

/** Inspects a rolling GHCR tag (:latest or :<minor>) and ensures it does not already point to a higher version. */
export function verifyRollingTagNotNewer(ref, exactVersion, { cwd = process.cwd(), execImpl = defaultExec } = {}) {
  const exact = parseStableVersion(exactVersion);
  if (!exact) {
    throw new Error(`Invalid release version '${exactVersion}'. Expected MAJOR.MINOR.PATCH.`);
  }

  const res = execImpl(
    "docker",
    ["buildx", "imagetools", "inspect", "--format", "{{json .Image}}", ref],
    cwd
  );
  if (!res.ok) {
    const detail = `${res.stderr}\n${res.stdout}`.trim();
    if (NOT_FOUND_RE.test(detail)) {
      return null;
    }
    throw new Error(`Failed to inspect rolling tag ${ref}: ${detail || "unknown error"}`);
  }

  const metadata = extractImageMetadataFromJson(res.stdout, ref, { requireRevision: false });
  for (const existing of metadata) {
    if (compareVersions(exact, existing.version) < 0) {
      throw new Error(
        `Rolling tag ${ref} already points to newer version ${existing.version.raw}; refusing to move it backwards to ${exact.raw}.`
      );
    }
  }
  return metadata[0].version;
}

/** Verifies a GHCR multi-arch image exists and every required platform matches the expected version and commit SHA. */
export function verifyExactImageIdentity(
  ref,
  { version, sha, requiredPlatforms = REQUIRED_PLATFORMS, cwd = process.cwd(), execImpl = defaultExec }
) {
  const expectedVersion = parseStableVersion(version);
  if (!expectedVersion) {
    throw new Error(`Invalid release version '${version}'. Expected MAJOR.MINOR.PATCH.`);
  }
  if (!SHA_RE.test(sha ?? "")) {
    throw new Error(`Invalid release commit SHA '${sha ?? ""}'.`);
  }

  const res = execImpl(
    "docker",
    ["buildx", "imagetools", "inspect", "--format", "{{json .Image}}", ref],
    cwd
  );
  if (!res.ok) {
    const detail = `${res.stderr}\n${res.stdout}`.trim();
    throw new Error(`Exact-version image ${ref} is missing or inaccessible: ${detail || "unknown error"}`);
  }

  const metadata = extractImageMetadataFromJson(res.stdout, ref, {
    requireRevision: true,
    requiredPlatforms,
  });
  const targetSha = sha.toLowerCase();
  for (const entry of metadata) {
    if (entry.version.raw !== expectedVersion.raw) {
      throw new Error(
        `Exact-version image ${ref} reports org.opencontainers.image.version '${entry.version.raw}', expected '${expectedVersion.raw}'.`
      );
    }
    if (entry.revision !== targetSha) {
      throw new Error(
        `Exact-version image ${ref} reports org.opencontainers.image.revision '${entry.revision}', expected '${targetSha}'.`
      );
    }
  }

  return metadata;
}

/**
 * Verifies all candidates exist with both required platforms and exact OCI identity,
 * ensures rolling tags (:latest, :<minor>) are not already at a newer version,
 * and ensures no already-published exact-version image would be overwritten with a different manifest digest.
 */
export function verifyCandidatesAndImmutability({
  images = DEFAULT_IMAGES,
  imagePrefix = "ghcr.io/naveenkharwar/ink-",
  requiredPlatforms = REQUIRED_PLATFORMS,
  sha,
  version,
  minor,
  cwd = process.cwd(),
  execImpl = defaultExec,
}) {
  const results = [];

  for (const name of images) {
    const image = `${imagePrefix}${name}`;
    const candidateRef = `${image}:candidate-${sha}`;
    const exactRef = `${image}:${version}`;
    const minorRef = `${image}:${minor}`;
    const latestRef = `${image}:latest`;

    const candidateDigest = inspectImageDigest(candidateRef, {
      allowNotFound: false,
      cwd,
      execImpl,
    });
    verifyExactImageIdentity(`${image}@${candidateDigest}`, {
      version,
      sha,
      requiredPlatforms,
      cwd,
      execImpl,
    });
    const existingExactDigest = inspectImageDigest(exactRef, {
      allowNotFound: true,
      cwd,
      execImpl,
    });

    if (existingExactDigest !== null && existingExactDigest !== candidateDigest) {
      throw new Error(
        `Immutability violation for ${exactRef}: published digest ${existingExactDigest} differs from candidate digest ${candidateDigest}. Refusing to overwrite an already-published exact release image.`
      );
    }

    // Prevent moving rolling tags backwards even if a newer promotion has not yet created its Git tag.
    verifyRollingTagNotNewer(latestRef, version, { cwd, execImpl });
    verifyRollingTagNotNewer(minorRef, version, { cwd, execImpl });

    results.push({
      name,
      image,
      candidateRef,
      candidateDigestRef: `${image}@${candidateDigest}`,
      exactRef,
      minorRef,
      latestRef,
      candidateDigest,
      alreadyPublishedExact: existingExactDigest !== null,
    });
  }

  return results;
}

/**
 * Verifies publish-release ordering against Git tags, GitHub Releases, and (by default)
 * live GHCR rolling tags and exact-version image identities, plus existing tag ownership.
 */
export async function verifyPublishOrdering({
  repo,
  token,
  sha,
  version,
  minor,
  images = DEFAULT_IMAGES,
  imagePrefix = "ghcr.io/naveenkharwar/ink-",
  verifyRegistry = true,
  apiUrl = "https://api.github.com",
  cwd = process.cwd(),
  execImpl = defaultExec,
  fetchImpl = fetch,
  log = (msg) => console.log(msg),
}) {
  const parsed = parseStableVersion(version);
  if (!parsed) {
    throw new Error(`Invalid release version '${version}'. Expected MAJOR.MINOR.PATCH.`);
  }
  const expectedMinor = `${parsed.major}.${parsed.minor}`;
  if (minor !== undefined && minor !== "" && minor !== expectedMinor) {
    throw new Error(`Minor tag '${minor}' does not match version '${version}' (expected '${expectedMinor}').`);
  }
  if (!SHA_RE.test(sha ?? "")) {
    throw new Error(`Invalid release commit SHA '${sha ?? ""}'.`);
  }

  const tagsRes = execImpl("git", ["tag", "--list", "v*"], cwd);
  if (!tagsRes.ok) {
    throw new Error(`Failed to list Git tags: ${tagsRes.stderr.trim()}`);
  }
  const tags = tagsRes.stdout.split("\n").filter((line) => line.trim().length > 0);
  const tagOrdering = verifyVersionOrdering(parsed.raw, tags, "published Git tag");
  const releaseOrdering = await verifyGithubReleaseOrdering({
    repo,
    token,
    version: parsed.raw,
    apiUrl,
    fetchImpl,
  });
  const tagCheck = verifyTagOwnership({ version: parsed.raw, sha, cwd, execImpl });

  const verifiedImages = [];
  if (verifyRegistry) {
    for (const name of images) {
      const image = `${imagePrefix}${name}`;
      verifyRollingTagNotNewer(`${image}:latest`, parsed.raw, { cwd, execImpl });
      verifyRollingTagNotNewer(`${image}:${expectedMinor}`, parsed.raw, { cwd, execImpl });
      verifyExactImageIdentity(`${image}:${parsed.raw}`, {
        version: parsed.raw,
        sha,
        cwd,
        execImpl,
      });
      verifiedImages.push(name);
    }
  }

  log(
    `Publish ordering verified for v${parsed.raw} (latest tag: ${tagOrdering.latest?.tag ?? "none"}, latest release: ${releaseOrdering.latest?.tag ?? "none"}${verifyRegistry ? `, verified GHCR images: ${verifiedImages.join(", ")}` : ""}).`
  );
  return { tagOrdering, releaseOrdering, tagCheck, verifiedImages };
}

/** Executes all pre-promotion safety checks, promotes by immutable digest, and verifies resulting digests. */
export async function verifyAndPromoteRelease({
  repo,
  token,
  sha,
  version,
  minor,
  branch = "main",
  images = DEFAULT_IMAGES,
  imagePrefix = "ghcr.io/naveenkharwar/ink-",
  apiUrl = "https://api.github.com",
  cwd = process.cwd(),
  execImpl = defaultExec,
  fetchImpl = fetch,
  log = (msg) => console.log(msg),
}) {
  const parsed = parseStableVersion(version);
  if (!parsed) {
    throw new Error(`Invalid release version '${version}'. Expected MAJOR.MINOR.PATCH.`);
  }
  const expectedMinor = `${parsed.major}.${parsed.minor}`;
  if (minor !== expectedMinor) {
    throw new Error(`Minor tag '${minor}' does not match version '${version}' (expected '${expectedMinor}').`);
  }
  if (!SHA_RE.test(sha ?? "")) {
    throw new Error(`Invalid release commit SHA '${sha ?? ""}'.`);
  }

  // 1 & 2. Strict stable semver ordering (Git tags + GitHub Releases) and existing Git tag ownership.
  // Registry rolling-tag and immutability checks run in step 4 before any GHCR tag mutation.
  const { tagOrdering, releaseOrdering, tagCheck } = await verifyPublishOrdering({
    repo,
    token,
    sha,
    version: parsed.raw,
    minor: expectedMinor,
    verifyRegistry: false,
    apiUrl,
    cwd,
    execImpl,
    fetchImpl,
    log,
  });

  // 3. Release origin validation (merged Release Please PR targeting main).
  const prOrigin = await verifyReleasePrOrigin({
    repo,
    token,
    sha,
    branch,
    apiUrl,
    fetchImpl,
  });
  log(`Release origin verified: PR #${prOrigin.prNumber} (${prOrigin.labels.join(", ")}).`);

  // 4. Candidate existence, exact-version digest immutability, and live rolling-tag ordering for all images.
  const inspected = verifyCandidatesAndImmutability({
    images,
    imagePrefix,
    sha,
    version: parsed.raw,
    minor: expectedMinor,
    cwd,
    execImpl,
  });
  for (const item of inspected) {
    log(
      item.alreadyPublishedExact
        ? `${item.exactRef} already matches candidate digest ${item.candidateDigest} (safe idempotent retry).`
        : `${item.candidateRef} verified (${item.candidateDigest}); ready to promote by immutable digest.`
    );
  }

  // 5. Promote all images using verified immutable digests, then verify every resulting tag digest.
  for (const item of inspected) {
    const promoteRes = execImpl(
      "docker",
      [
        "buildx",
        "imagetools",
        "create",
        "--tag",
        item.exactRef,
        "--tag",
        item.minorRef,
        "--tag",
        item.latestRef,
        item.candidateDigestRef,
      ],
      cwd
    );
    if (!promoteRes.ok) {
      throw new Error(`Failed to promote ${item.image}: ${promoteRes.stderr.trim() || promoteRes.stdout.trim()}`);
    }

    for (const promotedRef of [item.exactRef, item.minorRef, item.latestRef]) {
      const actualDigest = inspectImageDigest(promotedRef, {
        allowNotFound: false,
        cwd,
        execImpl,
      });
      if (actualDigest !== item.candidateDigest) {
        throw new Error(
          `Post-promotion digest mismatch for ${promotedRef}: expected ${item.candidateDigest}, got ${actualDigest}.`
        );
      }
    }
    log(`Promoted and verified ${item.image} (${item.candidateDigest}) -> :${parsed.raw}, :${expectedMinor}, :latest.`);
  }

  return { ordering: tagOrdering, releaseOrdering, tagCheck, prOrigin, inspected };
}

async function main() {
  const publishOrderingOnly = process.argv.includes("--verify-publish-ordering");
  try {
    if (publishOrderingOnly) {
      await verifyPublishOrdering({
        repo: process.env.GH_REPO ?? "",
        token: process.env.GH_TOKEN ?? "",
        sha: process.env.SHA ?? "",
        version: process.env.VERSION ?? process.env.EXACT ?? "",
        minor: process.env.MINOR,
        imagePrefix: process.env.IMAGE_PREFIX ?? "ghcr.io/naveenkharwar/ink-",
        verifyRegistry: true,
        apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com",
      });
    } else {
      await verifyAndPromoteRelease({
        repo: process.env.GH_REPO ?? "",
        token: process.env.GH_TOKEN ?? "",
        sha: process.env.SHA ?? "",
        version: process.env.EXACT ?? "",
        minor: process.env.MINOR ?? "",
        branch: process.env.BRANCH ?? "main",
        imagePrefix: process.env.IMAGE_PREFIX ?? "ghcr.io/naveenkharwar/ink-",
        apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com",
      });
    }
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
