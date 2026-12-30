// Where the writer is: a blank page at `/`, one piece at `/p/<id>`, All writing at `/all`,
// their Files at `/files`, or their Profile at `/profile`.
// The address holds only random ids, season names, enums, flags, and page numbers — never any writing.
import type { PieceStatus, PieceStyle } from "@ink/schemas";

// Any other address is `unknown`: a mistyped address shows "This page isn't here".
export type Route =
  | { kind: "new" }
  | { kind: "piece"; id: string }
  | { kind: "missing" }
  | { kind: "all" }
  | { kind: "pictures" }
  | { kind: "profile" }
  | { kind: "unknown" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_INT = /^[1-9]\d*$/;
const MAX_PDF_PAGE = 1_000_000;

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function parseRoute(pathname: string): Route {
  if (pathname === "/" || pathname === "/index.html") return { kind: "new" };
  if (/^\/all\/?$/.test(pathname)) return { kind: "all" };
  if (/^\/(?:files|pictures)\/?$/.test(pathname)) return { kind: "pictures" };
  if (/^\/profile\/?$/.test(pathname)) return { kind: "profile" };
  const match = /^\/p\/([^/]+)\/?$/.exec(pathname);
  if (!match) return { kind: "unknown" };
  return UUID.test(match[1]!) ? { kind: "piece", id: match[1]!.toLowerCase() } : { kind: "missing" };
}

export const pieceAddress = (id: string) => `/p/${id}`;

export const ALL_WRITING = "/all";

export const PROFILE = "/profile";

export const FILES = "/files";

function formatQuery(params: URLSearchParams, searchFlag: boolean): string {
  const rest = params.toString();
  if (!searchFlag) return rest ? `?${rest}` : "";
  return rest ? `?${rest}&search` : "?search";
}

function readParams(search: string): { params: URLSearchParams; hasSearch: boolean } {
  const params = new URLSearchParams(search);
  const hasSearch = params.has("search");
  params.delete("search");
  return { params, hasSearch };
}

function parsePositivePage(raw: string | null): number {
  if (!raw || !POSITIVE_INT.test(raw)) return 1;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= MAX_PDF_PAGE ? parsed : 1;
}

// What All writing is narrowed to, kept in the address so Back, refresh and links keep it:
// `/all?season=2025-winter`, `/all?filter=draft`, either with `&style=notes`. A season and
// Drafts or Finished are never on at once (the season wins). Anything unknown is left out.
export type AllQuery = { season: string | null; filter: PieceStatus | null; style: PieceStyle | null };

const SEASON = /^(\d{4})-([a-z]{3,12})$/i;
const STATUSES: PieceStatus[] = ["draft", "finished"];
const STYLES: PieceStyle[] = ["poem", "story", "notes"];

export function parseAllQuery(search: string): AllQuery {
  const params = new URLSearchParams(search);
  const season = SEASON.exec(params.get("season") ?? "");
  const filter = params.get("filter") as PieceStatus | null;
  const style = params.get("style") as PieceStyle | null;
  // The app's season keys are "2025-Winter": the year, then the name with a capital.
  const key = season ? `${season[1]}-${season[2]![0]!.toUpperCase()}${season[2]!.slice(1).toLowerCase()}` : null;
  return {
    season: key,
    filter: !key && filter && STATUSES.includes(filter) ? filter : null,
    style: style && STYLES.includes(style) ? style : null
  };
}

export function allAddress({ season = null, filter = null, style = null }: Partial<AllQuery> = {}): string {
  const params = new URLSearchParams();
  if (season) params.set("season", season.toLowerCase());
  else if (filter) params.set("filter", filter);
  if (style) params.set("style", style);
  const query = params.toString();
  return query ? `${ALL_WRITING}?${query}` : ALL_WRITING;
}

// Piece workspace view/mode state: Focus mode (`?focus=1`), Study PDF or rough sheet
// (`?study=<uuid>&page=<n>`), and Version History (`?history=1&version=<uuid|live>&view=clean`).
// When both `history` and `study` appear, History takes precedence because it covers the screen.
export type HistoryViewMode = "changes" | "clean";
export type HistoryVersionParam = "live" | string | null;

export type PieceQuery = {
  focus: boolean;
  study: string | null;
  page: number;
  history: boolean;
  version: HistoryVersionParam;
  view: HistoryViewMode;
};

const PIECE_QUERY_KEYS = ["focus", "study", "page", "history", "version", "view"] as const;

export function parsePieceQuery(search: string): PieceQuery {
  const params = new URLSearchParams(search);
  const focus = params.get("focus") === "1";
  const history = params.get("history") === "1";
  const rawStudy = params.get("study");
  const study = !history && isUuid(rawStudy) ? rawStudy.toLowerCase() : null;
  const page = study ? parsePositivePage(params.get("page")) : 1;
  const rawVersion = params.get("version");
  const version: HistoryVersionParam = !history
    ? null
    : rawVersion === "live"
      ? "live"
      : isUuid(rawVersion)
        ? rawVersion.toLowerCase()
        : null;
  const view: HistoryViewMode = history && params.get("view") === "clean" ? "clean" : "changes";
  return { focus, study, page, history, version, view };
}

export function withPieceQuery(search: string, patch: Partial<PieceQuery>): string {
  const { params, hasSearch } = readParams(search);
  const current = parsePieceQuery(search);
  const next: PieceQuery = { ...current, ...patch };
  // Enforce mutual exclusion: History overrides Study, and dependent params require their parent.
  if (patch.study !== undefined && patch.study !== null && patch.history === undefined) {
    next.history = false;
  }
  if (next.history) {
    next.study = null;
    next.page = 1;
  } else {
    next.version = null;
    next.view = "changes";
    if (!next.study) next.page = 1;
  }
  for (const key of PIECE_QUERY_KEYS) params.delete(key);
  if (next.focus) params.set("focus", "1");
  if (next.history) {
    params.set("history", "1");
    if (next.version === "live") params.set("version", "live");
    else if (isUuid(next.version)) params.set("version", next.version.toLowerCase());
    if (next.view === "clean") params.set("view", "clean");
  } else if (isUuid(next.study)) {
    params.set("study", next.study.toLowerCase());
    const safePage = Number.isSafeInteger(next.page) && next.page >= 1 ? Math.min(next.page, MAX_PDF_PAGE) : 1;
    if (safePage > 1) params.set("page", String(safePage));
  }
  return formatQuery(params, hasSearch);
}

// Files library query state: filter (`all` omitted, `used` | `unused` | `pdf`),
// picture viewer (`id=<uuid>`), PDF viewer (`pdf=<uuid>`), and PDF page (`page=<n>`).
export type FilesFilter = "all" | "used" | "unused" | "pdf";

export type FilesQuery = {
  filter: FilesFilter;
  pictureId: string | null;
  pdfId: string | null;
  page: number;
};

const FILES_FILTERS: FilesFilter[] = ["used", "unused", "pdf"];
const FILES_QUERY_KEYS = ["filter", "id", "pdf", "page"] as const;

export function parseFilesQuery(search: string): FilesQuery {
  const params = new URLSearchParams(search);
  const rawFilter = params.get("filter") as FilesFilter | null;
  const filter: FilesFilter = rawFilter && FILES_FILTERS.includes(rawFilter) ? rawFilter : "all";
  const rawPdf = params.get("pdf");
  const rawId = params.get("id");
  const pdfId = isUuid(rawPdf) ? rawPdf.toLowerCase() : null;
  const pictureId = !pdfId && isUuid(rawId) ? rawId.toLowerCase() : null;
  const page = pdfId ? parsePositivePage(params.get("page")) : 1;
  return { filter, pictureId, pdfId, page };
}

export function withFilesQuery(search: string, patch: Partial<FilesQuery>): string {
  const { params, hasSearch } = readParams(search);
  const current = parseFilesQuery(search);
  const next: FilesQuery = { ...current, ...patch };
  // Opening one viewer clears the other; page belongs exclusively to the PDF viewer.
  if (patch.pdfId !== undefined && patch.pdfId !== null && patch.pictureId === undefined) {
    next.pictureId = null;
  } else if (patch.pictureId !== undefined && patch.pictureId !== null && patch.pdfId === undefined) {
    next.pdfId = null;
    next.page = 1;
  }
  if (next.pdfId) next.pictureId = null;
  else next.page = 1;

  for (const key of FILES_QUERY_KEYS) params.delete(key);
  if (next.filter && next.filter !== "all" && FILES_FILTERS.includes(next.filter)) {
    params.set("filter", next.filter);
  }
  if (isUuid(next.pdfId)) {
    params.set("pdf", next.pdfId.toLowerCase());
    const safePage = Number.isSafeInteger(next.page) && next.page >= 1 ? Math.min(next.page, MAX_PDF_PAGE) : 1;
    if (safePage > 1) params.set("page", String(safePage));
  } else if (isUuid(next.pictureId)) {
    params.set("id", next.pictureId.toLowerCase());
  }
  return formatQuery(params, hasSearch);
}

// One picture open on the Pictures page, in the query like the filters: `/files?id=<id>`.
export function parsePictureQuery(search: string): string | null {
  return parseFilesQuery(search).pictureId;
}

export const pictureAddress = (id: string, search = "") =>
  `${FILES}${withFilesQuery(search, { pictureId: id, pdfId: null, page: 1 })}`;

// Search open over any page: `search` is added to that page's address (no words, ever: what the
// writer types stays out of the address, history and logs), so a phone's Back closes it.
export const searchIsOpen = (search: string) => new URLSearchParams(search).has("search");

export function withSearch(search: string, open: boolean): string {
  const { params } = readParams(search);
  return formatQuery(params, open);
}

export function parsePdfQuery(search: string): string | null {
  return parseFilesQuery(search).pdfId;
}

export const pdfAddress = (id: string, search = "", page = 1) =>
  `${FILES}${withFilesQuery(search, { pdfId: id, pictureId: null, page })}`;
