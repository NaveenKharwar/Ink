import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const MANIFEST_PATH = resolve(ROOT, ".release-please-manifest.json");
const VERSION_PATH = resolve(ROOT, "version.txt");
const CHANGELOG_PATH = resolve(ROOT, "CHANGELOG.md");
const NOTES_PATH = resolve(ROOT, "apps/web/public/release-notes.json");
const SEMVER_RE = /^\d+\.\d+\.\d+$/;

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Extracts plain-language draft bullets from a version's section in CHANGELOG.md. */
function draftFromChangelog(version, changelogText) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const headerRe = new RegExp(`^## \\[${escaped}\\][^\\n]*$|^## ${escaped}\\b[^\\n]*$`, "m");
  const match = headerRe.exec(changelogText);
  if (!match) return [];

  const rest = changelogText.slice(match.index + match[0].length);
  const nextSection = rest.search(/^## /m);
  const section = nextSection === -1 ? rest : rest.slice(0, nextSection);

  const bullets = [];
  for (const line of section.split("\n")) {
    const item = line.match(/^\*\s+(.*)$/);
    if (!item) continue;
    let text = item[1]
      .replace(/^\*\*[^*]+:\*\*\s*/, "") // strip conventional commit scope
      .replace(/\s*\(\[#\d+\]\([^)]+\)\)/g, "") // strip PR link
      .replace(/\s*\(\[[0-9a-f]{7,}\]\([^)]+\)\)/g, "") // strip commit link
      .trim();
    if (!text) continue;
    text = text.charAt(0).toUpperCase() + text.slice(1);
    if (!/[.!?]$/.test(text)) text += ".";
    bullets.push(text);
  }
  return bullets;
}

function validateNotes(notes, manifestVersion) {
  if (!notes || typeof notes !== "object" || Array.isArray(notes)) {
    throw new Error("apps/web/public/release-notes.json must be a JSON object keyed by version.");
  }
  for (const [ver, items] of Object.entries(notes)) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error(`release-notes.json["${ver}"] must be a non-empty array of plain sentences.`);
    }
    for (const item of items) {
      if (typeof item !== "string" || item.trim().length === 0) {
        throw new Error(`release-notes.json["${ver}"] contains an empty entry.`);
      }
      if (/\(#\d+\)|\[[0-9a-f]{7,}\]/i.test(item)) {
        throw new Error(`release-notes.json["${ver}"] must not contain PR numbers or commit hashes: "${item}"`);
      }
    }
  }
  if (!Array.isArray(notes[manifestVersion]) || notes[manifestVersion].length === 0) {
    const drafts = draftFromChangelog(manifestVersion, readFileSync(CHANGELOG_PATH, "utf8"));
    const hint = drafts.length
      ? `\nRun \`pnpm release:notes\` to draft from CHANGELOG.md:\n${JSON.stringify({ [manifestVersion]: drafts }, null, 2)}`
      : `\nAdd plain-language bullets for "${manifestVersion}" to apps/web/public/release-notes.json.`;
    throw new Error(`Missing writer-facing release notes for ${manifestVersion}.${hint}`);
  }
}

const mode = process.argv[2] ?? "--check";
const manifest = readJson(MANIFEST_PATH);
const manifestVersion = manifest["."];
if (typeof manifestVersion !== "string" || !SEMVER_RE.test(manifestVersion)) {
  throw new Error("Missing or invalid MAJOR.MINOR.PATCH '.' version in .release-please-manifest.json.");
}

const notes = readJson(NOTES_PATH);

if (mode === "--check") {
  const versionTxt = readFileSync(VERSION_PATH, "utf8").trim();
  if (!SEMVER_RE.test(versionTxt)) {
    throw new Error(`version.txt must contain MAJOR.MINOR.PATCH (found "${versionTxt}").`);
  }
  if (versionTxt !== manifestVersion) {
    throw new Error(
      `Version mismatch: version.txt (${versionTxt}) does not match .release-please-manifest.json (${manifestVersion}).`
    );
  }
  validateNotes(notes, manifestVersion);
  console.log(`release-notes.json OK (current manifest and version.txt ${manifestVersion} present).`);
} else if (mode === "--draft") {
  if (Array.isArray(notes[manifestVersion]) && notes[manifestVersion].length > 0) {
    console.log(`release-notes.json already has notes for ${manifestVersion}.`);
    process.exit(0);
  }
  const drafts = draftFromChangelog(manifestVersion, readFileSync(CHANGELOG_PATH, "utf8"));
  if (drafts.length === 0) {
    console.error(`No bullets found for ${manifestVersion} in CHANGELOG.md.`);
    process.exit(1);
  }
  const updated = { [manifestVersion]: drafts, ...notes };
  writeFileSync(NOTES_PATH, `${JSON.stringify(updated, null, 2)}\n`);
  console.log(`Drafted ${drafts.length} release note(s) for ${manifestVersion} in apps/web/public/release-notes.json. Review and polish before merging.`);
} else {
  console.error(`Unknown flag: ${mode}. Use --check or --draft.`);
  process.exit(1);
}
