import type { RelatedResponse } from "@ink/schemas";

export const EMPTY_RELATED: RelatedResponse = { related: [], forgotten: [], loose: [], looked: false, keptOut: false };
// The panel looks again this long after the writer's last save, so it never shifts while they type.
export const AFTER_SAVE_MS = 8000;
// Once more after the server has had time to make the piece's vector (it waits for 30 s of quiet),
// so a new piece stops showing shared-word matches without another save.
export const AFTER_VECTOR_MS = 50000;

export type RelatedInput = {
  pieceId: string | null;
  exists: boolean;
  visible: boolean;
};

export type RelatedState = RelatedResponse & {
  /** False until the first answer arrives (or when there is no saved piece yet). */
  ready: boolean;
  /** Asked, and no answer yet: the panel shows the loader instead of an empty page. */
  loading: boolean;
  /** The last look failed and nothing is shown yet (the server could not be reached). */
  failed: boolean;
  /** The server has answered for this piece, so it is on the server and the panel can offer to keep it out. */
  known: boolean;
  /** The piece has been saved to the server, here or in an earlier visit: it can be deleted. */
  onServer: boolean;
};

export type TimerHandle = ReturnType<typeof setTimeout>;

export type RelatedDeps = {
  fetchRelated: (pieceId: string, signal: AbortSignal) => Promise<RelatedResponse>;
  setTimer?: (fn: () => void, ms: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
  now?: () => number;
};

/**
 * Visibility-aware loader for Echoes suggestions. Only fetches while the panel is visible, so
 * opening or saving a piece with Echoes closed does not trigger server-side Forgotten rest periods.
 */
export function createRelatedLoader(deps: RelatedDeps, onChange: (state: RelatedState) => void) {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle));
  const now = deps.now ?? (() => Date.now());

  let input: RelatedInput = { pieceId: null, exists: false, visible: false };
  let data: RelatedResponse = EMPTY_RELATED;
  let ready = false;
  let lastFailed = false;
  let known = false;
  let saved = false;
  let lastSavedAt: number | null = null;
  let inflight = false;
  let disposed = false;
  let activeSeq = 0;
  let controller: AbortController | null = null;
  let saveTimer: TimerHandle | undefined;
  let vectorTimer: TimerHandle | undefined;

  const snapshot = (): RelatedState => {
    const onServer = input.exists || saved;
    const nothingShown = data.related.length + data.forgotten.length + data.loose.length === 0;
    return {
      ...data,
      ready,
      known,
      onServer,
      loading: input.visible && !!input.pieceId && onServer && !ready && inflight,
      failed: lastFailed && nothingShown
    };
  };

  const emit = () => {
    if (!disposed) onChange(snapshot());
  };

  const clearTimers = () => {
    if (saveTimer !== undefined) {
      clearTimer(saveTimer);
      saveTimer = undefined;
    }
    if (vectorTimer !== undefined) {
      clearTimer(vectorTimer);
      vectorTimer = undefined;
    }
  };

  const abort = () => {
    if (controller) {
      controller.abort();
      controller = null;
    }
    inflight = false;
  };

  const scheduleVectorTimer = (delayMs: number) => {
    if (vectorTimer !== undefined) {
      clearTimer(vectorTimer);
      vectorTimer = undefined;
    }
    if (delayMs <= 0) return;
    vectorTimer = setTimer(() => {
      vectorTimer = undefined;
      load();
    }, delayMs);
  };

  const load = () => {
    const pieceId = input.pieceId;
    if (disposed || !input.visible || !pieceId || !(input.exists || saved)) return;
    abort();
    const next = new AbortController();
    controller = next;
    const seq = ++activeSeq;
    inflight = true;
    emit();

    deps.fetchRelated(pieceId, next.signal).then(
      (res) => {
        if (disposed || next.signal.aborted || seq !== activeSeq || pieceId !== input.pieceId || !input.visible) return;
        controller = null;
        inflight = false;
        data = res;
        lastFailed = false;
        known = true;
        ready = true;
        emit();
      },
      (err: { status?: number; name?: string }) => {
        if (disposed || next.signal.aborted || err?.name === "AbortError" || seq !== activeSeq || pieceId !== input.pieceId || !input.visible) return;
        controller = null;
        inflight = false;
        if (err?.status === 404) {
          data = EMPTY_RELATED;
          lastFailed = false;
        } else {
          lastFailed = true;
        }
        ready = true;
        emit();
      }
    );
  };

  const update = (next: RelatedInput) => {
    if (disposed) return;
    const prev = input;
    const pieceChanged = next.pieceId !== prev.pieceId;
    input = next;

    if (pieceChanged) {
      abort();
      clearTimers();
      data = EMPTY_RELATED;
      ready = false;
      lastFailed = false;
      known = false;
      saved = false;
      lastSavedAt = null;
      if (next.visible && next.pieceId && next.exists) load();
      else emit();
      return;
    }

    if (prev.visible && !next.visible) {
      abort();
      clearTimers();
      emit();
      return;
    }

    if (!prev.visible && next.visible) {
      if (next.pieceId && (next.exists || saved)) {
        load();
        if (lastSavedAt !== null) {
          scheduleVectorTimer(AFTER_VECTOR_MS - (now() - lastSavedAt));
        }
      } else {
        emit();
      }
      return;
    }

    if (next.visible && !prev.exists && next.exists && next.pieceId && !ready && !inflight) {
      load();
      return;
    }

    if (prev.exists !== next.exists) emit();
  };

  const noteSaved = (pieceId: string) => {
    if (disposed || !input.pieceId || pieceId !== input.pieceId) return;
    const wasOnServer = input.exists || saved;
    saved = true;
    lastSavedAt = now();
    clearTimers();

    if (!input.visible) {
      if (!wasOnServer) emit();
      return;
    }

    if (!wasOnServer) load();
    saveTimer = setTimer(() => {
      saveTimer = undefined;
      load();
    }, AFTER_SAVE_MS);
    scheduleVectorTimer(AFTER_VECTOR_MS);
  };

  const retry = () => {
    if (disposed || !input.visible || !input.pieceId || !(input.exists || saved)) return;
    lastFailed = false;
    ready = false;
    load();
  };

  const dispose = () => {
    disposed = true;
    abort();
    clearTimers();
  };

  return { state: snapshot, update, noteSaved, retry, dispose };
}
