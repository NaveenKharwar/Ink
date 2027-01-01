import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

/** Increments the patch component of a MAJOR.MINOR.PATCH version string. */
export function nextPatchVersion(current) {
  const match = SEMVER_RE.exec(String(current ?? "").trim());
  if (!match) throw new Error(`Invalid semantic version: "${current}"`);
  const [, major, minor, patch] = match;
  return {
    current: `${major}.${minor}.${patch}`,
    next: `${major}.${minor}.${Number(patch) + 1}`,
    major,
    minor,
    patch: String(Number(patch) + 1),
  };
}

/** Converts a Conventional Commit PR title into a plain writer-facing sentence without PR/commit hashes. */
export function formatReleaseNote(prTitle) {
  let text = String(prTitle ?? "").trim();
  // Strip Conventional Commit prefix such as "fix(api)!: " or "feat: "
  text = text.replace(/^[a-z]+(?:\([^)]+\))?!?:\s*/i, "");
  // Strip PR numbers (#123) and short/full commit hashes ([abcdef1])
  text = text.replace(/\s*\(#\d+\)/g, "").replace(/\s*\[[0-9a-f]{7,}\]/gi, "").trim();
  if (!text) text = "Fix a production issue";
  text = text.charAt(0).toUpperCase() + text.slice(1);
  if (!/[.!?]$/.test(text)) text += ".";
  return text;
}

/** Inserts a new patch release section into CHANGELOG.md matching Release Please formatting. */
export function prependChangelog(changelog, { current, next, date, repo, note, prNumber, sha }) {
  const compareUrl = `https://github.com/${repo}/compare/v${current}...v${next}`;
  const prSuffix = prNumber ? ` ([#${prNumber}](https://github.com/${repo}/issues/${prNumber}))` : "";
  const shaSuffix = sha ? ` ([${sha.slice(0, 7)}](https://github.com/${repo}/commit/${sha}))` : "";
  const section = [
    `## [${next}](${compareUrl}) (${date})`,
    "",
    "",
    "### Bug Fixes",
    "",
    `* ${note.replace(/\.$/, "")}${prSuffix}${shaSuffix}`,
    "",
  ].join("\n");

  const headerMatch = /^# Changelog\r?\n\r?\n?/m.exec(changelog);
  if (headerMatch) {
    const idx = headerMatch.index + headerMatch[0].length;
    return `${changelog.slice(0, idx)}${section}\n${changelog.slice(idx)}`;
  }
  return `# Changelog\n\n${section}\n${changelog}`;
}

/** Applies a patch release bump across version.txt, .release-please-manifest.json, release-notes.json, and CHANGELOG.md. */
export function applyHotfixBump({ root, prTitle, prNumber = "", sha = "", repo = "NaveenKharwar/Ink", date = new Date().toISOString().slice(0, 10) }) {
  const versionPath = resolve(root, "version.txt");
  const manifestPath = resolve(root, ".release-please-manifest.json");
  const notesPath = resolve(root, "apps/web/public/release-notes.json");
  const changelogPath = resolve(root, "CHANGELOG.md");

  const versionTxt = readFileSync(versionPath, "utf8").trim();
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest["."] !== versionTxt) {
    throw new Error(`Version mismatch: version.txt (${versionTxt}) !== .release-please-manifest.json (${manifest["."]})`);
  }

  const bump = nextPatchVersion(versionTxt);
  const note = formatReleaseNote(prTitle);
  const notes = JSON.parse(readFileSync(notesPath, "utf8"));
  const updatedNotes = { [bump.next]: [note], ...notes };
  const updatedChangelog = prependChangelog(readFileSync(changelogPath, "utf8"), {
    current: bump.current,
    next: bump.next,
    date,
    repo,
    note,
    prNumber: String(prNumber ?? "").trim(),
    sha: String(sha ?? "").trim(),
  });

  writeFileSync(versionPath, `${bump.next}\n`, "utf8");
  writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, ".": bump.next }, null, 2)}\n`, "utf8");
  writeFileSync(notesPath, `${JSON.stringify(updatedNotes, null, 2)}\n`, "utf8");
  writeFileSync(changelogPath, updatedChangelog, "utf8");

  return { ...bump, note };
}

function main() {
  const root = resolve(import.meta.dirname, "..");
  const result = applyHotfixBump({
    root,
    prTitle: process.env.PR_TITLE ?? "",
    prNumber: process.env.PR_NUMBER ?? "",
    sha: process.env.MERGE_SHA ?? "",
    repo: process.env.GH_REPO || "NaveenKharwar/Ink",
  });
  console.log(JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
