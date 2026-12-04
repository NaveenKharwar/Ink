export type PictureType = "image/jpeg" | "image/webp";
export type Picture = { bytes: Buffer; type: PictureType };
// Each picture has a full object and may have a small copy for grids.
export type PictureSize = "full" | "small";

/**
 * Where a writer's pictures (covers, pictures in Notes) are kept. Every call names the
 * writer, and a store only ever looks inside that writer's own folder.
 */
export interface PictureStore {
  put(userId: string, key: string, picture: Picture): Promise<void>;
  get(userId: string, key: string): Promise<Picture | null>;
  deleteKey(userId: string, key: string): Promise<void>;
  /** Deletes every file in the writer's folder (their account is being deleted). */
  deleteAll(userId: string): Promise<void>;
}

const BUCKET = "pictures";

/**
 * Supabase Storage, private bucket, one folder per writer. Only this API reaches it (with the
 * service key); the bucket has no policies, so browsers cannot read it directly.
 */
export function supabasePictureStore(supabaseUrl: string, serviceKey: string): PictureStore {
  const path = (userId: string, key: string) => `${encodeURIComponent(userId)}/${encodeURIComponent(key)}`;
  const url = (userId: string, key: string) =>
    new URL(`/storage/v1/object/${BUCKET}/${path(userId, key)}`, supabaseUrl);
  const auth = { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey };

  return {
    async put(userId, key, picture) {
      const res = await fetch(url(userId, key), {
        method: "POST",
        headers: { ...auth, "Content-Type": picture.type, "Cache-Control": "private, max-age=31536000" },
        body: new Uint8Array(picture.bytes)
      });
      if (!res.ok) throw new Error(`Storage refused the picture (${res.status})`);
    },
    async get(userId, key) {
      const res = await fetch(url(userId, key), { headers: auth });
      // Storage answers a missing object with 400 or 404.
      if (res.status === 400 || res.status === 404) return null;
      if (!res.ok) throw new Error(`Storage could not read the picture (${res.status})`);
      const type = res.headers.get("content-type");
      return { bytes: Buffer.from(await res.arrayBuffer()), type: type === "image/webp" ? "image/webp" : "image/jpeg" };
    },
    async deleteKey(userId, key) {
      const res = await fetch(new URL(`/storage/v1/object/${BUCKET}`, supabaseUrl), {
        method: "DELETE",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: [path(userId, key)] })
      });
      if (!res.ok) throw new Error(`Storage could not delete the picture (${res.status})`);
    },
    async deleteAll(userId) {
      const folder = encodeURIComponent(userId);
      // A page at a time: each page is deleted before the next is listed, so the list always starts at the top.
      for (let round = 0; round < 1000; round += 1) {
        const listed = await fetch(new URL(`/storage/v1/object/list/${BUCKET}`, supabaseUrl), {
          method: "POST",
          headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify({ prefix: folder, limit: 100, offset: 0 })
        });
        if (!listed.ok) throw new Error(`Storage could not list the pictures (${listed.status})`);
        const names = ((await listed.json()) as Array<{ name: string }>).map((item) => `${folder}/${item.name}`);
        if (names.length === 0) return;
        const res = await fetch(new URL(`/storage/v1/object/${BUCKET}`, supabaseUrl), {
          method: "DELETE",
          headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify({ prefixes: names })
        });
        if (!res.ok) throw new Error(`Storage could not delete the pictures (${res.status})`);
      }
      throw new Error("Storage kept listing pictures after they were deleted");
    }
  };
}

/** Kept in memory: for tests. */
export function memoryPictureStore(): PictureStore {
  const pictures = new Map<string, Picture>();
  return {
    async put(userId, key, picture) {
      pictures.set(`${userId}/${key}`, picture);
    },
    async get(userId, key) {
      return pictures.get(`${userId}/${key}`) ?? null;
    },
    async deleteKey(userId, key) {
      pictures.delete(`${userId}/${key}`);
    },
    async deleteAll(userId) {
      for (const key of [...pictures.keys()]) if (key.startsWith(`${userId}/`)) pictures.delete(key);
    }
  };
}
