import { useCallback, useEffect, useRef, useState } from "react";
import type * as Y from "yjs";
import { pieces } from "../lib/api";
import { spotFor } from "../lib/finishedPrompt";
import { announceSaved } from "../lib/savedEvents";
import { REMOTE, type SaveState } from "./usePieceSave";

/**
 * The quiet "Mark finished" under the last line: it is the only way a piece becomes finished.
 * Writing in a finished piece quietly makes it a draft again (the server does that on the next
 * save), so this only follows along.
 */
export function useFinishedPrompt(pieceId: string, ydoc: Y.Doc, options: { finished: boolean; words: number; save: SaveState }) {
  const [finished, setFinished] = useState(options.finished);
  const changeVersion = useRef(0);
  const busy = useRef(false);

  // Anything the writer does to the piece (not what another device sent) reopens it.
  useEffect(() => {
    const onChange = (_update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE) return;
      changeVersion.current++;
      setFinished(false);
    };
    ydoc.on("update", onChange);
    return () => ydoc.off("update", onChange);
  }, [ydoc]);

  const toggle = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const next = !finished;
    const startedAt = changeVersion.current;
    try {
      await pieces.setStatus(pieceId, next ? "finished" : "draft");
    } catch {
      // The app shows its one screen for a failure.
      return;
    } finally {
      busy.current = false;
    }
    if (changeVersion.current !== startedAt) return;
    setFinished(next);
    if (next) announceSaved(pieceId);
  }, [pieceId, finished]);

  const saved = options.save === "saved" || options.save === "idle";
  const spot = spotFor({ finished, words: options.words, saved });
  return { spot, toggle: () => void toggle() };
}
