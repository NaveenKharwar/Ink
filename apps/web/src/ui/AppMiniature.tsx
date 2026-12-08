import type { CSSProperties } from "react";
import type { CoverStyle } from "../lib/coverStyle";
import type { Scheme } from "../lib/theme";

const COVER_GRADIENT = "linear-gradient(125deg, #5d4a3a 0%, #c88a4b 55%, #3b4a5e 100%)";
const DECKLED_CLIP =
  "polygon(0 0,100% 0,100% 85%,95% 98%,89% 83%,83% 97%,77% 84%,71% 98%,65% 83%,59% 97%,53% 84%,47% 98%,41% 83%,35% 97%,29% 84%,23% 98%,17% 83%,11% 97%,5% 84%,0 96%)";

function coverBandStyle(coverStyle: CoverStyle): CSSProperties {
  const base: CSSProperties = { background: COVER_GRADIENT };
  if (coverStyle === "deckled") {
    return { ...base, clipPath: DECKLED_CLIP };
  }
  if (coverStyle === "curve") {
    return { ...base, clipPath: "ellipse(105% 100% at 50% 0%)" };
  }
  return base;
}

/**
 * Miniature 3-column preview of Ink's writing workspace (flush Sidebar, full-height Paper with
 * cover and prose, flush Echoes) used by Visual Grid Card selectors in Profile.
 * Pass `focus="cover"` to zoom into the top Paper and cover band so cover edge styles read clearly.
 */
export function AppMiniature({
  scheme,
  coverStyle = "deckled",
  focus = "full"
}: {
  scheme?: Scheme;
  coverStyle?: CoverStyle;
  focus?: "full" | "cover";
}) {
  const zoomed = focus === "cover";
  const bandHeight = coverStyle === "deckled" || coverStyle === "curve" ? (zoomed ? "h-[44%]" : "h-[22%]") : zoomed ? "h-[42%]" : "h-[21%]";

  return (
    <span aria-hidden data-scheme={scheme} className="flex aspect-[5/3] gap-[3%] bg-ground">
      {/* Flush left Sidebar */}
      <span
        className={`my-[3.5%] flex flex-col rounded-r-[4px] border border-l-0 border-line bg-sheet ${
          zoomed ? "w-[11%] gap-[3px] px-[2%] pt-[4%]" : "w-[19%] gap-[2.5px] px-[3.5%] pt-[4.5%] pb-[4%]"
        }`}
      >
        <span className={`block h-[3.5px] rounded-sm bg-ink/80 ${zoomed ? "w-[80%]" : "w-[62%]"}`} />
        <span className="mt-[3px] block h-[4.5px] w-full rounded-sm border border-line bg-surface" />
        <span className={`mt-[3px] block h-[2px] rounded-sm bg-ink/28 ${zoomed ? "w-[85%]" : "w-[72%]"}`} />
        <span className={`block h-[2px] rounded-sm bg-ink/28 ${zoomed ? "w-[70%]" : "w-[60%]"}`} />
        {!zoomed && (
          <>
            <span className="block h-[2px] w-[78%] rounded-sm bg-ink/28" />
            <span className="mt-[4px] flex h-[4.5px] w-full items-center gap-[2px] rounded-[2px] bg-surface-hover px-[10%]">
              <span className="h-[2px] w-[2px] rounded-full bg-accent" />
              <span className="block h-[2px] w-[45%] rounded-sm bg-ink/80" />
            </span>
            <span className="mt-auto block h-[2px] w-[58%] rounded-sm bg-ink/28" />
          </>
        )}
      </span>

      {/* Full-height Center Paper */}
      <span className="relative flex flex-1 flex-col overflow-hidden bg-surface">
        <span className={`flex items-center justify-between px-[5%] pt-[4%] ${zoomed ? "pb-[3%]" : "pb-[3.5%]"}`}>
          <span className={`block rounded-sm bg-ink/28 ${zoomed ? "h-[2.5px] w-[44%]" : "h-[2px] w-[42%]"}`} />
          <span className="flex items-center gap-[3px]">
            <span className={`block rounded-sm bg-ink/28 ${zoomed ? "h-[2.5px] w-[12px]" : "h-[2px] w-[10px]"}`} />
            <span className={`rounded-full border border-accent ${zoomed ? "h-[5px] w-[5px]" : "h-[4px] w-[4px]"}`} />
          </span>
        </span>

        {coverStyle === "mounted" ? (
          <span className={`block ${zoomed ? "px-[11%] pt-[4%]" : "px-[13%] pt-[3%]"}`}>
            <span
              className={`block w-full ${zoomed ? "aspect-[3.1/1] rounded-[4px]" : "aspect-[4/1] rounded-[3px]"}`}
              style={{ background: COVER_GRADIENT }}
            />
          </span>
        ) : (
          <span className={`relative block w-full shrink-0 ${bandHeight}`} style={coverBandStyle(coverStyle)}>
            {coverStyle === "vignette" && (
              <span className="absolute inset-x-0 top-0 h-[48%] bg-gradient-to-b from-black/52 to-transparent" />
            )}
          </span>
        )}

        <span className={`flex flex-col pt-[7%] ${zoomed ? "px-[11%]" : "px-[13%]"}`}>
          <span className={`block rounded-sm bg-ink/80 ${zoomed ? "h-[5.5px] w-[74%]" : "h-[4px] w-[72%]"}`} />
          <span className={`block w-[96%] rounded-sm bg-ink/28 ${zoomed ? "mt-[5px] h-[2.5px]" : "mt-[4px] h-[2px]"}`} />
          <span className={`block rounded-sm bg-ink/28 ${zoomed ? "mt-[3px] h-[2.5px] w-[84%]" : "mt-[2px] h-[2px] w-[82%]"}`} />
          {!zoomed && (
            <>
              <span className="mx-auto mt-[5px] mb-[4px] flex items-center gap-[2px]">
                <span className="block h-px w-[6px] bg-ink/28" />
                <span className="h-[2px] w-[2px] rounded-full bg-ink/28" />
                <span className="block h-px w-[6px] bg-ink/28" />
              </span>
              <span className="block h-[2px] w-[68%] rounded-sm bg-accent/85" />
            </>
          )}
        </span>

        {!zoomed && (
          <span className="mx-auto mt-auto mb-[5%] flex h-[6.5px] w-[66%] items-center justify-center gap-[3px] rounded-full border border-line bg-sheet">
            <span className="h-[2.5px] w-[2.5px] rounded-full bg-ink/50" />
            <span className="h-[2.5px] w-[2.5px] rounded-full bg-ink/50" />
            <span className="h-[2px] w-[9px] rounded-full bg-ink/28" />
          </span>
        )}
      </span>

      {/* Flush right Echoes */}
      <span className={`my-[3.5%] flex flex-col overflow-hidden rounded-l-[4px] border border-r-0 border-line bg-sheet ${zoomed ? "w-[11%]" : "w-[21%]"}`}>
        <span className={`flex items-center border-b border-line ${zoomed ? "h-[14%] px-[16%]" : "h-[12%] px-[12%]"}`}>
          <span className={`block h-[2.5px] rounded-sm bg-ink/80 ${zoomed ? "w-[70%]" : "w-[45%]"}`} />
        </span>
        <span className={`flex items-center gap-[2px] bg-accent-soft ${zoomed ? "h-[14%] px-[16%]" : "h-[12%] px-[12%]"}`}>
          <span className="h-[3px] w-[3px] rounded-full bg-accent" />
          {!zoomed && <span className="block h-[2px] w-[55%] rounded-sm bg-ink/28" />}
        </span>
        <span className={`flex flex-col ${zoomed ? "gap-[3px] px-[16%] pt-[18%]" : "gap-[2.5px] px-[12%] pt-[14%]"}`}>
          <span className="block h-[2px] w-full rounded-sm bg-ink/28" />
          <span className={`block h-[2px] rounded-sm bg-ink/28 ${zoomed ? "w-[75%]" : "w-[80%]"}`} />
          {!zoomed && (
            <>
              <span className="mt-[4px] block h-[2px] w-[65%] rounded-sm bg-ink/28" />
              <span className="block h-[2px] w-[90%] rounded-sm bg-ink/28" />
            </>
          )}
        </span>
        {!zoomed && (
          <span className="mx-[12%] mt-auto mb-[10%] flex flex-col gap-[4px] border-t border-line pt-[10%]">
            <span className="flex items-center justify-between">
              <span className="block h-[2px] w-[52%] rounded-sm bg-ink/28" />
              <span className="h-[4px] w-[7px] rounded-full bg-accent" />
            </span>
            <span className="block h-[2px] w-[48%] rounded-sm bg-danger/65" />
          </span>
        )}
      </span>
    </span>
  );
}
