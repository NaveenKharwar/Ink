import { Node, type NodeViewRenderer } from "@tiptap/core";
import { blockAlignment } from "@ink/schemas";
import { Plugin, PluginKey } from "@tiptap/pm/state";

type PictureOptions = {
  /** How the picture is drawn in the app (a React view); none in tests. */
  view: NodeViewRenderer | null;
  /** Pictures pasted or dropped into a Notes piece. */
  onFiles: (files: File[]) => void;
};

const imagesIn = (list: FileList | null | undefined): File[] => [...(list ?? [])].filter((file) => file.type.startsWith("image/"));

export const pictureResizeLimits = {
  width: { min: 1, max: 200 },
  height: { min: 24, max: 2400 }
};

export function pictureDimension(axis: keyof typeof pictureResizeLimits, value: unknown): number | null {
  const { min, max } = pictureResizeLimits[axis];
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

export const Picture = Node.create<PictureOptions>({
  name: "picture",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() {
    return { view: null, onFiles: () => {} };
  },

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-picture"),
        renderHTML: (attributes) => ({ "data-picture": attributes.id as string | null })
      },
      width: {
        default: null,
        parseHTML: (element) => pictureDimension("width", Number(element.getAttribute("data-picture-width"))),
        renderHTML: (attributes) => ({ "data-picture-width": pictureDimension("width", attributes.width) })
      },
      alignment: {
        default: null,
        parseHTML: (element) => blockAlignment.safeParse(element.getAttribute("data-picture-alignment")).data ?? null,
        renderHTML: (attributes) => ({ "data-picture-alignment": blockAlignment.safeParse(attributes.alignment).data ?? null })
      },
      height: {
        default: null,
        parseHTML: (element) => pictureDimension("height", Number(element.getAttribute("data-picture-height"))),
        renderHTML: (attributes) => ({ "data-picture-height": pictureDimension("height", attributes.height) })
      }
    };
  },

  parseHTML() {
    return [{ tag: "figure[data-picture]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["figure", HTMLAttributes];
  },

  addNodeView() {
    return this.options.view;
  },

  addProseMirrorPlugins() {
    const { editor, options } = this;
    // Only Notes takes pictures; elsewhere a pasted or dropped picture is left alone.
    const take = (files: File[]) => {
      if (!files.length || editor.storage.stanzaKeys.style !== "notes") return false;
      options.onFiles(files);
      return true;
    };
    return [
      new Plugin({
        key: new PluginKey("picturePaste"),
        props: {
          handlePaste: (_view, event) => take(imagesIn(event.clipboardData?.files)),
          handleDrop: (_view, event) => take(imagesIn((event as DragEvent).dataTransfer?.files))
        }
      })
    ];
  }
});
