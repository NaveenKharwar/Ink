import type { PictureCrop } from "@ink/schemas";
import { useEffect, useRef, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { COVER_ASPECT, coverLayout, tidyCrop } from "../lib/coverLayout";
import { addPicture, cachedPictureDimensions, choosePicture, PictureError, PICTURE_MESSAGES, usePicture, usePictureList } from "../lib/pictures";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Loader } from "../ui/Loader";
import { Skeleton } from "../ui/Skeleton";
import { NoteIcon } from "./icons";
import { PictureDropHint, PictureGrid, pictureDropHighlight, usePictureDrop } from "./PictureLibrary";
import { PictureTile, UploadTile } from "./PictureTile";
import { FadeScroll } from "../ui/FadeScroll";

type Props = {
  wide: boolean;
  /** A cover is cropped to the cover's shape after it is chosen; a picture in Notes is used as it is. */
  purpose: "cover" | "notes";
  /** Open straight on the crop step (the cover's Crop), with the crop it has now. */
  start?: { id: string; crop: PictureCrop };
  onPick: (id: string, crop: PictureCrop | null) => void;
  onClose: () => void;
};

const MAX_ZOOM = 3;

/**
 * Choose a picture: upload a new one (the first tile) or pick one of your pictures. For a cover,
 * a crop step follows. The crop is kept with the cover; the picture itself never changes.
 */
export function PicturePicker({ wide, purpose, start, onPick, onClose }: Props) {
  const list = usePictureList();
  const [cropping, setCropping] = useState<{ id: string; initial?: PictureCrop } | null>(start ? { id: start.id, initial: start.crop } : null);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const uploadInProgress = useRef(false);
  const open = useRef(false);

  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  const choose = (id: string) => (purpose === "cover" ? setCropping({ id }) : onPick(id, null));

  const upload = async (file: File) => {
    if (!open.current || uploadInProgress.current) return;
    uploadInProgress.current = true;
    setMessage(null);
    setUploading(true);
    try {
      const added = await addPicture(file);
      await added.uploaded;
      if (!open.current) return;
      void list.refresh();
      choose(added.id);
    } catch (err) {
      if (open.current) setMessage(err instanceof PictureError ? err.message : PICTURE_MESSAGES.failed);
    } finally {
      uploadInProgress.current = false;
      if (open.current) setUploading(false);
    }
  };
  const chooseAndUpload = async () => {
    const file = await choosePicture();
    if (file) await upload(file);
  };
  const { dragging, dropHandlers } = usePictureDrop((files) => {
    if (uploadInProgress.current) return;
    if (files.length === 1) void upload(files[0]!);
    else setMessage(files.length ? "Drop one picture at a time." : PICTURE_MESSAGES["not-a-picture"]);
  });

  const title = cropping ? "Crop the cover" : purpose === "cover" ? "Choose a cover" : "Add a picture";

  return (
    <Dialog native title={title} wide={wide} onClose={onClose} className={cropping ? undefined : "w-[720px] min-h-[260px]"}>
      {cropping ? (
        <CropStep
          id={cropping.id}
          initial={cropping.initial}
          onBack={start ? onClose : () => setCropping(null)}
          backLabel={start ? "Cancel" : "Back"}
          onUse={(crop) => onPick(cropping.id, crop)}
        />
      ) : (
        <FadeScroll
          {...dropHandlers}
          className={`relative min-h-0 grow px-[var(--page-gutter)] py-5 transition-colors duration-150 wide:px-6 ${dragging ? pictureDropHighlight : ""}`}
        >
          {dragging && <PictureDropHint className="absolute inset-x-6 bottom-4 z-10">Drop one picture to upload</PictureDropHint>}
          {message && (
            <p role="status" className="m-0 mb-4 flex items-center gap-2 text-[13px] leading-5 text-ink">
              <NoteIcon size={16} />
              {message}
            </p>
          )}
          <PictureGrid>
            <UploadTile busy={uploading} onClick={() => void chooseAndUpload()} />
            {list.items
              ? list.items.map((item) => (
                  <PictureTile key={item.id} id={item.id} preview={item.preview} label="Use this picture" busy={uploading} onClick={() => choose(item.id)} />
                ))
              : !list.failed &&
                Array.from({ length: 5 }, (_, i) => (
                  <Skeleton key={i} className="aspect-square w-full rounded-md" />
                ))}
          </PictureGrid>
          {list.failed && (
            <p className="m-0 mt-4 text-[13px] text-ink-muted">Ink couldn't load your pictures. You can still upload a new one.</p>
          )}
        </FadeScroll>
      )}
    </Dialog>
  );
}

function CropStep({
  id,
  initial,
  onBack,
  backLabel,
  onUse
}: {
  id: string;
  initial?: PictureCrop;
  onBack: () => void;
  backLabel: string;
  onUse: (crop: PictureCrop) => void;
}) {
  const url = usePicture(id);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);
  const [natural, setNatural] = useState(() => cachedPictureDimensions(id));
  const [decodeFailed, setDecodeFailed] = useState(false);
  // Restore against the original frame shape, including covers saved with the earlier aspect ratio.
  const saved = initial && tidyCrop(initial);
  const aspect = saved && natural ? coverLayout(natural, saved).aspectRatio : COVER_ASPECT;
  const loadingDimensions = Boolean(saved && !natural);
  const failDecode = () => setDecodeFailed(true);

  return (
    <>
      <div className="relative min-h-0 grow bg-[#111] wide:h-[440px] wide:grow-0">
        {url && url !== "failed" && !decodeFailed && !loadingDimensions ? (
          <Cropper
            image={url}
            crop={position}
            zoom={zoom}
            maxZoom={MAX_ZOOM}
            aspect={aspect}
            showGrid={false}
            initialCroppedAreaPercentages={saved}
            mediaProps={{ onError: failDecode }}
            onCropChange={setPosition}
            onZoomChange={setZoom}
            onCropAreaChange={setArea}
            style={{ cropAreaStyle: { border: "1px solid rgba(255,255,255,0.9)", color: "rgba(0,0,0,0.55)" } }}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-[13px] text-white/80">
            {url === "failed" || decodeFailed ? "This picture couldn't be loaded." : <Loader delayMs={300} label="Loading the picture" />}
            {loadingDimensions && url && url !== "failed" && !decodeFailed && (
              <img
                src={url}
                className="hidden"
                alt=""
                onError={failDecode}
                onLoad={({ currentTarget }) => setNatural({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
              />
            )}
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 px-[var(--page-gutter)] py-4 wide:px-6">
        <label className="flex items-center gap-2.5 text-[13px] text-ink-muted">
          Zoom
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="w-[180px] accent-ink"
          />
        </label>
        <span className="text-[13px] text-ink-muted">Drag the picture to place it</span>
        <div className="ml-auto flex gap-2">
          <Button onClick={onBack}>{backLabel}</Button>
          <Button
            look="main"
            disabled={!area || decodeFailed}
            onClick={() => area && onUse(tidyCrop(area))}
          >
            Use this
          </Button>
        </div>
      </div>
    </>
  );
}
