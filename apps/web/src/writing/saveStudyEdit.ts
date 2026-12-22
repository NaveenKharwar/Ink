import { studySnapshot, validStudyChange } from "@ink/schemas";
import * as Y from "yjs";

const editActors = new WeakMap<Y.Doc, number>();

// Stage on a replica so a rejected edit cannot appear in the real document's history.
export function saveStudyEdit(doc: Y.Doc, change: (replica: Y.Doc) => void, origin?: unknown): boolean {
  const replica = new Y.Doc();
  try {
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(doc));
    const actor = editActors.get(doc) ?? replica.clientID;
    replica.clientID = actor;
    editActors.set(doc, actor);
    const before = studySnapshot(replica);
    const vector = Y.encodeStateVector(replica);
    replica.transact(() => change(replica));
    if (!validStudyChange(replica, before, Y.encodeStateAsUpdate(replica).length)) return false;
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(replica, vector), origin);
    return true;
  } finally {
    replica.destroy();
  }
}
