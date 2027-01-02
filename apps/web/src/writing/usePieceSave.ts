import { announceSaved } from "../lib/savedEvents";
import { STUDY_DOCUMENTS_FIELD, STUDY_SHEETS_FIELD, ydocToEditorDoc, type EditorNode } from "@ink/schemas";
import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { bufferKey } from "../lib/buffer";
import { buffer, sync } from "../lib/localSave";
import { createPieceSaveBuffer } from "./pieceSaveBuffer";

// "idle" until there is something to save. "device" = safe on this device, not on the server yet.
// "refused" = the server won't take it as it is (e.g. too large); still safe on this device.
export type SaveState = "idle" | "saving" | "saved" | "device" | "refused" | "unsafe";

// Marks changes that came from the server, so they are not sent back as new writing.
export const REMOTE = "remote";

const QUIET_MS = 900;
const RETRY_MS = 4000;
const RETRY_MAX_MS = 60000;

const hasContent = (nodes: EditorNode[] = []): boolean =>
  nodes.some((n) => (n.type === "text" && !!n.text) || n.type === "horizontalRule" || hasContent(n.content));

/**
 * Every change is written to this device straight away (IndexedDB), then sent to the
 * API 900ms after the last change. If the send fails or the writer is offline, the
 * writing stays on the device and goes up later: by retry, when the browser is back
 * online, or on the next visit.
 *
 * The piece is a Yjs document, so what another device wrote comes back with every send
 * and is merged into the open page; neither device overwrites the other.
 */
export type SaveOptions = {
  /** A piece that already exists: its meta and what the server is known to have. */
  initial?: { serverVector: Uint8Array | null };
  /** Called once, when the piece first has something worth saving. */
  onStart?: () => void;
};

export function usePieceSave(pieceId: string, userId: string, ydoc: Y.Doc, { initial, onStart }: SaveOptions = {}) {
  const key = bufferKey(userId, pieceId);
  const [state, setState] = useState<SaveState>("idle");
  // An opened piece is already worth saving; a new one is not until it has words.
  const started = useRef(!!initial);
  const stamp = useRef(0);
  // What the server is known to have, so a send only carries what is newer.
  const serverVector = useRef<Uint8Array | null>(initial?.serverVector ?? null);
  const [local] = useState(() => createPieceSaveBuffer(async () => {
    stamp.current = Math.max(stamp.current + 1, Date.now());
    await buffer.put({
      key, userId, id: pieceId, state: Y.encodeStateAsUpdate(ydoc),
      serverVector: serverVector.current, updatedAt: stamp.current,
    });
  }));
  const failures = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Set when the writer leaves the piece: the last send still goes, but nothing is retried or
  // shown here any more (unsent writing goes up on the next visit or when back online).
  const left = useRef(false);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (!started.current) return;
    const sentVersion = local.version();
    const retry = () => {
      failures.current++;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), Math.min(RETRY_MS * 2 ** (failures.current - 1), RETRY_MAX_MS));
    };
    if (!await local.persist()) {
      if (!left.current) {
        setState("unsafe");
        retry();
      }
      return;
    }
    if (local.version() !== sentVersion) return;
    if (!navigator.onLine) {
      if (!left.current) setState("device");
      return;
    }
    const result = await sync.syncPiece(key).catch(() => ({ status: "failed" } as const));
    if (left.current) return;
    if (result.status === "refused") {
      // Trying again won't help; the next change tries again, in case it fixed the problem.
      if (local.version() === sentVersion) setState("refused");
      return;
    }
    if (result.status === "failed") {
      if (local.version() === sentVersion) {
        setState("device");
        retry();
      }
      return;
    }
    failures.current = 0;
    // Nothing was waiting (already sent elsewhere): only claim "Saved" if something was written here.
    if (result.status === "gone" && sentVersion === 0) return;
    if (result.serverVector) serverVector.current = result.serverVector;
    // What another device wrote lands in the open page.
    if (result.remote) Y.applyUpdate(ydoc, result.remote, REMOTE);
    announceSaved(pieceId);
    if (local.version() === sentVersion) setState("saved");
  }, [key, local, pieceId, ydoc]);

  const schedule = useCallback(() => {
    // An empty new piece is not saved anywhere.
    if (!started.current && !hasContent(ydocToEditorDoc(ydoc).content) && ydoc.getMap(STUDY_DOCUMENTS_FIELD).size === 0 && ydoc.getMap(STUDY_SHEETS_FIELD).size === 0) return;
    if (!started.current) {
      started.current = true;
      onStart?.();
    }
    const version = local.change();
    setState("saving");
    void local.persist().then((safe) => {
      if (!safe && !left.current && local.version() === version) setState("unsafe");
    });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), QUIET_MS);
  }, [ydoc, local, flush, onStart]);

  // Writing in the page, and changes to its settings (anything that is not from the server), are saved.
  useEffect(() => {
    const onChange = (_update: Uint8Array, origin: unknown) => {
      if (origin !== REMOTE) schedule();
    };
    ydoc.on("update", onChange);
    return () => ydoc.off("update", onChange);
  }, [ydoc, schedule]);

  // Send straight away when the tab is hidden, the piece is left, or the connection returns.
  useEffect(() => {
    const onHide = () => document.hidden && void flush();
    const onOnline = () => void flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("online", onOnline);
    left.current = false;
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("online", onOnline);
      // Leaving: one last send, then no more retries from this page.
      void flush();
      left.current = true;
    };
  }, [flush]);

  const applyRemote = useCallback(
    (update: Uint8Array, nextServerVector: Uint8Array) => {
      serverVector.current = nextServerVector;
      Y.applyUpdate(ydoc, update, REMOTE);
      const version = local.change();
      announceSaved(pieceId);
      void local.persist().then((safe) => {
        if (left.current || local.version() !== version) return;
        setState(safe ? "saved" : "unsafe");
      });
    },
    [local, pieceId, ydoc]
  );

  return { state, flush, applyRemote };
}
