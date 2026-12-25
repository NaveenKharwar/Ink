import {
  docToPlainText,
  type EditorDoc,
  type EditorNode,
  type PieceLanguage,
  type PieceStyle,
  type VersionStudyBlock
} from "@ink/schemas";

export type DiffOp = { kind: "eq" | "del" | "add"; text: string };

export type ChangedBlock = {
  key: string;
  olderIndex: number;
  oldNode: EditorNode | null;
  oldText: string;
  newText: string;
  ops: DiffOp[];
};

export type VersionDiffResult = {
  titleChange: { oldTitle: string | null; newTitle: string | null; ops: DiffOp[] } | null;
  blocks: ChangedBlock[];
};

export type PaperBlockDiff =
  | {
      status: "same";
      key: string;
      blockIndex: number;
      nodeType: string;
      level?: number;
      pictureId?: string | null;
      text: string;
    }
  | {
      status: "modified" | "added" | "removed" | "moved";
      key: string;
      blockIndex: number;
      nodeType: string;
      level?: number;
      pictureId?: string | null;
      change: ChangedBlock;
    };

export type FullPaperDiff = {
  title: {
    status: "same" | "changed";
    text: string;
    change: { oldTitle: string | null; newTitle: string | null; ops: DiffOp[] } | null;
  };
  blocks: PaperBlockDiff[];
  changeCount: number;
};

export type LivePieceSnapshot = {
  title: string | null;
  style: PieceStyle;
  language: PieceLanguage | null;
  content: EditorDoc;
  studyBlocks: VersionStudyBlock[];
  studyScenes?: Record<string, { scene: string; revision?: string }>;
  stateVector: Uint8Array;
};

export type PieceBridge = {
  snapshot: () => LivePieceSnapshot;
  subscribe: (listener: () => void) => () => void;
  flush: () => Promise<void>;
  applyRemoteRestore: (update: Uint8Array, stateVector: Uint8Array) => void;
  restoreBlock: (block: ChangedBlock) => boolean;
  restoreStudyBlock?: (block: StudyBlockDiff) => boolean;
  restoreTitle: (title: string | null) => void;
  resolveStudyIndex?: (anchor: number[] | undefined) => number | undefined;
};

const MAX_WORD_DIFF_TOKENS = 420;
const MAX_BLOCK_DIFF = 250;

function mergeOps(ops: DiffOp[]): DiffOp[] {
  const merged: DiffOp[] = [];
  for (const op of ops) {
    if (!op.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === op.kind) prev.text += op.text;
    else merged.push({ ...op });
  }
  return merged;
}

/** Word-level LCS diff safe for Latin, Devanagari and mixed scripts. */
export function diffWords(oldStr: string, newStr: string): DiffOp[] {
  if (oldStr === newStr) return oldStr ? [{ kind: "eq", text: oldStr }] : [];
  if (!oldStr) return [{ kind: "add", text: newStr }];
  if (!newStr) return [{ kind: "del", text: oldStr }];

  const a = oldStr.split(/(\s+)/).filter(Boolean);
  const b = newStr.split(/(\s+)/).filter(Boolean);

  // Trim shared prefix and suffix before running DP to keep edits snappy.
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const ops: DiffOp[] = [];

  if (prefix > 0) ops.push({ kind: "eq", text: a.slice(0, prefix).join("") });

  if (midA.length === 0) {
    if (midB.length > 0) ops.push({ kind: "add", text: midB.join("") });
  } else if (midB.length === 0) {
    ops.push({ kind: "del", text: midA.join("") });
  } else if (midA.length > MAX_WORD_DIFF_TOKENS || midB.length > MAX_WORD_DIFF_TOKENS) {
    ops.push({ kind: "del", text: midA.join("") }, { kind: "add", text: midB.join("") });
  } else {
    const m = midA.length;
    const n = midB.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i]![j] = midA[i] === midB[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        ops.push({ kind: "eq", text: midA[i++]! });
        j++;
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
        ops.push({ kind: "del", text: midA[i++]! });
      } else {
        ops.push({ kind: "add", text: midB[j++]! });
      }
    }
    while (i < m) ops.push({ kind: "del", text: midA[i++]! });
    while (j < n) ops.push({ kind: "add", text: midB[j++]! });
  }

  if (suffix > 0) ops.push({ kind: "eq", text: a.slice(a.length - suffix).join("") });
  return mergeOps(ops);
}

export type DocBlock = { index: number; node: EditorNode; text: string };

export function extractBlocks(doc: EditorDoc): DocBlock[] {
  const nodes = doc.content ?? [];
  const out: DocBlock[] = [];
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]!;
    let text = docToPlainText({ type: "doc", content: [node] });
    if (node.type === "picture") {
      const picLabel = typeof node.attrs?.alt === "string" && node.attrs.alt.trim()
        ? node.attrs.alt.trim()
        : typeof node.attrs?.id === "string"
          ? node.attrs.id
          : "Picture";
      text = `[Picture: ${picLabel}]`;
    }
    if (!text.trim() && node.type === "paragraph") continue;
    out.push({ index, node, text });
  }
  return out;
}

/**
 * Compares two versions block-by-block using block-level LCS so inserted or deleted stanzas
 * do not shift every following block into a false diff.
 */
export function diffVersionBlocks(
  older: { title: string | null; content: EditorDoc },
  newer: { title: string | null; content: EditorDoc }
): VersionDiffResult {
  const oldTitle = older.title?.trim() || null;
  const newTitle = newer.title?.trim() || null;
  const titleChange =
    oldTitle !== newTitle
      ? { oldTitle, newTitle, ops: diffWords(oldTitle ?? "", newTitle ?? "") }
      : null;

  const oldBlocks = extractBlocks(older.content);
  const newBlocks = extractBlocks(newer.content);

  // Trim unchanged leading and trailing blocks before running block LCS.
  let prefix = 0;
  const minBlocks = Math.min(oldBlocks.length, newBlocks.length);
  while (prefix < minBlocks && oldBlocks[prefix]!.text === newBlocks[prefix]!.text) prefix++;

  let suffix = 0;
  while (
    suffix < minBlocks - prefix &&
    oldBlocks[oldBlocks.length - 1 - suffix]!.text === newBlocks[newBlocks.length - 1 - suffix]!.text
  ) {
    suffix++;
  }

  const midOld = oldBlocks.slice(prefix, oldBlocks.length - suffix);
  const midNew = newBlocks.slice(prefix, newBlocks.length - suffix);
  const blocks: ChangedBlock[] = [];

  const pushPair = (o: DocBlock | null, nw: DocBlock | null) => {
    const oldText = o?.text ?? "";
    const newText = nw?.text ?? "";
    if (oldText === newText) return;
    blocks.push({
      key: `${o ? o.index : "x"}-${nw ? nw.index : "x"}-${blocks.length}`,
      olderIndex: o ? o.index : (nw?.index ?? 0),
      oldNode: o?.node ?? null,
      oldText,
      newText,
      ops: diffWords(oldText, newText)
    });
  };

  const m = midOld.length;
  const n = midNew.length;
  if (m > MAX_BLOCK_DIFF || n > MAX_BLOCK_DIFF) {
    const pairs = Math.max(m, n);
    for (let k = 0; k < pairs; k++) pushPair(midOld[k] ?? null, midNew[k] ?? null);
    return { titleChange, blocks };
  }

  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i]![j] = midOld[i]!.text === midNew[j]!.text ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  // Pair up unmatched runs between LCS anchors as side-by-side edited blocks.
  let i = 0;
  let j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && midOld[i]!.text === midNew[j]!.text) {
      i++;
      j++;
      continue;
    }
    const oldRun: DocBlock[] = [];
    const newRun: DocBlock[] = [];
    while (i < m || j < n) {
      if (i < m && j < n && midOld[i]!.text === midNew[j]!.text) break;
      if (i < m && (j >= n || dp[i + 1]![j]! >= dp[i]![j + 1]!)) oldRun.push(midOld[i++]!);
      else if (j < n) newRun.push(midNew[j++]!);
    }
    const pairs = Math.max(oldRun.length, newRun.length);
    for (let k = 0; k < pairs; k++) pushPair(oldRun[k] ?? null, newRun[k] ?? null);
  }

  return { titleChange, blocks };
}

function blockHeadingLevel(node: EditorNode | undefined): number | undefined {
  if (!node || node.type !== "heading") return undefined;
  const lvl = node.attrs?.level;
  return typeof lvl === "number" ? lvl : 2;
}

/**
 * Builds a complete full-paper reading view comparing an earlier snapshot against the live draft.
 * Preserves unchanged paragraphs in context and marks modified, added, or removed blocks inline.
 */
export function buildFullPaperDiff(
  older: { title: string | null; content: EditorDoc },
  newer: { title: string | null; content: EditorDoc }
): FullPaperDiff {
  const oldTitle = older.title?.trim() || null;
  const newTitle = newer.title?.trim() || null;
  const titleChanged = oldTitle !== newTitle;
  const title = {
    status: (titleChanged ? "changed" : "same") as "same" | "changed",
    text: newTitle ?? oldTitle ?? "",
    change: titleChanged ? { oldTitle, newTitle, ops: diffWords(oldTitle ?? "", newTitle ?? "") } : null
  };

  const oldBlocks = extractBlocks(older.content);
  const newBlocks = extractBlocks(newer.content);
  const out: PaperBlockDiff[] = [];
  let changeCount = titleChanged ? 1 : 0;

  const pushSame = (b: DocBlock) => {
    out.push({
      status: "same",
      key: `same-${b.index}-${out.length}`,
      blockIndex: b.index,
      nodeType: b.node.type,
      level: blockHeadingLevel(b.node),
      pictureId: b.node.type === "picture" && typeof b.node.attrs?.id === "string" ? b.node.attrs.id : null,
      text: b.text
    });
  };

  const pushPair = (o: DocBlock | null, nw: DocBlock | null) => {
    const oldText = o?.text ?? "";
    const newText = nw?.text ?? "";
    if (o && nw && oldText === newText) {
      pushSame(nw);
      return;
    }
    const status: "modified" | "added" | "removed" = o && nw ? "modified" : o ? "removed" : "added";
    const refNode = nw?.node ?? o?.node;
    changeCount++;
    out.push({
      status,
      key: `${status}-${o ? o.index : "x"}-${nw ? nw.index : "x"}-${out.length}`,
      blockIndex: nw?.index ?? o?.index ?? 0,
      nodeType: refNode?.type ?? "paragraph",
      level: blockHeadingLevel(refNode),
      pictureId: refNode?.type === "picture" && typeof refNode.attrs?.id === "string" ? refNode.attrs.id : null,
      change: {
        key: `${o ? o.index : "x"}-${nw ? nw.index : "x"}-${out.length}`,
        olderIndex: o ? o.index : (nw?.index ?? 0),
        oldNode: o?.node ?? null,
        oldText,
        newText,
        ops: diffWords(oldText, newText)
      }
    });
  };

  let prefix = 0;
  const minBlocks = Math.min(oldBlocks.length, newBlocks.length);
  while (prefix < minBlocks && oldBlocks[prefix]!.text === newBlocks[prefix]!.text) {
    pushSame(newBlocks[prefix]!);
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minBlocks - prefix &&
    oldBlocks[oldBlocks.length - 1 - suffix]!.text === newBlocks[newBlocks.length - 1 - suffix]!.text
  ) {
    suffix++;
  }

  const midOld = oldBlocks.slice(prefix, oldBlocks.length - suffix);
  const midNew = newBlocks.slice(prefix, newBlocks.length - suffix);
  const m = midOld.length;
  const n = midNew.length;

  if (m > MAX_BLOCK_DIFF || n > MAX_BLOCK_DIFF) {
    const pairs = Math.max(m, n);
    for (let k = 0; k < pairs; k++) pushPair(midOld[k] ?? null, midNew[k] ?? null);
  } else {
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i]![j] = midOld[i]!.text === midNew[j]!.text ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m || j < n) {
      if (i < m && j < n && midOld[i]!.text === midNew[j]!.text) {
        pushSame(midNew[j]!);
        i++;
        j++;
        continue;
      }
      const oldRun: DocBlock[] = [];
      const newRun: DocBlock[] = [];
      while (i < m || j < n) {
        if (i < m && j < n && midOld[i]!.text === midNew[j]!.text) break;
        if (i < m && (j >= n || dp[i + 1]![j]! >= dp[i]![j + 1]!)) oldRun.push(midOld[i++]!);
        else if (j < n) newRun.push(midNew[j++]!);
      }
      const pairs = Math.max(oldRun.length, newRun.length);
      for (let k = 0; k < pairs; k++) pushPair(oldRun[k] ?? null, newRun[k] ?? null);
    }
  }

  for (let k = newBlocks.length - suffix; k < newBlocks.length; k++) {
    pushSame(newBlocks[k]!);
  }

  // Pair removed + added inline pictures with the same pictureId as a single "moved" block.
  const removedPics = new Map<string, number>();
  for (let idx = 0; idx < out.length; idx++) {
    const b = out[idx]!;
    if (b.status === "removed" && b.nodeType === "picture" && b.pictureId && !removedPics.has(b.pictureId)) {
      removedPics.set(b.pictureId, idx);
    }
  }
  if (removedPics.size > 0) {
    const dropIndices = new Set<number>();
    for (let idx = 0; idx < out.length; idx++) {
      const b = out[idx]!;
      if (b.status !== "added" || b.nodeType !== "picture" || !b.pictureId) continue;
      const oldIdx = removedPics.get(b.pictureId);
      if (oldIdx === undefined || dropIndices.has(oldIdx)) continue;
      const removed = out[oldIdx]!;
      if (removed.status !== "removed") continue;
      out[idx] = {
        ...b,
        status: "moved",
        change: {
          ...b.change,
          olderIndex: removed.change.olderIndex,
          oldNode: removed.change.oldNode,
          oldText: removed.change.oldText,
          newText: b.change.newText,
          ops: []
        }
      };
      dropIndices.add(oldIdx);
      removedPics.delete(b.pictureId);
      changeCount = Math.max(0, changeCount - 1);
    }
    if (dropIndices.size > 0) {
      return { title, blocks: out.filter((_, idx) => !dropIndices.has(idx)), changeCount };
    }
  }

  return { title, blocks: out, changeCount };
}

function unchangedBlockAnchors(
  olderDoc: EditorDoc,
  newerDoc: EditorDoc
): { oldAnchors: Array<{ index: number; key: string }>; newAnchors: Array<{ index: number; key: string }> } {
  const oldBlocks = extractBlocks(olderDoc);
  const newBlocks = extractBlocks(newerDoc);
  const pairs: Array<{ oldIdx: number; newIdx: number; text: string }> = [];

  let prefix = 0;
  const minBlocks = Math.min(oldBlocks.length, newBlocks.length);
  while (prefix < minBlocks && oldBlocks[prefix]!.text === newBlocks[prefix]!.text) {
    pairs.push({ oldIdx: oldBlocks[prefix]!.index, newIdx: newBlocks[prefix]!.index, text: oldBlocks[prefix]!.text });
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minBlocks - prefix &&
    oldBlocks[oldBlocks.length - 1 - suffix]!.text === newBlocks[newBlocks.length - 1 - suffix]!.text
  ) {
    suffix++;
  }

  const midOld = oldBlocks.slice(prefix, oldBlocks.length - suffix);
  const midNew = newBlocks.slice(prefix, newBlocks.length - suffix);
  const m = midOld.length;
  const n = midNew.length;
  if (m > 0 && n > 0 && m <= MAX_BLOCK_DIFF && n <= MAX_BLOCK_DIFF) {
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i]![j] = midOld[i]!.text === midNew[j]!.text ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i]!.text === midNew[j]!.text) {
        pairs.push({ oldIdx: midOld[i]!.index, newIdx: midNew[j]!.index, text: midOld[i]!.text });
        i++;
        j++;
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
        i++;
      } else {
        j++;
      }
    }
  }

  for (let k = suffix; k > 0; k--) {
    const ob = oldBlocks[oldBlocks.length - k]!;
    const nb = newBlocks[newBlocks.length - k]!;
    pairs.push({ oldIdx: ob.index, newIdx: nb.index, text: ob.text });
  }

  return {
    oldAnchors: pairs.map((p, idx) => ({ index: p.oldIdx, key: `u${idx}` })),
    newAnchors: pairs.map((p, idx) => ({ index: p.newIdx, key: `u${idx}` }))
  };
}

function anchorKeyForBlockIndex(blockIndex: number | undefined, anchors: Array<{ index: number; key: string }>): string | null {
  if (blockIndex === undefined) return null;
  let key = "START";
  for (const anchor of anchors) {
    if (anchor.index < blockIndex) key = anchor.key;
    else break;
  }
  return key;
}

export type StudyBlockDiff = {
  id: string;
  kind: "pdf" | "sheet";
  name: string;
  documentId?: string;
  bytes?: number;
  scene?: string;
  status: "same" | "added" | "removed" | "moved";
  oldBlockIndex?: number;
  newBlockIndex?: number;
  oldAnchor?: number[];
  newAnchor?: number[];
  oldOrder?: number;
  newOrder?: number;
};

/** Compares attached PDFs and Rough sheets between an older snapshot and the live draft. */
export function diffStudyBlocks(
  older: VersionStudyBlock[] = [],
  newer: VersionStudyBlock[] = [],
  context?: { olderDoc?: EditorDoc; newerDoc?: EditorDoc }
): StudyBlockDiff[] {
  const newById = new Map(newer.map((b) => [b.id, b]));
  const matchedNewIds = new Set<string>();
  const matchedPairs: Array<{ oldBlock: VersionStudyBlock; next: VersionStudyBlock }> = [];
  const docAnchors =
    context?.olderDoc && context?.newerDoc
      ? unchangedBlockAnchors(context.olderDoc, context.newerDoc)
      : null;
  const out: StudyBlockDiff[] = [];

  for (const oldBlock of older) {
    let next = newById.get(oldBlock.id);
    // If a PDF was removed and re-attached with a new attachment id, match by documentId.
    if (!next && oldBlock.kind === "pdf" && oldBlock.documentId) {
      next = newer.find(
        (b) => !matchedNewIds.has(b.id) && b.kind === "pdf" && b.documentId === oldBlock.documentId
      );
    }
    // If a Rough sheet was re-created with a new id at the same name and scene/position, match it once.
    if (!next && oldBlock.kind === "sheet") {
      next = newer.find(
        (b) =>
          !matchedNewIds.has(b.id) &&
          b.kind === "sheet" &&
          b.name === oldBlock.name &&
          ((oldBlock.scene && b.scene === oldBlock.scene) ||
            (oldBlock.blockIndex !== undefined && b.blockIndex === oldBlock.blockIndex))
      );
    }
    if (!next) {
      out.push({
        id: oldBlock.id,
        kind: oldBlock.kind,
        name: oldBlock.name,
        documentId: oldBlock.documentId,
        bytes: oldBlock.bytes,
        scene: oldBlock.scene,
        status: "removed",
        oldBlockIndex: oldBlock.blockIndex,
        oldAnchor: oldBlock.anchor,
        oldOrder: oldBlock.order
      });
    } else {
      matchedNewIds.add(next.id);
      matchedPairs.push({ oldBlock, next });
      out.push({
        id: oldBlock.id,
        kind: next.kind,
        name: next.name,
        documentId: next.documentId ?? oldBlock.documentId,
        bytes: next.bytes ?? oldBlock.bytes,
        scene: oldBlock.scene ?? next.scene,
        status: "same",
        oldBlockIndex: oldBlock.blockIndex,
        newBlockIndex: next.blockIndex,
        oldAnchor: oldBlock.anchor,
        newAnchor: next.anchor,
        oldOrder: oldBlock.order,
        newOrder: next.order
      });
    }
  }

  // Determine moved status for matched Study blocks.
  if (matchedPairs.length > 0) {
    const pairByOldId = new Map(out.filter((b) => b.status === "same").map((b) => [b.id, b]));
    // When doc context is supplied, compare relative to unchanged text blocks and shared sibling order
    // so deleting/inserting unrelated blocks above never flags untouched attachments as Moved.
    const oldRank = new Map<string, number>();
    const newRank = new Map<string, number>();
    if (docAnchors) {
      const sortOld = [...matchedPairs].sort((a, b) => {
        const ao = a.oldBlock.order ?? Number.MAX_SAFE_INTEGER;
        const bo = b.oldBlock.order ?? Number.MAX_SAFE_INTEGER;
        if (ao !== bo) return ao - bo;
        return a.oldBlock.id.localeCompare(b.oldBlock.id);
      });
      const sortNew = [...matchedPairs].sort((a, b) => {
        const ao = a.next.order ?? Number.MAX_SAFE_INTEGER;
        const bo = b.next.order ?? Number.MAX_SAFE_INTEGER;
        if (ao !== bo) return ao - bo;
        return a.next.id.localeCompare(b.next.id);
      });
      sortOld.forEach((p, idx) => oldRank.set(p.oldBlock.id, idx));
      sortNew.forEach((p, idx) => newRank.set(p.oldBlock.id, idx));
    }

    for (const { oldBlock, next } of matchedPairs) {
      let moved = false;
      if (docAnchors && oldBlock.blockIndex !== undefined && next.blockIndex !== undefined) {
        const oldKey = anchorKeyForBlockIndex(oldBlock.blockIndex, docAnchors.oldAnchors);
        const newKey = anchorKeyForBlockIndex(next.blockIndex, docAnchors.newAnchors);
        const orderChanged =
          oldBlock.order !== undefined && next.order !== undefined
            ? oldRank.get(oldBlock.id) !== newRank.get(oldBlock.id)
            : false;
        moved = oldKey !== newKey || orderChanged;
      } else {
        const posChanged =
          oldBlock.blockIndex !== undefined && next.blockIndex !== undefined
            ? oldBlock.blockIndex !== next.blockIndex
            : JSON.stringify(oldBlock.anchor ?? []) !== JSON.stringify(next.anchor ?? []);
        moved = oldBlock.order !== next.order || posChanged;
      }
      if (moved) {
        const target = pairByOldId.get(oldBlock.id);
        if (target) target.status = "moved";
      }
    }
  }
  for (const newBlock of newer) {
    if (!matchedNewIds.has(newBlock.id)) {
      out.push({
        id: newBlock.id,
        kind: newBlock.kind,
        name: newBlock.name,
        documentId: newBlock.documentId,
        bytes: newBlock.bytes,
        scene: newBlock.scene,
        status: "added",
        newBlockIndex: newBlock.blockIndex,
        newAnchor: newBlock.anchor,
        newOrder: newBlock.order
      });
    }
  }
  return out;
}

/**
 * Produces a short, plain-language summary of what differs between an earlier snapshot
 * and a newer draft (e.g. "Edited writing", "Moved PDF", "Removed picture").
 */
export function summarizeVersionDiff(
  older: { title: string | null; content: EditorDoc; studyBlocks?: VersionStudyBlock[] },
  newer: { title: string | null; content: EditorDoc; studyBlocks?: VersionStudyBlock[] }
): string | null {
  const parts: string[] = [];
  const push = (label: string) => {
    if (!parts.includes(label)) parts.push(label);
  };

  const paper = buildFullPaperDiff({ title: older.title, content: older.content }, { title: newer.title, content: newer.content });
  if (paper.title.status === "changed") push("Renamed title");

  let textAdded = false;
  let textRemoved = false;
  let textEdited = false;
  let picAdded = false;
  let picRemoved = false;
  let picEdited = false;
  let picMoved = false;

  for (const block of paper.blocks) {
    if (block.status === "same") continue;
    if (block.nodeType === "picture") {
      if (block.status === "added") picAdded = true;
      else if (block.status === "removed") picRemoved = true;
      else if (block.status === "moved") picMoved = true;
      else picEdited = true;
    } else {
      if (block.status === "added") textAdded = true;
      else if (block.status === "removed") textRemoved = true;
      else textEdited = true;
    }
  }

  if (textEdited || (textAdded && textRemoved)) push("Edited writing");
  else if (textAdded) push("Added writing");
  else if (textRemoved) push("Removed writing");

  if (picRemoved) push("Removed picture");
  else if (picAdded) push("Added picture");
  else if (picMoved) push("Moved picture");
  else if (picEdited) push("Changed picture");

  const study = diffStudyBlocks(older.studyBlocks ?? [], newer.studyBlocks ?? [], {
    olderDoc: older.content,
    newerDoc: newer.content
  });
  for (const item of study) {
    if (item.status === "same") continue;
    const noun = item.kind === "pdf" ? "PDF" : "rough sheet";
    if (item.status === "removed") push(`Removed ${noun}`);
    else if (item.status === "added") push(`Added ${noun}`);
    else if (item.status === "moved") push(`Moved ${noun}`);
  }

  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0]!;
  return `${parts[0]}, ${parts[1]!.charAt(0).toLowerCase()}${parts[1]!.slice(1)}`;
}

/** Finds where a single restored block belongs in the writer's live document. */
export function findLiveBlockTarget(liveDoc: EditorDoc, block: Pick<ChangedBlock, "oldText" | "newText" | "olderIndex">): {
  index: number;
  mode: "replace" | "insert";
} {
  const nodes = liveDoc.content ?? [];
  if (block.newText) {
    const matchIndex = nodes.findIndex((node) => docToPlainText({ type: "doc", content: [node] }) === block.newText);
    if (matchIndex !== -1) return { index: matchIndex, mode: "replace" };
  }
  return { index: Math.min(Math.max(0, block.olderIndex), nodes.length), mode: "insert" };
}

/** Calm, plain timestamp for a saved version without em dashes. */
export function formatVersionTime(iso: string, now = new Date()): { primary: string; detail: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { primary: iso, detail: "" };

  const diffMs = now.getTime() - date.getTime();
  const timeText = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  const dateLabel = sameDay
    ? `Today, ${timeText}`
    : isYesterday
      ? `Yesterday, ${timeText}`
      : date.getFullYear() === now.getFullYear()
        ? `${new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(date)}, ${timeText}`
        : `${new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(date)}, ${timeText}`;

  if (diffMs >= 0 && diffMs < 60_000) return { primary: "Just now", detail: dateLabel };
  if (diffMs >= 60_000 && diffMs < 60 * 60_000) {
    const mins = Math.floor(diffMs / 60_000);
    return { primary: `${mins} ${mins === 1 ? "min" : "mins"} ago`, detail: dateLabel };
  }
  if (sameDay) {
    const hrs = Math.floor(diffMs / (60 * 60_000));
    if (hrs >= 1 && hrs <= 12) return { primary: `${hrs} ${hrs === 1 ? "hour" : "hours"} ago`, detail: dateLabel };
  }
  return { primary: dateLabel, detail: "" };
}
