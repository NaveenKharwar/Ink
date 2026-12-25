import { docToPlainText, type EditorDoc, type EditorNode, type PieceLanguage, type PieceStyle } from "@ink/schemas";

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
      nodeType: string;
      level?: number;
      text: string;
    }
  | {
      status: "modified" | "added" | "removed";
      key: string;
      nodeType: string;
      level?: number;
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
  stateVector: Uint8Array;
};

export type PieceBridge = {
  snapshot: () => LivePieceSnapshot;
  subscribe: (listener: () => void) => () => void;
  flush: () => Promise<void>;
  applyRemoteRestore: (update: Uint8Array, stateVector: Uint8Array) => void;
  restoreBlock: (block: ChangedBlock) => boolean;
  restoreTitle: (title: string | null) => void;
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
    const text = docToPlainText({ type: "doc", content: [node] });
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
      nodeType: b.node.type,
      level: blockHeadingLevel(b.node),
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
      nodeType: refNode?.type ?? "paragraph",
      level: blockHeadingLevel(refNode),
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

  return { title, blocks: out, changeCount };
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
