export type RemoveTargetKind = "cover" | "image" | "pdf" | "rough";

export type RemoveConfirmationCopy = {
  title: string;
  filename?: string;
  description: string;
  confirmLabel: string;
};

const TARGET_COPY: Record<RemoveTargetKind, Omit<RemoveConfirmationCopy, "filename">> = {
  cover: {
    title: "Remove cover?",
    description: "This will remove the cover from this piece.",
    confirmLabel: "Remove cover"
  },
  image: {
    title: "Remove image?",
    description: "This will remove the image from your writing.",
    confirmLabel: "Remove image"
  },
  pdf: {
    title: "Remove PDF?",
    description: "This will remove the PDF from your writing.",
    confirmLabel: "Remove PDF"
  },
  rough: {
    title: "Remove rough sheet?",
    description: "This will remove the rough sheet from your writing.",
    confirmLabel: "Remove rough sheet"
  }
};

/**
 * Shared copy configuration for destructive removal confirmations across desktop popovers
 * and mobile modal dialogs. Never repeats a filename inside the title or button label.
 */
export function getRemoveConfirmation(kind: RemoveTargetKind, filename?: string): RemoveConfirmationCopy {
  const base = TARGET_COPY[kind];
  const trimmed = filename?.trim();
  return kind === "pdf" && trimmed ? { ...base, filename: trimmed } : base;
}
