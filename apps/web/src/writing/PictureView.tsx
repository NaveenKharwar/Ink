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
import { BlockResizeControl, BlockToolbar, BlockToolButton, BlockToolIcon } from "../ui/BlockToolbar";
import { Button } from "../ui/Button";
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
    <NodeViewWrapper as="figure" className="m-0" contentEditable={false}>
      <div ref={frame} data-resize-attachment data-alignment={alignment} data-attachment-active={resizeMode.active}
        className="relative hover:z-10 focus-within:z-10" style={compact ? undefined : frameStyle}>
        <div style={compact ? frameStyle : undefined}>
          {url && url !== "failed" ? (
            editor.isEditable && !compact ? <Button ref={resizeMode.trigger} aria-label="Picture controls" aria-expanded={resizeMode.active}
              aria-controls={resizeMode.active ? resizeMode.toolbarId : undefined}
              className="block! h-auto! w-full border-0! bg-transparent! p-0! focus-visible:outline-ink! focus-visible:shadow-[0_0_0_2px_var(--on-ink)] [&>span]:pointer-events-none [&>span]:block"
              onClick={() => resizeMode.active ? resizeMode.close() : resizeMode.activate()}>
              <img src={url} alt="" draggable={false} className="block h-auto w-full rounded-md" onLoad={measurePicture} />
            </Button>
              : <img src={url} alt="" className="block h-auto w-full rounded-md" onLoad={measurePicture}
                onPointerUp={editor.isEditable ? resizeMode.activate : undefined} />
          ) : (
            <div style={{ height: size.height ?? undefined }} className="flex h-40 items-center justify-center rounded-md bg-ground font-sans text-[13px] text-ink-muted">
              {url === "failed" ? "This picture couldn't be loaded." : <Loader delayMs={300} label="Loading the picture" />}
              {editor.isEditable && <Button ref={resizeMode.trigger} aria-label="Picture controls" aria-expanded={resizeMode.active}
                aria-controls={resizeMode.active ? resizeMode.toolbarId : undefined} className="attachment-tool"
                onClick={() => resizeMode.active ? resizeMode.close() : resizeMode.activate()}>
                <BlockToolIcon kind="controls" />
              </Button>}
            </div>
          )}
        </div>
        {editor.isEditable && <div className={compact ? "relative flex min-h-26 items-center justify-end gap-1 pr-1" : "contents"}>
          {compact && <Button ref={resizeMode.trigger} aria-label="Picture controls" title="Picture controls"
            aria-expanded={resizeMode.active} aria-controls={resizeMode.active ? resizeMode.toolbarId : undefined}
            className="attachment-tool order-last"
            onClick={() => resizeMode.active ? resizeMode.close() : resizeMode.activate()}>
            <BlockToolIcon kind="controls" />
          </Button>}
          {resizeMode.active && <BlockToolbar id={resizeMode.toolbarId} label="Picture block controls" onEscape={resizeMode.escape}
            className={compact ? "block-toolbar-compact" : undefined}
            alignment={columnWidth && widthValue < 100 ? { value: alignment, onChange: (value) => updateAttributes({ alignment: value }) } : undefined}>
            {canResize && <>
              <BlockResizeControl trigger={resizeMode.resizeButton} active={resizeMode.resizing} toggle={resizeMode.toggleResize} close={resizeMode.exitResize}
                width={{ min: pictureResizeLimits.width.min, max: widthLimit, value: widthValue, step: 5,
                  onChange: (value) => { resize(value); saveSize(); } }} />
              <BlockToolButton aria-label="Reset size" title="Reset size" onClick={() => updateAttributes({ width: null, height: null })}>
                <BlockToolIcon kind="reset" />
              </BlockToolButton>
            </>}
            <BlockToolButton aria-label="Replace picture" title="Replace picture" onClick={() => setPicking(true)}>
              <BlockToolIcon kind="replace" />
            </BlockToolButton>
            <BlockToolButton aria-label="Remove picture" title="Remove picture" className="text-danger!" onClick={() => { deleteNode(); editor.commands.focus(); }}>
              <BlockToolIcon kind="remove" />
            </BlockToolButton>
          </BlockToolbar>}
          {canResize && resizeMode.resizing && <ResizeHandles
            width={{ min: pictureResizeLimits.width.min, max: widthLimit, value: widthValue, step: 5, onChange: resize }}
            aspect={aspect}
            alignment={alignment}
            inline={compact}
            getColumnWidth={() => frame.current?.parentElement?.getBoundingClientRect().width}
            onResizeEnd={saveSize}
            onEscape={resizeMode.exitResize}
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
