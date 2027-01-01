import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { applyHotfixBump, formatReleaseNote, nextPatchVersion } from "./hotfix-release.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const tempDirs = [];

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), "ink-hotfix-"));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("hotfix-release helper", () => {
  test("increments patch version and rejects invalid semver", () => {
    assert.deepEqual(nextPatchVersion("0.18.1"), {
      current: "0.18.1",
      next: "0.18.2",
      major: "0",
      minor: "18",
      patch: "2",
    });
    assert.throws(() => nextPatchVersion("v0.18.1"), /Invalid semantic version/);
  });

  test("formats PR title into clean writer-facing note without PR numbers or commit hashes", () => {
    assert.equal(formatReleaseNote("fix(api): allow trusted private suffix hosts for embedder"), "Allow trusted private suffix hosts for embedder.");
    assert.equal(formatReleaseNote("fix!: prevent crash on startup (#183) [99cc595]"), "Prevent crash on startup.");
    assert.equal(formatReleaseNote(""), "Fix a production issue.");
  });

  test("applies patch bump that passes release-notes.mjs --check and release-notes.sh extraction", () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "apps/web/public"), { recursive: true });
    mkdirSync(join(dir, "scripts"), { recursive: true });
    copyFileSync(resolve(REPO_ROOT, "scripts/release-notes.mjs"), join(dir, "scripts/release-notes.mjs"));

    writeFileSync(join(dir, "version.txt"), "0.18.1\n", "utf8");
    writeFileSync(join(dir, ".release-please-manifest.json"), '{".": "0.18.1"}\n', "utf8");
    writeFileSync(join(dir, "apps/web/public/release-notes.json"), '{"0.18.1": ["Existing note."]}\n', "utf8");
    writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n\n## [0.18.1](https://github.com/NaveenKharwar/Ink/compare/v0.18.0...v0.18.1) (2026-12-31)\n\n### Bug Fixes\n\n* existing fix\n", "utf8");

    const bump = applyHotfixBump({
      root: dir,
      prTitle: "fix(api): allow trusted private hosts (#183)",
      prNumber: "183",
      sha: "99cc5959bb5d3dd432040189cbc819000a3b93b2",
      date: "2027-01-01",
    });
    assert.equal(bump.next, "0.18.2");
    assert.equal(bump.note, "Allow trusted private hosts.");
    assert.equal(readFileSync(join(dir, "version.txt"), "utf8").trim(), "0.18.2");

    const check = spawnSync(process.execPath, [join(dir, "scripts/release-notes.mjs"), "--check"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(check.status, 0, check.stderr);

    const extract = spawnSync("bash", [resolve(REPO_ROOT, ".github/release-notes.sh"), "0.18.2", join(dir, "CHANGELOG.md")], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(extract.status, 0, extract.stderr);
    assert.match(extract.stdout, /Allow trusted private hosts/);
  });
});
