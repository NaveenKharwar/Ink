import type { PieceLanguage } from "./piece.js";
import type { RelatedNote } from "./related.js";

// One quiet remark under the All writing title: an older piece that comes back to mind because
// something recent is close to it. Only the piece is sent; the sentence is built on the device
// from fixed patterns, never generated. `noticed` is null when nothing is close enough.
// "returns": an old piece comes back. "repeats": the latest piece and two others say the same
// thing; `note` is the earliest of the others and `dates` are when all three were written.
// "crosses": the same idea in two different languages; `note` is the closest piece in the other
// language (it speaks) and `other` says which language and when the latest piece was written.
export type Noticed =
  | { kind: "returns"; note: RelatedNote }
  | { kind: "repeats"; note: RelatedNote; dates: string[] }
  | { kind: "crosses"; note: RelatedNote; other: { language: Exclude<PieceLanguage, "mixed">; createdAt: string } };
export type NoticedResponse = { noticed: Noticed | null };
