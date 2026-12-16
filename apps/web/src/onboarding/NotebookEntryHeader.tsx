import type { ReactNode } from "react";
import type { Scheme } from "../lib/theme";
import { AsciiSkyHeader } from "./AsciiSkyHeader";

type Props = {
  scheme: Scheme;
  children: ReactNode;
  action?: ReactNode;
};

export function NotebookEntryHeader({ scheme, children, action }: Props) {
  return (
    <>
      <AsciiSkyHeader scheme={scheme} />
      <header className="relative z-10 mx-auto flex w-full max-w-[680px] shrink-0 items-center justify-between gap-2 px-6 pt-[calc(min(clamp(56px,13.5vw,104px),10.5dvh)+12px)] pb-4 wide:max-w-[1040px] wide:px-8 wide:pt-[min(clamp(112px,13vw,148px),17.5dvh)] wide:pb-6">
        <div className="flex min-h-8 min-w-0 items-center gap-3 wide:gap-4">
          <span className="shrink-0 font-display text-[22px] leading-none tracking-[-0.02em] text-ink">Ink</span>
          <span className="h-3.5 w-px shrink-0 bg-line-strong" aria-hidden="true" />
          {children}
        </div>
        {action}
      </header>
    </>
  );
}
