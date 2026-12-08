import { useEffect, useState } from "react";
import { pieceAddress } from "../lib/route";
import { PageSkeleton } from "../ui/Skeleton";
import { MenuIcon } from "./icons";
import { NotHere } from "./NotHere";
import { Page } from "./Page";
import { usePieceLoad } from "./usePieceLoad";

type PageProps = Omit<React.ComponentProps<typeof Page>, "opened">;

type Props = PageProps & {
  /** True when the piece already exists and has to be loaded; false for a new blank piece. */
  open: boolean;
  onWrite: () => void;
  /** Told once the piece turns out not to be here, so the screen can leave out what belongs to a piece. */
  onMissing: (id: string) => void;
};

// A piece: the page once it is loaded, or a quiet note while it loads or if it cannot be opened.
export function PieceView({ open, onWrite, onMissing, ...page }: Props) {
  // The first words give a blank page its address. A page mounted at that address loads
  // the piece, including when the layout crosses the phone/desktop breakpoint.
  const [loadOnMount] = useState(() => open || window.location.pathname === pieceAddress(page.pieceId));
  const load = usePieceLoad(page.userId, loadOnMount ? page.pieceId : null);
  const missing = load.status === "missing";
  useEffect(() => {
    if (missing) onMissing(page.pieceId);
  }, [missing, page.pieceId, onMissing]);

  if (load.status === "ready") return <Page {...page} opened={load.piece} />;
  if (load.status === "missing") return <NotHere what="piece" showMenuButton={page.showMenuButton} onMenu={page.onMenu} onWrite={onWrite} />;

  return (
    <>
      <div className={`flex shrink-0 items-center justify-between gap-2 ${page.wide ? "h-14 pr-4 pl-4" : "h-[52px] pr-1.5 pl-1"}`}>
        <div className="flex min-w-0 items-center gap-2.5">
          {page.showMenuButton && (
            <button
              type="button"
              onClick={page.onMenu}
              aria-label="Open menu"
              className="touch-44 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <MenuIcon />
            </button>
          )}
          <div className={`h-3.5 w-36 animate-pulse rounded bg-surface-hover motion-reduce:animate-none ${page.showMenuButton ? "" : "ml-2.5"}`} />
        </div>
        <div className="h-7 w-20 animate-pulse rounded-md bg-surface-hover motion-reduce:animate-none" />
      </div>
      <div className="grow overflow-hidden">
        {load.status === "loading" && <PageSkeleton label="Opening" />}
      </div>
    </>
  );
}
