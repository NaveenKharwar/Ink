// A stand-in for apps/embedder, for CI only. Same words give the same 768-dim unit vector, so
// Related and search have something to rank without downloading a model.
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { configurationId } from "../src/embeddings/configuration.js";

const DIMENSIONS = 768;
const settings = JSON.parse(readFileSync(new URL("../config/gemma-settings.json", import.meta.url), "utf8"));
const configId = configurationId(settings.configuration);
const secret = process.env.EMBEDDER_SECRET ?? "";
const port = Number(process.env.FAKE_EMBEDDER_PORT ?? 8001);

function vectorFor(text: string): number[] {
  const vector = new Array<number>(DIMENSIONS).fill(0);
  const words = text.normalize("NFC").toLowerCase().match(/\p{L}[\p{L}\p{N}]*/gu) ?? [text];
  for (const word of words) {
    const hash = createHash("sha256").update(word).digest();
    for (let i = 0; i < 4; i++) {
      const idx = hash.readUInt16BE(i * 2) % DIMENSIONS;
      vector[idx] = vector[idx]! + 1;
    }
  }
  const norm = Math.hypot(...vector) || 1;
  return vector.map((v) => v / norm);
}

function authorized(header: string | string[] | undefined): boolean {
  if (!secret) return true;
  if (typeof header !== "string") return false;
  const a = Buffer.from(header, "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, configurationId: configId }));
    return;
  }
  if (!authorized(req.headers["x-embedder-secret"])) {
    res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "unauthorized" }));
    return;
  }
  if (req.method !== "POST" || (req.url !== "/embed-v2" && req.url !== "/passages-v2")) {
    res.writeHead(404).end();
    return;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (req.url === "/embed-v2") {
      const { task, texts } = body as { task: string; texts: string[] };
      const vectors = texts.map(vectorFor);
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ configurationId: configId, task, vectors }));
      return;
    }
    const { text, title } = body as { text: string; title: string | null };
    const end = text.length;
    const vector = vectorFor([title ?? "", text].filter(Boolean).join(" "));
    res.writeHead(200, { "Content-Type": "application/json" }).end(
      JSON.stringify({
        configurationId: configId,
        passages: [
          { task: "document", start: 0, end, vector },
          { task: "memory", start: 0, end, vector }
        ]
      })
    );
  } catch {
    res.writeHead(400).end();
  }
}).listen(port, "127.0.0.1", () => console.log(`fake embedder on 127.0.0.1:${port}`));
