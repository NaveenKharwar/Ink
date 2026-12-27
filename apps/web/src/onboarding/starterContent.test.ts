import assert from "node:assert/strict";
import { test } from "node:test";
import { META_FIELD, fromBase64, ydocPictureIds, ydocToEditorDoc, ydocToMeta, type PieceCover, type SyncPieceInput } from "@ink/schemas";
import * as Y from "yjs";
import { COVER_ASPECT } from "../lib/coverLayout";
import {
  buildStarterDoc,
  createStarterIds,
  defaultCoverCrop,
  importStarterContent,
  STARTER_PIECES,
  starterImageForScheme,
  type StarterProgress
} from "./starterContent";

function collectText(node: { text?: string; content?: Array<unknown> }): string {
  const own = node.text ?? "";
  const children = (node.content ?? []).map((child) => collectText(child as { text?: string; content?: Array<unknown> })).join(" ");
  return `${own} ${children}`.trim();
}

test("starterImageForScheme maps each onboarding scheme to its matching seasonal painting", () => {
  assert.equal(starterImageForScheme("paper"), "/seasons/spring.webp");
  assert.equal(starterImageForScheme("night"), "/seasons/monsoon.webp");
  assert.equal(starterImageForScheme("saffron"), "/seasons/autumn.webp");
});

test("defaultCoverCrop matches Ink's banner aspect ratio for portrait and wide images", () => {
  const monsoon = defaultCoverCrop(1000, 667);
  const renderedAspect = (1000 * monsoon.width) / (667 * monsoon.height);
  assert.ok(Math.abs(renderedAspect - COVER_ASPECT) < 0.01);
  assert.equal(monsoon.width, 100);
  assert.ok(monsoon.y > 0 && monsoon.height < 100);

  const panoramic = defaultCoverCrop(4000, 1000);
  const panAspect = (4000 * panoramic.width) / (1000 * panoramic.height);
  assert.ok(Math.abs(panAspect - COVER_ASPECT) < 0.01);
  assert.equal(panoramic.height, 100);
  assert.ok(panoramic.x > 0 && panoramic.width < 100);
});

test("starter docs decode cleanly with expected styles, cover, and inline note picture", () => {
  const pictureId = "11111111-1111-4111-8111-111111111111";
  const cover = { id: pictureId, crop: { x: 0, y: 0, width: 100, height: 100 }, style: "crisp" as const };

  for (const [key, expectedStyle] of [
    ["poem", "poem"],
    ["story", "story"],
    ["note", "notes"]
  ] as const) {
    const update = buildStarterDoc(STARTER_PIECES[key], pictureId, cover);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, update);

    const meta = ydocToMeta(doc);
    assert.equal(meta.style, expectedStyle);
    assert.equal(meta.title, STARTER_PIECES[key].title);

    const pictureIds = ydocPictureIds(doc);
    assert.deepEqual(pictureIds, [pictureId]);

    const editorDoc = ydocToEditorDoc(doc);
    const fullText = `${meta.title ?? ""} ${collectText(editorDoc)}`;
    assert.doesNotMatch(fullText, /\bAI\b/, `${key} should never mention AI`);
    assert.doesNotMatch(fullText, /!/, `${key} should avoid exclamation marks`);

    if (key === "note") {
      const hasInlinePicture = (editorDoc.content ?? []).some(
        (node) => node.type === "picture" && node.attrs?.id === pictureId
      );
      assert.equal(hasInlinePicture, true, "guide note should include inline picture node");
      assert.match(fullText, /Study Space/);
      assert.match(fullText, /WCAG 2\.2 Level AA/);
      assert.match(fullText, /Naveen/);
      assert.doesNotMatch(fullText, /—/, "guide note should avoid em dashes");
    }
  }
});

test("starter import retries both covers with stable IDs and gives the welcome note a dedicated cover", async () => {
  const ids = createStarterIds(() => "22222222-2222-4222-8222-222222222222");
  ids.welcomeCoverId = "66666666-6666-4666-8666-666666666666";
  ids.poemId = "33333333-3333-4333-8333-333333333333";
  ids.storyId = "44444444-4444-4444-8444-444444444444";
  ids.noteId = "55555555-5555-4555-8555-555555555555";

  const order: string[] = [];
  const progress: StarterProgress[] = [];
  const synced: Array<{ id: string; input: SyncPieceInput }> = [];

  let failWelcomeUpload = true;
  const run = () => importStarterContent(ids, (update) => progress.push(update), {
    scheme: "saffron",
    fetchImage: async (path) => {
      order.push(`fetch:${path}`);
      return new Blob([path], { type: "image/webp" });
    },
    uploadPicture: async (file, id) => {
      order.push(`upload:${await file.text()}:${id}`);
      return {
        id,
        uploaded: failWelcomeUpload && id === ids.welcomeCoverId
          ? Promise.reject(new Error("Upload unavailable"))
          : Promise.resolve()
      };
    },
    getPreview: () => "data:image/webp;base64,AA==",
    syncPiece: async (id, input) => {
      order.push(id);
      synced.push({ id, input });
    }
  });

  const uploads = [
    "fetch:/seasons/autumn.webp",
    "fetch:/onboarding/welcome-cover.webp",
    `upload:/seasons/autumn.webp:${ids.pictureId}`,
    `upload:/onboarding/welcome-cover.webp:${ids.welcomeCoverId}`
  ];
  await assert.rejects(run(), /Upload unavailable/);
  assert.deepEqual(order, uploads);
  assert.equal(synced.length, 0);

  failWelcomeUpload = false;
  order.length = 0;
  const result = await run();
  assert.deepEqual(order, [...uploads, ids.poemId, ids.storyId, ids.noteId]);
  assert.deepEqual(result, ids);
  assert.equal(progress[progress.length - 1]?.percent, 100);
  assert.equal(synced.length, 3);
  for (const item of synced) {
    assert.equal(item.input.stateVector, "AA==");
    assert.ok(item.input.update);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, fromBase64(item.input.update));
    const isNote = item.id === ids.noteId;
    const expectedCover = isNote ? ids.welcomeCoverId : ids.pictureId;
    const savedCover = doc.getMap(META_FIELD).get("cover") as PieceCover | undefined;
    assert.equal(savedCover?.id, expectedCover);
    assert.equal(savedCover?.style, isNote ? "deckled" : "crisp");
    assert.deepEqual(new Set(ydocPictureIds(doc)), new Set(isNote ? [ids.pictureId, expectedCover] : [expectedCover]));
    if (isNote) {
      assert.deepEqual(savedCover?.crop, { x: 0, y: 0, width: 100, height: 100 });
    }
  }
});
