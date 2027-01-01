import type { Noticed as NoticedRemark } from "@ink/schemas";
import { noticedLine, noticedSentence } from "../lib/noticed";
import type { SeasonSet } from "../lib/seasons";

const DEVANAGARI = /\p{Script=Devanagari}/u;

// Devanagari has no italic, so a line containing it stands upright (a slanted one would be a faked shape).
// A quiet remark: the writer's own older line, then one plain sentence from Ink. Nothing in it is
// an action, so it is not a button, a link or a card.
export function Noticed({ noticed, seasonSet }: { noticed: NoticedRemark; seasonSet: SeasonSet }) {
  const line = noticedLine(noticed);
  if (!line) return null;
  return (
    <div className="mt-6 border-l-2 border-accent/35 py-0.5 pl-3.5">
      <p dir="auto" className={`m-0 font-[family-name:var(--font-remark)] text-[16px] leading-[23px] text-ink ${DEVANAGARI.test(line) ? "" : "italic"}`}>
        {line}
      </p>
      <p className="m-0 mt-1 text-[13px] leading-[18px] text-ink-muted">{noticedSentence(noticed, seasonSet)}</p>
    </div>
  );
}
