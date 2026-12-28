import { blockAlignment } from "@ink/schemas";
import { attachmentLeft } from "../lib/attachmentAlignment";
import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { pictureDimension, pictureResizeLimits } from "../editor/picture";
import { usePicture } from "../lib/pictures";
import { useWide } from "../lib/layout";
import { Loader } from "../ui/Loader";
import { ResizeHandles } from "../ui/ResizeHandles";
import { useAttachmentColumn, useResizeMode } from "../ui/ResizeMode";
import { useTouchReveal } from "../ui/useTouchReveal";
import { BlockMenu } from "../ui/BlockToolbar";
import { PicturePicker } from "./PicturePicker";

type PictureSize = { width: number | null; height: number | null };

export function PictureView({ node, editor, updateAttributes, deleteNode }: ReactNodeViewProps) {
  const id = (node.attrs.id as string | null) ?? null;
  const url = usePicture(id);
  const wide = useWide();
  const resizeMode = useResizeMode();
  const { maxPercent } = useAttachmentColumn();
  const [picking, setPicking] = useState(false);
  const wasActive = useRef(resizeMode.active);
  const frame = useRef<HTMLDivElement>(null);
  const touchReveal = useTouchReveal(frame, editor.isEditable);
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
  const alignment = blockAlignment.safeParse(node.attrs.alignment).data ?? "center";
  const heightLimitedWidth = size.height && aspect ? size.height * aspect : null;
  const visibleWidth = Math.min(columnWidth * width / 100, heightLimitedWidth ?? Infinity);
  const frameStyle = {
    width: heightLimitedWidth ? `min(${width}%, ${heightLimitedWidth}px)` : `${width}%`,
    marginLeft: `${attachmentLeft(columnWidth ? visibleWidth / columnWidth * 100 : width, alignment)}%`
  };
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

  useEffect(() => {
    if (wasActive.current && !resizeMode.active) touchReveal.setRevealed(false);
    wasActive.current = resizeMode.active;
  }, [resizeMode.active, touchReveal]);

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

  const measurePicture = ({ currentTarget }: SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = currentTarget;
    if (url && naturalWidth && naturalHeight) setLoadedPicture({ url, aspect: naturalWidth / naturalHeight });
  };

  return (
    <NodeViewWrapper as="figure" data-block-move-surface className="m-0" contentEditable={false}>
      <div ref={frame} data-resize-attachment data-alignment={alignment} data-attachment-active={resizeMode.active}
        data-attachment-resizing={resizeMode.resizing || undefined}
        className="group/picture relative hover:z-10 focus-within:z-10" style={compact ? undefined : frameStyle}>
        <div data-block-move-anchor style={compact ? frameStyle : undefined} {...touchReveal.pointerProps}>
          {url && url !== "failed"
            ? <img src={url} alt="" draggable={false} className="block h-auto w-full rounded-md" onLoad={measurePicture} />
            : <div style={{ height: size.height ?? undefined }} className="flex h-40 items-center justify-center rounded-md bg-ground font-sans text-[13px] text-ink-muted">
              {url === "failed" ? "This picture couldn't be loaded." : <Loader delayMs={300} label="Loading the picture" />}
            </div>}
        </div>
        {editor.isEditable && <div className={compact ? "relative flex min-h-12 items-center justify-end gap-2 pr-1" : "contents"}>
          <BlockMenu name="Picture" removeKind="image" mode={resizeMode}
            className={`${compact ? "order-last" : "absolute! top-1 right-1 z-20"} transition-opacity duration-150 motion-reduce:transition-none ${compact || resizeMode.active || touchReveal.revealed ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0 group-hover/picture:pointer-events-auto group-hover/picture:opacity-100 group-focus-within/picture:pointer-events-auto group-focus-within/picture:opacity-100"}`}
            alignment={columnWidth && widthValue < 100 ? { value: alignment, onChange: (value) => updateAttributes({ alignment: value }) } : undefined}
            width={canResize ? { value: widthValue, onChange: (value) => { resize(value); saveSize(); } } : undefined}
            onReset={canResize && (size.width !== null || size.height !== null) ? () => updateAttributes({ width: null, height: null }) : undefined}
            onReplace={() => setPicking(true)}
            onRemove={() => { deleteNode(); editor.commands.focus(); }} />
          {canResize && resizeMode.resizing && <ResizeHandles
            width={{ min: pictureResizeLimits.width.min, max: widthLimit, value: widthValue, step: 5, onChange: resize }}
            aspect={aspect}
            alignment={alignment}
            inline={compact}
            getColumnWidth={() => frame.current?.parentElement?.getBoundingClientRect().width}
            onResizeEnd={saveSize}
            onEscape={resizeMode.escape}
          />}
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
