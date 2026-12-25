import {
  EDITOR_FIELD,
  PICTURE_NODE,
  STUDY_DOCUMENTS_FIELD,
  STUDY_SHEETS_FIELD,
  parseStudyScene,
  studyAttachmentDeleted,
  studyDocument,
  studyEntries,
  studySheet,
  type EditorDoc,
  type EditorNode,
  type VersionReason,
  type VersionStudyBlock
} from "@ink/schemas";
import { createHash } from "node:crypto";
import * as Y from "yjs";

export const VERSION_CAP = 30;
export const MAX_PRE_RESTORE = 8;
export const VERSION_GAP_MS = 5 * 60_000;
export const LARGE_DELETE_MIN_CHARS = 100;
export const LARGE_DELETE_RATIO = 0.3;
export const LARGE_DELETE_COOLDOWN_MS = 2 * 60_000;
export const CHECKPOINT_MIN_CHARS = 40;
export const CHECKPOINT_MIN_RATIO = 0.1;

const DAY_MS = 24 * 60 * 60_000;
const MONTH_MS = 30 * DAY_MS;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonicalize(v);
    }
    return out;
  }
  return value;
}

function studyLayoutFor<T extends object>(doc: Y.Doc, id: string, attachment: T): T {
  const fields = studyEntries(doc, id).flatMap(({ edit }) => (edit?.kind === "layout" ? [edit.value] : []));
  return Object.assign({}, attachment, ...fields);
}

function studyBlockIndexFor(doc: Y.Doc, anchor: number[] | undefined): number | undefined {
  if (!anchor?.length) return undefined;
  try {
    const position = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(Uint8Array.from(anchor)), doc);
    if (position?.type === doc.getXmlFragment(EDITOR_FIELD)) return position.index;
  } catch {
    return undefined;
  }
  return undefined;
}

function latestSheetSceneFor(doc: Y.Doc, id: string, legacy: string | undefined): string | undefined {
  const scenes = studyEntries(doc, id)
    .sort((a, b) => a.key.localeCompare(b.key))
    .flatMap(({ edit }) => (edit?.kind === "scene" && parseStudyScene(edit.value) ? [edit.value] : []));
  const value = scenes.at(-1) ?? (legacy && parseStudyScene(legacy) ? legacy : undefined);
  return value && value.length <= 100_000 ? value : undefined;
}

/** Extracts lightweight PDF and Rough sheet attachment refs (presence, name, position, recoverable metadata) from a Y.Doc. */
export function extractStudyBlocks(doc: Y.Doc): VersionStudyBlock[] {
  const blocks: VersionStudyBlock[] = [];
  for (const [id, raw] of doc.getMap(STUDY_DOCUMENTS_FIELD).entries()) {
    if (studyAttachmentDeleted(doc, id)) continue;
    const parsed = studyDocument.safeParse(raw);
    if (!parsed.success) continue;
    const laid = studyLayoutFor(doc, id, parsed.data);
    const blockIndex = studyBlockIndexFor(doc, laid.anchor);
    blocks.push({
      id,
      kind: "pdf",
      name: laid.name,
      documentId: laid.id,
      bytes: laid.bytes,
      ...(blockIndex !== undefined ? { blockIndex } : {}),
      ...(laid.anchor ? { anchor: laid.anchor } : {}),
      ...(laid.order !== undefined ? { order: laid.order } : {})
    });
  }
  for (const [id, raw] of doc.getMap(STUDY_SHEETS_FIELD).entries()) {
    if (studyAttachmentDeleted(doc, id)) continue;
    const parsed = studySheet.safeParse(raw);
    if (!parsed.success) continue;
    const laid = studyLayoutFor(doc, id, parsed.data);
    const blockIndex = studyBlockIndexFor(doc, laid.anchor);
    const scene = latestSheetSceneFor(doc, id, parsed.data.scene);
    blocks.push({
      id,
      kind: "sheet",
      name: laid.name,
      ...(scene ? { scene } : {}),
      ...(blockIndex !== undefined ? { blockIndex } : {}),
      ...(laid.anchor ? { anchor: laid.anchor } : {}),
      ...(laid.order !== undefined ? { order: laid.order } : {})
    });
  }
  blocks.sort((a, b) => a.id.localeCompare(b.id));
  return blocks;
}

export function extractStudyBlocksFromBytes(state: Uint8Array | null): VersionStudyBlock[] {
  if (!state?.length) return [];
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    return extractStudyBlocks(doc);
  } catch {
    return [];
  } finally {
    doc.destroy();
  }
}

/** Stable SHA-256 digest of a piece's title, editor document, and attached Study block metadata. */
export function versionContentHash(
  title: string | null,
  content: EditorDoc,
  studyBlocks: VersionStudyBlock[] = []
): string {
  const hashedBlocks = studyBlocks.map((b) =>
    b.scene ? { ...b, scene: createHash("sha256").update(b.scene).digest("hex") } : b
  );
  return createHash("sha256")
    .update(JSON.stringify(canonicalize({ title: title ?? null, content, studyBlocks: hashedBlocks })))
    .digest("hex");
}

function hasPictureNode(nodes: EditorNode[] | undefined): boolean {
  if (!nodes?.length) return false;
  return nodes.some((node) => node.type === PICTURE_NODE || hasPictureNode(node.content));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function extractDocPictureIds(doc: EditorDoc): string[] {
  const ids = new Set<string>();
  const walk = (nodes: EditorNode[] | undefined) => {
    if (!nodes?.length) return;
    for (const node of nodes) {
      if (node.type === PICTURE_NODE && typeof node.attrs?.id === "string" && UUID_RE.test(node.attrs.id)) {
        ids.add(node.attrs.id);
      }
      walk(node.content);
    }
  };
  walk(doc.content);
  return [...ids];
}

export function hasVersionableContent(
  title: string | null,
  text: string,
  content: EditorDoc,
  studyBlocks: VersionStudyBlock[] = []
): boolean {
  return Boolean(title?.trim()) || Boolean(text.trim()) || hasPictureNode(content.content) || studyBlocks.length > 0;
}

/** Fast O(n) estimate of changed characters by trimming shared prefix and suffix. */
export function approximateChangeSize(a: string, b: string): number {
  let start = 0;
  const minLen = Math.min(a.length, b.length);
  while (start < minLen && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a.charCodeAt(endA) === b.charCodeAt(endB)) {
    endA--;
    endB--;
  }
  return Math.max(endA - start + 1, endB - start + 1, 0);
}

export type SyncSnapshotDecision = { reason: Extract<VersionReason, "session" | "checkpoint" | "large_delete">; contentHash: string };

export function shouldSnapshotOnSync(params: {
  previous: { title: string | null; text: string; content: EditorDoc; studyBlocks?: VersionStudyBlock[]; updatedAt: Date; createdAt?: Date };
  next: { title: string | null; text: string; content: EditorDoc; studyBlocks?: VersionStudyBlock[] };
  latest: { contentHash: string; text: string; createdAt: Date } | null;
  now: Date;
}): SyncSnapshotDecision | null {
  const { previous, next, latest, now } = params;
  const prevBlocks = previous.studyBlocks ?? [];
  const nextBlocks = next.studyBlocks ?? [];
  if (!hasVersionableContent(previous.title, previous.text, previous.content, prevBlocks)) return null;

  const prevHash = versionContentHash(previous.title, previous.content, prevBlocks);
  const nextHash = versionContentHash(next.title, next.content, nextBlocks);
  if (prevHash === nextHash) return null;
  if (latest && latest.contentHash === prevHash) return null;

  // Always snapshot right before a PDF, Rough sheet, or inline picture is removed so writers can bring it back.
  const nextIds = new Set(nextBlocks.map((b) => b.id));
  if (prevBlocks.some((b) => !nextIds.has(b.id))) {
    return { reason: "large_delete", contentHash: prevHash };
  }
  const prevPictures = extractDocPictureIds(previous.content);
  if (prevPictures.length > 0) {
    const nextPictures = new Set(extractDocPictureIds(next.content));
    if (prevPictures.some((id) => !nextPictures.has(id))) {
      return { reason: "large_delete", contentHash: prevHash };
    }
  }

  const sinceEditMs = now.getTime() - previous.updatedAt.getTime();
  if (sinceEditMs >= VERSION_GAP_MS) {
    return { reason: "session", contentHash: prevHash };
  }

  const sinceSnapshotMs = latest ? now.getTime() - latest.createdAt.getTime() : Infinity;
  if (
    previous.text.length >= LARGE_DELETE_MIN_CHARS &&
    next.text.length <= previous.text.length * (1 - LARGE_DELETE_RATIO) &&
    sinceSnapshotMs >= LARGE_DELETE_COOLDOWN_MS
  ) {
    return { reason: "large_delete", contentHash: prevHash };
  }

  const sinceBaselineMs = latest
    ? now.getTime() - latest.createdAt.getTime()
    : previous.createdAt
      ? now.getTime() - previous.createdAt.getTime()
      : Infinity;

  if (sinceBaselineMs >= VERSION_GAP_MS) {
    if (!latest) return { reason: "checkpoint", contentHash: prevHash };
    const delta = approximateChangeSize(previous.text, latest.text);
    const baseline = Math.max(previous.text.length, latest.text.length, 1);
    if (delta >= CHECKPOINT_MIN_CHARS || delta / baseline >= CHECKPOINT_MIN_RATIO || previous.title !== next.title) {
      return { reason: "checkpoint", contentHash: prevHash };
    }
  }

  return null;
}

function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isoWeekKey(date: Date): string {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(copy.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((copy.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
  return `${copy.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export type VersionRowMeta = { id: string; reason: VersionReason; createdAt: Date };

/**
 * Selects older snapshot IDs to prune for a single piece:
 * - Last 24 hours: keep every snapshot.
 * - 1 to 30 days: keep the newest snapshot per UTC day (plus pre_restore snapshots).
 * - Older than 30 days: keep the newest snapshot per ISO week (plus pre_restore snapshots).
 * - Enforce a hard cap (30 newest surviving rows).
 */
export function selectVersionsToPrune(rowsNewestFirst: VersionRowMeta[], now: Date, cap = VERSION_CAP): string[] {
  const prune: string[] = [];
  const kept: VersionRowMeta[] = [];
  const seenDays = new Set<string>();
  const seenWeeks = new Set<string>();
  let keptPreRestore = 0;

  for (const row of rowsNewestFirst) {
    if (row.reason === "pre_restore") {
      if (keptPreRestore >= MAX_PRE_RESTORE) {
        prune.push(row.id);
        continue;
      }
      keptPreRestore++;
      kept.push(row);
      continue;
    }
    const ageMs = now.getTime() - row.createdAt.getTime();
    if (ageMs < DAY_MS) {
      kept.push(row);
      continue;
    }
    if (ageMs < MONTH_MS) {
      const day = utcDayKey(row.createdAt);
      if (!seenDays.has(day)) {
        seenDays.add(day);
        kept.push(row);
      } else {
        prune.push(row.id);
      }
      continue;
    }
    const week = isoWeekKey(row.createdAt);
    if (!seenWeeks.has(week)) {
      seenWeeks.add(week);
      kept.push(row);
    } else {
      prune.push(row.id);
    }
  }

  if (kept.length > cap) {
    for (const overflow of kept.slice(cap)) {
      prune.push(overflow.id);
    }
  }

  return prune;
}
