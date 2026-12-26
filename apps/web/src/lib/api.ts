import type {
  DocumentItem,
  ExportResponse,
  FeedbackInput,
  LibraryResponse,
  OnboardingCompletionStatus,
  OnboardingStateResponse,
  PendingDeletionResponse,
  NoticedResponse,
  Piece,
  PieceVersionsResponse,
  RelatedResponse,
  PictureListResponse,
  PictureUsesResponse,
  SearchResponse,
  SyncPieceInput,
  SyncPieceOutput
} from "@ink/schemas";
import { supabase } from "./supabase";
import { reportTrouble, troubleOf } from "./trouble";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;

  constructor(status: number, code: string, message: string, requestId: string | null = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

// `quiet` is for calls that handle being offline themselves (saving keeps the writing on the device,
// the Noticed remark is only extra): they never take the screen over. A session that ended still does.
type Init = RequestInit & { quiet?: boolean; writer?: string };

// Every call carries the signed-in writer's access token; supabase-js refreshes it when needed.
// When a call fails because of Ink or the connection, the whole app is told once (lib/trouble.ts),
// so the writer sees one screen and no call has to show its own complaint.
async function send(path: string, { quiet = false, writer, ...init }: Init = {}): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (writer && data.session?.user.id !== writer) throw new Error("The signed-in writer changed");
  if (!token) throw new ApiError(401, "unauthorized", "Not signed in");

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch (err) {
    if ((err as { name?: string })?.name !== "AbortError") {
      const trouble = troubleOf(null, quiet);
      if (trouble) reportTrouble(trouble);
    }
    throw err;
  }
  if (!res.ok) {
    const trouble = troubleOf(res.status, quiet);
    if (trouble) reportTrouble(trouble);
    const err = ((await res.json().catch(() => null)) ?? {}) as { error?: string; message?: string };
    throw new ApiError(res.status, err.error ?? "unknown", err.message ?? res.statusText, res.headers.get("x-request-id"));
  }
  return res;
}

export async function signedInWriter() {
  const { data } = await supabase.auth.getSession();
  const writer = data.session?.user.id;
  if (!writer) throw new ApiError(401, "unauthorized", "Not signed in");
  return writer;
}

async function request<T>(path: string, init: Init = {}): Promise<T> {
  const res = await send(path, init);
  return (res.status === 204 ? null : await res.json().catch(() => null)) as T;
}

export const pieces = {
  // Writing goes through sync: it merges with what other devices wrote.
  sync: (id: string, input: SyncPieceInput) =>
    request<SyncPieceOutput>(`/api/pieces/${encodeURIComponent(id)}/sync`, { method: "POST", body: JSON.stringify(input), quiet: true }),
  // Only the writer's own answer to "Done with this?" sets this; it does not count as editing the piece.
  setStatus: async (id: string, status: "draft" | "finished") => {
    await send(`/api/pieces/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status }) });
  },
  // "Keep it out of Ink's memory" (false) and "Put it back" (true): a kept-out piece is not looked at beside others.
  setInMemory: async (id: string, include: boolean) => {
    await send(`/api/pieces/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ includeInMemory: include }) });
  },
  // Gone for good, with everything Ink made from it. A piece the server never had counts as deleted.
  remove: async (id: string) => {
    try {
      await send(`/api/pieces/${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) throw err;
    }
  },
  // Asks nothing and answers nothing: whether the sign-in is still accepted, before any page is shown.
  session: async () => {
    await send("/api/session");
  },
  library: () => request<LibraryResponse>("/api/library"),
  get: (id: string) => request<Piece>(`/api/pieces/${encodeURIComponent(id)}`),
  versions: (id: string, signal?: AbortSignal) =>
    request<PieceVersionsResponse>(`/api/pieces/${encodeURIComponent(id)}/versions`, { signal, quiet: true }),
  snapshotVersion: async (id: string) => {
    await send(`/api/pieces/${encodeURIComponent(id)}/versions`, { method: "POST" });
  },
  restoreVersion: (id: string, versionId: string, stateVector?: string) =>
    request<SyncPieceOutput>(`/api/pieces/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/restore`, {
      method: "POST",
      body: JSON.stringify(stateVector ? { stateVector } : {})
    }),
  // What Echoes shows beside a piece. "Not related" hides a piece beside this one for good.
  related: (id: string, signal?: AbortSignal) => request<RelatedResponse>(`/api/pieces/${encodeURIComponent(id)}/related`, { signal }),
  dismiss: async (id: string, otherId: string) => {
    await send(`/api/pieces/${encodeURIComponent(id)}/related/${encodeURIComponent(otherId)}/dismissed`, { method: "PUT" });
  },
  restore: async (id: string, otherId: string) => {
    await send(`/api/pieces/${encodeURIComponent(id)}/related/${encodeURIComponent(otherId)}/dismissed`, { method: "DELETE" });
  },
  // The one quiet remark under the All writing title; `noticed` is null when nothing is close.
  noticed: (signal?: AbortSignal) => request<NoticedResponse>("/api/noticed", { signal, quiet: true }),
  // "words" answers quickly; "close" (close in meaning) waits for the embedder and can be slow.
  search: (q: string, signal?: AbortSignal, part?: "words" | "close") =>
    request<SearchResponse>(`/api/search?${new URLSearchParams(part ? { q, part } : { q })}`, { signal })
};

// The writer's own pictures (covers, pictures in Notes), as their bytes. The API only ever reads
// and writes the signed-in writer's own pictures.
export const pictures = {
  // The small copy (for grids) goes with `size: "small"`; the picture itself carries its tiny preview.
  put: async (id: string, picture: Blob, options: { size?: "small"; preview?: string } = {}) => {
    const headers: Record<string, string> = { "Content-Type": picture.type };
    if (options.preview) headers["Ink-Picture-Preview"] = options.preview;
    const query = options.size ? `?size=${options.size}` : "";
    await send(`/api/files/pictures/${encodeURIComponent(id)}${query}`, { method: "PUT", body: picture, headers });
  },
  get: async (id: string, size: "full" | "small" = "full", writer?: string) =>
    (await send(`/api/files/pictures/${encodeURIComponent(id)}${size === "small" ? "?size=small" : ""}`, { quiet: true, writer })).blob(),
  list: (writer?: string) => request<PictureListResponse>("/api/files/pictures", { writer }),
  uses: (id: string) => request<PictureUsesResponse>(`/api/files/pictures/${encodeURIComponent(id)}/uses`),
  // Also takes it out of every piece that uses it.
  remove: async (id: string) => {
    await send(`/api/files/pictures/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
};

export const files = {
  list: async (writer: string, signal?: AbortSignal) => {
    const { fileLibraryResponse } = await import("@ink/schemas");
    return fileLibraryResponse.parse(await request<unknown>("/api/files", { writer, signal, quiet: true }));
  }
};

const documentPath = (id: string) => "/api/files/pdfs/" + encodeURIComponent(id);

export const documents = {
  list: async (writer: string, signal?: AbortSignal) => {
    const { documentList } = await import("@ink/schemas");
    return documentList.parse(await request<unknown>("/api/files/pdfs", { writer, signal, quiet: true }));
  },
  get: async (writer: string, id: string, signal?: AbortSignal) =>
    (await send(documentPath(id), { writer, signal, quiet: true })).blob(),
  put: async (writer: string, item: DocumentItem, body: Blob) =>
    send(documentPath(item.id) + "?" + new URLSearchParams({ name: item.name }), {
      method: "PUT", headers: { "Content-Type": "application/pdf" }, body, writer, quiet: true
    }),
  uses: (writer: string, id: string, signal?: AbortSignal) =>
    request<PictureUsesResponse>(documentPath(id) + "/uses", { writer, signal, quiet: true }),
  remove: async (writer: string, id: string) =>
    send(documentPath(id), { method: "DELETE", writer, quiet: true })
};

// Account onboarding, "Download all my writing", and deleting the account.
export const account = {
  onboarding: () => request<OnboardingStateResponse>("/api/account/onboarding"),
  completeOnboarding: (writer: string, status: OnboardingCompletionStatus) =>
    request<OnboardingStateResponse>("/api/account/onboarding", {
      method: "PUT",
      body: JSON.stringify({ status }),
      writer,
      quiet: true
    }),
  // The writer's pieces with what a download needs, a page at a time (newest first).
  exportPage: (cursor?: string, writer?: string) => request<ExportResponse>(`/api/export${cursor ? `?${new URLSearchParams({ cursor })}` : ""}`, { writer }),
  // Emails the writer a link that opens the page where the account is deleted. Nothing is deleted yet.
  sendDeleteLink: async () => {
    await send("/api/account/delete-link", { method: "POST", quiet: true });
  }
};

// Authenticated in-app feedback and optional writer research contact requests.
export const feedback = {
  send: async (input: FeedbackInput) => {
    await send("/api/feedback", { method: "POST", body: JSON.stringify(input), quiet: true });
  }
};

// The page the delete link opens works without signing in: the link's token is the proof. These calls
// carry no sign-in and never take the screen over; the page says what went wrong itself.
async function deletionCall(path: string, token: string): Promise<Response> {
  return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
}

export type DeletionAnswer<T> = { ok: true; value: T } | { ok: false; problem: "link-expired" | "offline" | "unknown" };

async function deletionAnswer<T>(run: () => Promise<Response>, read: (res: Response) => Promise<T>): Promise<DeletionAnswer<T>> {
  let res: Response;
  try {
    res = await run();
  } catch {
    return { ok: false, problem: "offline" };
  }
  if (res.status === 404) return { ok: false, problem: "link-expired" };
  if (!res.ok) return { ok: false, problem: "unknown" };
  return { ok: true, value: await read(res) };
}

export const deletion = {
  check: (token: string) => deletionAnswer(() => deletionCall("/api/account/deletion/check", token), (res) => res.json() as Promise<PendingDeletionResponse>),
  confirm: (token: string) => deletionAnswer(() => deletionCall("/api/account/deletion", token), async () => undefined)
};
