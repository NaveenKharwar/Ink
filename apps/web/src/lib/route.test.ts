import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allAddress,
  parseAllQuery,
  parseFilesQuery,
  parsePdfQuery,
  parsePictureQuery,
  parsePieceQuery,
  parseRoute,
  pdfAddress,
  pictureAddress,
  pieceAddress,
  searchIsOpen,
  withFilesQuery,
  withPieceQuery,
  withSearch
} from "./route";

const ID = "3f0c7a52-8b1e-4d2a-9c3e-5a6b7c8d9e01";
const OTHER_ID = "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

test("the root is a blank page", () => {
  assert.deepEqual(parseRoute("/"), { kind: "new" });
  assert.deepEqual(parseRoute("/index.html"), { kind: "new" });
});

test("an address the app does not know is unknown, not a blank page", () => {
  for (const path of ["/whatever", "/p", "/p/", "/alll", "/profil", "/settings", "/a/b/c", "//"]) {
    assert.deepEqual(parseRoute(path), { kind: "unknown" }, path);
  }
});

test("/p/<id> opens that piece", () => {
  assert.deepEqual(parseRoute(pieceAddress(ID)), { kind: "piece", id: ID });
  assert.deepEqual(parseRoute(`/p/${ID}/`), { kind: "piece", id: ID });
  assert.deepEqual(parseRoute(`/p/${ID.toUpperCase()}`), { kind: "piece", id: ID });
});

test("/p/ with something that is not an id is missing, not a blank page", () => {
  assert.deepEqual(parseRoute("/p/not-an-id"), { kind: "missing" });
  assert.deepEqual(parseRoute(`/p/${ID}/extra`), { kind: "unknown" });
});

test("/all is All writing", () => {
  assert.deepEqual(parseRoute("/all"), { kind: "all" });
  assert.deepEqual(parseRoute("/all/"), { kind: "all" });
  assert.deepEqual(parseRoute("/allx"), { kind: "unknown" });
});

test("/profile is the writer's Profile", () => {
  assert.deepEqual(parseRoute("/profile"), { kind: "profile" });
  assert.deepEqual(parseRoute("/profile/"), { kind: "profile" });
  assert.deepEqual(parseRoute("/profiles"), { kind: "unknown" });
});

test("/files is the Files library and /pictures remains a link to it", () => {
  assert.deepEqual(parseRoute("/files"), { kind: "pictures" });
  assert.deepEqual(parseRoute("/pictures"), { kind: "pictures" });
  assert.deepEqual(parseRoute("/pictures/"), { kind: "pictures" });
  assert.deepEqual(parseRoute("/pictures/x"), { kind: "unknown" });
});

test("All writing's narrowing is read from the address", () => {
  assert.deepEqual(parseAllQuery(""), { season: null, filter: null, style: null });
  assert.deepEqual(parseAllQuery("?season=2025-winter"), { season: "2025-Winter", filter: null, style: null });
  assert.deepEqual(parseAllQuery("?season=2026-MONSOON&style=notes"), { season: "2026-Monsoon", filter: null, style: "notes" });
  assert.deepEqual(parseAllQuery("?filter=draft&style=poem"), { season: null, filter: "draft", style: "poem" });
  assert.deepEqual(parseAllQuery("?filter=finished"), { season: null, filter: "finished", style: null });
});

test("a season and Drafts or Finished are never on at once, and anything unknown is left out", () => {
  assert.deepEqual(parseAllQuery("?season=2025-winter&filter=draft"), { season: "2025-Winter", filter: null, style: null });
  assert.deepEqual(parseAllQuery("?season=winter&filter=published&style=essay"), { season: null, filter: null, style: null });
  assert.deepEqual(parseAllQuery("?season=2025-<b>&style=Notes"), { season: null, filter: null, style: null });
});

test("All writing's address holds only what it is narrowed to", () => {
  assert.equal(allAddress(), "/all");
  assert.equal(allAddress({ season: "2025-Winter" }), "/all?season=2025-winter");
  assert.equal(allAddress({ season: "2025-Winter", filter: "draft", style: "notes" }), "/all?season=2025-winter&style=notes");
  assert.equal(allAddress({ filter: "finished", style: "poem" }), "/all?filter=finished&style=poem");
  for (const q of [{ season: "2026-Monsoon", style: "notes" as const }, { filter: "draft" as const }]) {
    assert.deepEqual(parseAllQuery(allAddress(q).replace("/all", "")), { season: null, filter: null, style: null, ...q });
  }
});

test("one open picture is in the Pictures address as ?id=", () => {
  assert.equal(pictureAddress(ID), `/files?id=${ID}`);
  assert.equal(parsePictureQuery(`?id=${ID}`), ID);
  assert.equal(parsePictureQuery(`?id=${ID.toUpperCase()}`), ID);
  assert.equal(parsePictureQuery("?id=not-an-id"), null);
  assert.equal(parsePictureQuery(""), null);
});

test("search open is one word in the address, never what was typed", () => {
  assert.equal(withSearch("", true), "?search");
  assert.equal(withSearch("?style=notes", true), "?style=notes&search");
  assert.equal(withSearch("?style=notes&search", true), "?style=notes&search");
  assert.equal(withSearch("?style=notes&search", false), "?style=notes");
  assert.equal(withSearch("?search", false), "");
  assert.equal(searchIsOpen("?filter=draft&search"), true);
  assert.equal(searchIsOpen("?filter=draft"), false);
  // The rest of the address still reads the same with search open.
  assert.deepEqual(parseAllQuery("?style=notes&search"), { season: null, filter: null, style: "notes" });
});

test("piece query parses focus, study, page, history, version, and view with safe defaults", () => {
  assert.deepEqual(parsePieceQuery(""), { focus: false, study: null, page: 1, history: false, version: null, view: "changes" });
  assert.deepEqual(parsePieceQuery("?focus=1"), { focus: true, study: null, page: 1, history: false, version: null, view: "changes" });
  assert.deepEqual(parsePieceQuery(`?focus=1&study=${ID.toUpperCase()}&page=4`), {
    focus: true,
    study: ID,
    page: 4,
    history: false,
    version: null,
    view: "changes"
  });
  assert.deepEqual(parsePieceQuery(`?history=1&version=${OTHER_ID.toUpperCase()}&view=clean`), {
    focus: false,
    study: null,
    page: 1,
    history: true,
    version: OTHER_ID,
    view: "clean"
  });
  assert.deepEqual(parsePieceQuery("?history=1&version=live"), {
    focus: false,
    study: null,
    page: 1,
    history: true,
    version: "live",
    view: "changes"
  });
});

test("piece query rejects invalid values and enforces mutual exclusion", () => {
  assert.deepEqual(parsePieceQuery("?focus=true&study=nope&page=-2&history=yes&version=bad&view=diff"), {
    focus: false,
    study: null,
    page: 1,
    history: false,
    version: null,
    view: "changes"
  });
  assert.deepEqual(parsePieceQuery(`?study=${ID}&page=0`), { focus: false, study: ID, page: 1, history: false, version: null, view: "changes" });
  assert.deepEqual(parsePieceQuery(`?study=${ID}&page=2.5`), { focus: false, study: ID, page: 1, history: false, version: null, view: "changes" });
  assert.deepEqual(parsePieceQuery(`?study=${ID}&page=99999999`), { focus: false, study: ID, page: 1, history: false, version: null, view: "changes" });
  assert.deepEqual(parsePieceQuery("?page=3"), { focus: false, study: null, page: 1, history: false, version: null, view: "changes" });
  assert.deepEqual(parsePieceQuery(`?version=${ID}&view=clean`), { focus: false, study: null, page: 1, history: false, version: null, view: "changes" });
  // History wins when both study and history are present.
  assert.deepEqual(parsePieceQuery(`?focus=1&study=${ID}&page=3&history=1&version=live&view=clean`), {
    focus: true,
    study: null,
    page: 1,
    history: true,
    version: "live",
    view: "clean"
  });
});

test("withPieceQuery omits defaults, preserves unrelated params and search flag, and keeps mutual exclusion", () => {
  assert.equal(withPieceQuery("", { focus: true }), "?focus=1");
  assert.equal(withPieceQuery("?focus=1", { focus: false }), "");
  assert.equal(withPieceQuery("?studyPreview=1&focus=1", { study: ID, page: 1 }), "?studyPreview=1&focus=1&study=" + ID);
  assert.equal(withPieceQuery(`?studyPreview=1&study=${ID}&search`, { page: 5 }), `?studyPreview=1&study=${ID}&page=5&search`);
  assert.equal(withPieceQuery(`?study=${ID}&page=5`, { page: 1 }), `?study=${ID}`);
  assert.equal(withPieceQuery(`?focus=1&study=${ID}&page=3`, { history: true }), "?focus=1&history=1");
  assert.equal(withPieceQuery("?focus=1&history=1", { version: OTHER_ID, view: "clean" }), `?focus=1&history=1&version=${OTHER_ID}&view=clean`);
  assert.equal(withPieceQuery(`?history=1&version=${OTHER_ID}&view=clean`, { history: false }), "");
  assert.equal(withPieceQuery("?history=1&version=live&view=clean", { study: ID, page: 2 }), `?study=${ID}&page=2`);
  assert.equal(withPieceQuery(`?history=1&view=clean`, { view: "changes" }), "?history=1");
});

test("Files query parses filters, picture and pdf viewers, and pdf page position", () => {
  assert.deepEqual(parseFilesQuery(""), { filter: "all", pictureId: null, pdfId: null, page: 1 });
  assert.deepEqual(parseFilesQuery("?filter=used"), { filter: "used", pictureId: null, pdfId: null, page: 1 });
  assert.deepEqual(parseFilesQuery("?filter=unused"), { filter: "unused", pictureId: null, pdfId: null, page: 1 });
  assert.deepEqual(parseFilesQuery("?filter=pdf"), { filter: "pdf", pictureId: null, pdfId: null, page: 1 });
  assert.deepEqual(parseFilesQuery("?filter=all"), { filter: "all", pictureId: null, pdfId: null, page: 1 });
  assert.deepEqual(parseFilesQuery("?filter=bogus"), { filter: "all", pictureId: null, pdfId: null, page: 1 });
  assert.deepEqual(parseFilesQuery(`?filter=pdf&pdf=${ID.toUpperCase()}&page=3`), { filter: "pdf", pictureId: null, pdfId: ID, page: 3 });
  assert.deepEqual(parseFilesQuery(`?filter=used&id=${ID}&page=3`), { filter: "used", pictureId: ID, pdfId: null, page: 1 });
  // PDF takes precedence when both pdf and id are present.
  assert.deepEqual(parseFilesQuery(`?pdf=${ID}&id=${OTHER_ID}&page=2`), { filter: "all", pictureId: null, pdfId: ID, page: 2 });
  assert.equal(parsePdfQuery(`?pdf=${ID}`), ID);
  assert.equal(pdfAddress(ID), `/files?pdf=${ID}`);
  assert.equal(pdfAddress(ID, "?filter=pdf&studyPreview=1", 4), `/files?studyPreview=1&filter=pdf&pdf=${ID}&page=4`);
  assert.equal(pictureAddress(ID, "?filter=used&search"), `/files?filter=used&id=${ID}&search`);
});

test("withFilesQuery preserves unrelated params, omits defaults, and clears incompatible viewers", () => {
  assert.equal(withFilesQuery("?studyPreview=1", { filter: "pdf" }), "?studyPreview=1&filter=pdf");
  assert.equal(withFilesQuery("?filter=pdf", { filter: "all" }), "");
  assert.equal(withFilesQuery(`?filter=used&id=${ID}`, { pdfId: OTHER_ID, page: 3 }), `?filter=used&pdf=${OTHER_ID}&page=3`);
  assert.equal(withFilesQuery(`?filter=used&pdf=${OTHER_ID}&page=3`, { pictureId: ID }), `?filter=used&id=${ID}`);
  assert.equal(withFilesQuery(`?pdf=${ID}&page=3&search`, { page: 1 }), `?pdf=${ID}&search`);
  assert.equal(withFilesQuery(`?filter=pdf&pdf=${ID}&page=3`, { pdfId: null }), "?filter=pdf");
});

