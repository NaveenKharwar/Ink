import { useState } from "react";
import { pieces } from "../lib/api";
import { bufferKey } from "../lib/buffer";
import { buffer } from "../lib/localSave";
import { MenuRow } from "../ui/MenuRow";

type Props = { pieceId: string; userId: string; onDeleted: () => void };

// The last grey line of Echoes. Tapping it asks once, in the same place; deleting is
// for good (no trash, no undo), and the words say so.
export function DeletePiece({ pieceId, userId, onDeleted }: Props) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    setBusy(true);
    try {
      await pieces.remove(pieceId);
      // What this device still holds of it must not go up again.
      await buffer.remove(bufferKey(userId, pieceId)).catch(() => undefined);
    } catch {
      // The app shows its one screen for a failure; the row is simply ready again.
      setBusy(false);
      return;
    }
    onDeleted();
  };

  if (!asking)
    return (
      <MenuRow tone="danger" onClick={() => setAsking(true)}>
        Delete this piece
      </MenuRow>
    );

  // The question on the left, its two answers on the right: one row, each answer a 44px tap area.
  return (
    <div className="flex min-h-11 items-center justify-between gap-2 px-3 text-[14px] leading-5">
      <span className="text-ink">Delete for good?</span>
      <span className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void remove()}
          className="touch-44 cursor-pointer rounded-md border-0 bg-danger px-2.5 py-1 text-[13px] font-medium text-on-ink transition-opacity duration-150 hover:opacity-90 disabled:cursor-default disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
        >
          Delete
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setAsking(false)}
          className="touch-44 cursor-pointer rounded-md border border-line-strong bg-surface px-2.5 py-1 text-[13px] text-ink-muted transition-colors duration-150 hover:text-ink disabled:cursor-default disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
        >
          Keep
        </button>
      </span>
    </div>
  );
}
