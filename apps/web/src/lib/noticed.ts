import type { Noticed, PieceLanguage } from "@ink/schemas";
import { deviceTimeZone, seasonPlace, type SeasonSet } from "./seasons";

const LANGUAGE_NAME: Record<Exclude<PieceLanguage, "mixed">, string> = {
  en: "English",
  hi: "Hindi",
  "hi-Latn": "Hinglish"
};

/** What the remark says, from a small fixed set of patterns; the writer's own line does the talking. */
export function noticedSentence(noticed: Noticed, set: SeasonSet, timeZone: string = deviceTimeZone()): string {
  const season = (date: string) => {
    const place = seasonPlace(new Date(date), timeZone, set);
    return `${place.name} ${place.year}`;
  };
  switch (noticed.kind) {
    case "returns":
      return `You wrote that in ${season(noticed.note.createdAt)}.`;
    case "crosses": {
      // Said in the order they were written: "in Hindi in Monsoon 2025, and in English in Summer 2026".
      const first = { language: noticed.note.language as Exclude<PieceLanguage, "mixed">, at: noticed.note.createdAt };
      const second = { language: noticed.other.language, at: noticed.other.createdAt };
      const [a, b] = first.at <= second.at ? [first, second] : [second, first];
      return `You wrote this in ${LANGUAGE_NAME[a.language]} in ${season(a.at)}, and in ${LANGUAGE_NAME[b.language]} in ${season(b.at)}.`;
    }
    case "repeats":
      return `You've written this three times: ${noticed.dates.map(season).join(", ")}.`;
  }
}

/** The older line shown first: the piece's first line, in its own words. */
export function noticedLine(noticed: Noticed): string | null {
  return noticed.note.lines[0]?.trim() || null;
}
