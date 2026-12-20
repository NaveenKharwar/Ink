# Rough sheets and Excalidraw

Rough sheets embed a blank drawing canvas inside a piece. Each sheet syncs with the piece through the existing Yjs document state (`studySheets`), so drawings persist across reloads and follow the writer's account across devices.

## Credits

Rough sheets are powered by **[Excalidraw](https://excalidraw.com/)** (`@excalidraw/excalidraw`), an open-source virtual whiteboard released under the **MIT License**.

- Project: https://github.com/excalidraw/excalidraw
- License: MIT (no license key, no watermark)

Thank you to the Excalidraw team and contributors for building and maintaining it. Ink includes Excalidraw as part of the app at no additional charge on every plan.

## How it works

- `apps/web/src/writing/RoughSheetCanvas.tsx` loads `@excalidraw/excalidraw` dynamically so writers only download the bundle when they open or preview a rough sheet.
- Inside a piece, the inline `StudyCard` displays a cached static preview. Visible cards generate thumbnails for the committed revision, theme, and preview dimensions. Opening the card mounts the Excalidraw editor in a headless `Dialog`.
- The active Ink scheme (`paper`, `saffron`, or `night`) maps to Excalidraw's `light` or `dark` theme.
- The `studySheets` Yjs map holds sheet metadata. The `studyEdits` map holds independent layout fields and scene revisions. A scene save replaces its own base revision. Concurrent branches remain available as separate downloads.
- A sheet or mark edit that exceeds the piece sync budget stays in a writer-scoped draft on the device. The piece keeps its accepted snapshot and offers the draft as a download.
