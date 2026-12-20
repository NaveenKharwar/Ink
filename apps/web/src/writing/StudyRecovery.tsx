import { Button } from "../ui/Button";
import type { StudyDraft } from "./studyDrafts";
import type { SceneRevision } from "./studyPersistence";

export function downloadStudyJson(name: string, contents: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function studySceneDownload(contents: string): string {
  try {
    const scene = JSON.parse(contents);
    if (scene && Array.isArray(scene.elements)) {
      return JSON.stringify({ ...scene, type: "excalidraw", version: 2, source: "Ink" });
    }
  } catch {
    // The file keeps the original bytes if the scene cannot be decoded.
  }
  return contents;
}

export function StudyRecovery({ drafts, scenes = [], unsynced = [], message }: {
  drafts: StudyDraft[];
  scenes?: SceneRevision[];
  unsynced?: StudyDraft[];
  message?: string;
}) {
  if (!message && !drafts.length && !unsynced.length && scenes.length < 2) return null;
  return (
    <div className="max-h-[30dvh] overflow-auto border-b border-line bg-surface p-3 font-sans text-sm text-ink">
      {message && <p role="status" className="m-0">{message}</p>}
      {unsynced.length > 0 && <p className="m-0">Study edits waiting to sync</p>}
      {drafts.length > 0 && <p className="m-0">Study drafts on this device</p>}
      {[...drafts, ...unsynced].map((draft) => (
        <Button key={draft.id} onClick={() => downloadStudyJson(draft.name, draft.name.endsWith(".excalidraw") ? studySceneDownload(draft.contents) : draft.contents)}>Download {draft.name}</Button>
      ))}
      {scenes.length > 1 && <p className="m-0">This sheet has edits from more than one device. Download either version to recover it.</p>}
      {scenes.length > 1 && scenes.map(({ id, scene }, index) => (
        <Button key={id} onClick={() => downloadStudyJson(`rough-sheet-version-${index + 1}.excalidraw`, studySceneDownload(scene))}>
          Download version {index + 1}
        </Button>
      ))}
    </div>
  );
}
