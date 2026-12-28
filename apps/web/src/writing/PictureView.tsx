import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { pictureDimension, pictureResizeLimits } from "../editor/picture";
import { usePicture } from "../lib/pictures";
import { useWide } from "../lib/layout";
import { Loader } from "../ui/Loader";
import { ResizeHandles } from "../ui/ResizeHandles";
import { AttachmentOptions, useAttachmentColumn, useResizeMode } from "../ui/ResizeMode";
import { PicturePicker } from "./PicturePicker";

type PictureSize = { width: number | null; height: number | null };

export function PictureView({ node, editor, updateAttributes, deleteNode }: ReactNodeViewProps) {
  const id = (node.attrs.id as string | null) ?? null;
  const url = usePicture(id);
  const wide = useWide();
  const resizeMode = useResizeMode();
  const { maxPercent } = useAttachmentColumn();
  const [picking, setPicking] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const pendingSize = useRef<PictureSize | null>(null);
  const [draftSize, setDraftSize] = useState(pendingSize.current);
  const [columnWidth, setColumnWidth] = useState(0);
  const [nested, setNested] = useState(false);
  const [loadedPicture, setLoadedPicture] = useState<{ url: string; aspect: number }>();
  const aspect = loadedPicture && loadedPicture.url === url ? loadedPicture.aspect : undefined;
  const size = draftSize ?? {
    width: pictureDimension("width", node.attrs.width),
    height: pictureDimension("height", node.attrs.height)
  };
  const widthLimit = nested ? 100 : Math.min(maxPercent, pictureResizeLimits.width.max);
  const width = Math.min(size.width ?? 100, widthLimit);
  const heightLimitedWidth = size.height && aspect ? size.height * aspect : null;
  const frameStyle = {
    width: heightLimitedWidth ? `min(${width}%, ${heightLimitedWidth}px)` : `${width}%`,
    marginInlineStart: heightLimitedWidth ? `calc(50% - min(${width / 2}%, ${heightLimitedWidth / 2}px))` : `${(100 - width) / 2}%`
  };
  const visibleWidth = Math.min(columnWidth * width / 100, heightLimitedWidth ?? Infinity);
  const widthValue = columnWidth ? Math.max(1, Math.round(visibleWidth / columnWidth * 100)) : 100;
  const canResize = Boolean(aspect && columnWidth);
  const compact = Boolean(aspect && columnWidth && (visibleWidth < 52 || visibleWidth / aspect < 96));

  useEffect(() => {
    const column = frame.current?.parentElement;
    if (!column) return;
    setNested(Boolean(column.closest("li, blockquote")));
    const observer = new ResizeObserver(([entry]) => setColumnWidth(entry.contentRect.width));
    observer.observe(column);
    return () => observer.disconnect();
  }, []);

  const resize = (value: number) => {
    const next = Math.max(pictureResizeLimits.width.min, Math.min(widthLimit, Math.round(value)));
    if (next === widthValue) return;
    pendingSize.current = { width: next, height: null };
    setDraftSize(pendingSize.current);
  };

  const saveSize = () => {
    if (!pendingSize.current) return;
    updateAttributes(pendingSize.current);
    pendingSize.current = null;
    setDraftSize(null);
  };

  return (
    <NodeViewWrapper as="figure" className="m-0" contentEditable={false}>
      <div ref={frame} data-resize-attachment data-attachment-active={resizeMode.active || resizeMode.open}
        className="relative hover:z-10 focus-within:z-10" style={compact ? undefined : frameStyle}>
        <div style={compact ? frameStyle : undefined}>
          {url && url !== "failed" ? (
            <img src={url} alt="" draggable={false} className="block h-auto w-full rounded-md" onLoad={({ currentTarget }) => {
              const { naturalWidth, naturalHeight } = currentTarget;
              if (naturalWidth && naturalHeight) setLoadedPicture({ url, aspect: naturalWidth / naturalHeight });
            }} />
          ) : (
            <div style={{ height: size.height ?? undefined }} className="flex h-40 items-center justify-center rounded-md bg-ground font-sans text-[13px] text-ink-muted">
              {url === "failed" ? "This picture couldn't be loaded." : <Loader delayMs={300} label="Loading the picture" />}
            </div>
          )}
        </div>
        {editor.isEditable && <div className={compact ? "flex min-h-11 items-center justify-end gap-1 p-1" : "contents"}>
            <AttachmentOptions name="Picture" mode={resizeMode} onPicture={!compact}
              className={compact ? "" : "absolute! top-1 right-1"}
              onReset={canResize ? () => updateAttributes({ width: null, height: null }) : undefined}
              actions={[
                { label: "Replace", onClick: () => setPicking(true) },
                { label: "Remove", tone: "danger", onClick: deleteNode }
              ]}
            />
          {canResize && (
            <ResizeHandles
              width={{ min: pictureResizeLimits.width.min, max: widthLimit, value: widthValue, step: 5, onChange: resize }}
              aspect={aspect}
              inline={compact}
              getColumnWidth={() => frame.current?.parentElement?.getBoundingClientRect().width}
              onResizeStart={resizeMode.closeMenu}
              onResizeEnd={saveSize}
              onEscape={resizeMode.escape}
            />
          )}
        </div>}
      </div>
      {picking && (
        <PicturePicker
          wide={wide}
          purpose="notes"
          onClose={() => setPicking(false)}
          onPick={(picked) => {
            setPicking(false);
            updateAttributes({ id: picked });
          }}
        />
      )}
    </NodeViewWrapper>
  );
}
