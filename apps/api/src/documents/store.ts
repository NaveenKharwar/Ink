export interface DocumentStore {
  put(userId: string, key: string, bytes: Buffer): Promise<void>;
  get(userId: string, key: string): Promise<Buffer | null>;
  deleteKey(userId: string, key: string): Promise<void>;
}

export function supabaseDocumentStore(supabaseUrl: string, serviceKey: string): DocumentStore {
  const bucket = "documents";
  const auth = { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey };
  const path = (userId: string, key: string) => `${encodeURIComponent(userId)}/${encodeURIComponent(key)}`;
  const objectUrl = (userId: string, key: string) => new URL(`/storage/v1/object/${bucket}/${path(userId, key)}`, supabaseUrl);
  const remove = async (names: string[]) => {
    const response = await fetch(new URL(`/storage/v1/object/${bucket}`, supabaseUrl), {
      method: "DELETE", signal: AbortSignal.timeout(60_000), headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: names })
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`Storage could not delete the documents (${response.status})`);
  };
  return {
    async put(userId, key, bytes) {
      const response = await fetch(objectUrl(userId, key), {
        method: "POST", headers: { ...auth, "Content-Type": "application/pdf", "Cache-Control": "no-store" }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(60_000)
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error(`Storage refused the document (${response.status})`);
    },
    async get(userId, key) {
      const response = await fetch(objectUrl(userId, key), { headers: auth, signal: AbortSignal.timeout(60_000) });
      if (response.status === 404) return null;
      if (response.status === 400) {
        const problem = await response.json().catch(() => null) as { statusCode?: string } | null;
        if (problem?.statusCode === "404") return null;
      }
      if (!response.ok) throw new Error(`Storage could not read the document (${response.status})`);
      return Buffer.from(await response.arrayBuffer());
    },
    async deleteKey(userId, key) { await remove([path(userId, key)]); },
  };
}
