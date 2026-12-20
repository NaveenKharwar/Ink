import { useRef, useState, type DragEvent, type ReactNode } from "react";

export function PictureGrid({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`grid grid-cols-[repeat(auto-fill,minmax(min(140px,100%),1fr))] gap-3 ${className}`}>{children}</div>;
}

export const pictureDropHighlight = "bg-accent-soft/25 ring-2 ring-inset ring-accent/40";

export function PictureDropHint({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div role="status" className={`pointer-events-none rounded-md border border-dashed border-accent bg-surface px-4 py-3 text-[13px] text-accent ${className}`}>
      {children}
    </div>
  );
}

const isFileDrag = (event: DragEvent) => Array.from(event.dataTransfer.types).includes("Files");

export function usePictureDrop(onDropPictures: (files: File[]) => void, accepts = (file: File) => !file.type || file.type.startsWith("image/")) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  return {
    dragging,
    dropHandlers: {
      onDragEnter(event: DragEvent) {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        depth.current++;
        setDragging(true);
      },
      onDragOver(event: DragEvent) {
        if (isFileDrag(event)) event.preventDefault();
      },
      onDragLeave(event: DragEvent) {
        if (!isFileDrag(event)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDragging(false);
      },
      onDrop(event: DragEvent) {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        event.stopPropagation();
        depth.current = 0;
        setDragging(false);
        onDropPictures(Array.from(event.dataTransfer.files).filter(accepts));
      }
    }
  };
}
