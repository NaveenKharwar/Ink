import { openDB, type DBSchema } from "idb";

export type StudyDraft = { id: string; piece: string; name: string; contents: string };
interface DraftDB extends DBSchema {
  drafts: { key: string; value: StudyDraft; indexes: { byPiece: string } };
}

const open = () => openDB<DraftDB>("ink-study-drafts", 1, {
  upgrade(db) {
    db.createObjectStore("drafts", { keyPath: "id" }).createIndex("byPiece", "piece");
  },
});

export async function readStudyDrafts(piece: string) {
  const db = await open();
  try {
    return await db.getAllFromIndex("drafts", "byPiece", piece);
  } finally {
    db.close();
  }
}

export async function storeStudyDraft(draft: StudyDraft) {
  const db = await open();
  try {
    await db.put("drafts", draft);
  } finally {
    db.close();
  }
}
