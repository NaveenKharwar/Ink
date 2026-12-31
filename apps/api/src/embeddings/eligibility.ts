export function memoryEligible(piece: { text: string; status?: string; includeInMemory: boolean }): boolean {
  if (!piece.includeInMemory || !/[\p{L}\p{N}]/u.test(piece.text)) return false;
  if (piece.status === "finished") return true;
  const words = piece.text.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];
  const unspaced = piece.text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu) ?? [];
  if (unspaced.length >= 60 && new Set(unspaced).size >= 12) return true;
  return words.length >= 24 && new Set(words).size >= 8 && Array.from(piece.text).length >= 80;
}
