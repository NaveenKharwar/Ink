import type { RelatedNote } from "@ink/schemas";
import { useCallback, useEffect, useRef, useState } from "react";
import { pieces } from "../lib/api";
import { createRelatedLoader, EMPTY_RELATED, type RelatedState } from "../lib/relatedFetch";
import { onSaved } from "../lib/savedEvents";

export type Related = RelatedState & {
  /** Looks again now. */
  retry: () => void;
};

/**
 * What Echoes shows beside a piece. Looks when Echoes is visible (on open and after saves).
 * A piece that is not on the server yet (`exists` is false) is not asked about until its first save.
 */
export function useRelated(pieceId: string | null, exists: boolean, visible = true): Related {
  const loaderRef = useRef<ReturnType<typeof createRelatedLoader> | null>(null);
  const [state, setState] = useState<RelatedState>(() => ({
    ...EMPTY_RELATED,
    ready: false,
    loading: false,
    failed: false,
    known: false,
    onServer: exists
  }));

  useEffect(() => {
    const loader = createRelatedLoader({ fetchRelated: pieces.related }, setState);
    loaderRef.current = loader;
    return () => {
      loader.dispose();
      loaderRef.current = null;
    };
  }, []);

  useEffect(() => {
    loaderRef.current?.update({ pieceId, exists, visible });
  }, [pieceId, exists, visible]);

  useEffect(() => {
    if (!pieceId) return;
    return onSaved(pieceId, () => {
      loaderRef.current?.noteSaved(pieceId);
    });
  }, [pieceId]);

  const retry = useCallback(() => {
    loaderRef.current?.retry();
  }, []);

  return { ...state, retry };
}

export type Dismissal = "undo" | "gone";

/**
 * "Not related": a note goes at once, with a few seconds to undo it; after that it is gone for
 * good (the server already knows). If the server refuses, the note simply comes back.
 */
export function useDismissals(pieceId: string | null, undoMs = 5000) {
  const [state, setState] = useState<Record<string, Dismissal>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // The request that hides a note, so an Undo pressed at once is sent after it, never before.
  const sending = useRef(new Map<string, Promise<unknown>>());

  useEffect(() => {
    setState({});
    const held = timers.current;
    return () => {
      for (const timer of held.values()) clearTimeout(timer);
      held.clear();
    };
  }, [pieceId]);

  const forget = (id: string) =>
    setState((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });

  const dismiss = (note: Pick<RelatedNote, "id">) => {
    if (!pieceId) return;
    const id = note.id;
    setState((s) => ({ ...s, [id]: "undo" }));
    const request = pieces.dismiss(pieceId, id).catch(() => {
      clearTimeout(timers.current.get(id));
      forget(id);
    });
    sending.current.set(id, request);
    clearTimeout(timers.current.get(id));
    timers.current.set(
      id,
      setTimeout(() => setState((s) => (s[id] === "undo" ? { ...s, [id]: "gone" } : s)), undoMs)
    );
  };

  const restore = (note: Pick<RelatedNote, "id">) => {
    if (!pieceId) return;
    clearTimeout(timers.current.get(note.id));
    forget(note.id);
    // If the server cannot undo it, the note is back for now and hides again next time.
    void (sending.current.get(note.id) ?? Promise.resolve()).then(() => pieces.restore(pieceId, note.id)).catch(() => undefined);
  };

  const pause = (id: string) => {
    clearTimeout(timers.current.get(id));
  };

  const resume = (id: string) => {
    if (state[id] !== "undo") return;
    clearTimeout(timers.current.get(id));
    timers.current.set(
      id,
      setTimeout(() => setState((s) => (s[id] === "undo" ? { ...s, [id]: "gone" } : s)), undoMs)
    );
  };

  return { state, dismiss, restore, pause, resume };
}
