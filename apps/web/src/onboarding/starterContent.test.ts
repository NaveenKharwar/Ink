import assert from "node:assert/strict";
import { test } from "node:test";
import { fromBase64, ydocPictureIds, ydocToEditorDoc, ydocToMeta, type SyncPieceInput } from "@ink/schemas";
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

test("importStarterContent uploads picture once then syncs poem, story, and note with progress", async () => {
  const ids = createStarterIds(() => "22222222-2222-4222-8222-222222222222");
  ids.poemId = "33333333-3333-4333-8333-333333333333";
  ids.storyId = "44444444-4444-4444-8444-444444444444";
  ids.noteId = "55555555-5555-4555-8555-555555555555";

  const order: string[] = [];
  const progress: StarterProgress[] = [];
  const synced: Array<{ id: string; input: SyncPieceInput }> = [];

  const result = await importStarterContent(
    ids,
    (update) => progress.push(update),
    {
      scheme: "saffron",
      fetchImage: async (path) => {
        order.push(`fetch:${path}`);
        return new Blob(["fake"], { type: "image/webp" });
      },
      uploadPicture: async () => {
        order.push("upload");
        return { id: "66666666-6666-4666-8666-666666666666", uploaded: Promise.resolve() };
      },
      getPreview: () => "data:image/webp;base64,AA==",
      syncPiece: async (id, input) => {
        order.push(id);
        synced.push({ id, input });
      }
    }
  );

  assert.deepEqual(order, ["fetch:/seasons/autumn.webp", "upload", ids.poemId, ids.storyId, ids.noteId]);
  assert.equal(result.pictureId, "66666666-6666-4666-8666-666666666666");
  assert.equal(progress[progress.length - 1]?.percent, 100);
  assert.equal(synced.length, 3);
  for (const item of synced) {
    assert.equal(item.input.stateVector, "AA==");
    assert.ok(item.input.update);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, fromBase64(item.input.update));
    assert.deepEqual(ydocPictureIds(doc), ["66666666-6666-4666-8666-666666666666"]);
    const savedCover = doc.getMap("meta").get("cover") as { style?: string } | undefined;
    assert.equal(savedCover?.style, item.id === ids.noteId ? "deckled" : "crisp");
  }
});
