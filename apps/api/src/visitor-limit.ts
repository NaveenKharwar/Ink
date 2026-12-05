import { createHmac, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { proxyClientIp } from "./client-ip.js";
import { tooMany } from "./rate-limit.js";

export type VisitorLimits = { allow(ip: string): boolean };
export type DeletionProtection = { proxyIp: string; limits: VisitorLimits };

/**
 * Ephemeral per-process counts. Capacity exhaustion denies untracked visitors without
 * evicting live windows. The caller explicitly chooses the memory capacity.
 */
export function memoryVisitorLimits(maxClients: number, now: () => number = Date.now): VisitorLimits {
  if (!Number.isSafeInteger(maxClients) || maxClients < 1) throw new Error("Visitor capacity must be a positive integer");
  const salt = randomBytes(32);
  const windows = new Map<string, { until: number; used: number }>();
  let pruneAfter = 0;
  return {
    allow(ip) {
      const time = now();
      if (time >= pruneAfter) {
        for (const [key, entry] of windows) if (entry.until <= time) windows.delete(key);
        pruneAfter = time + 60_000;
      }
      const key = createHmac("sha256", salt).update(ip).digest("hex");
      let entry = windows.get(key);
      if (entry && entry.until <= time) {
        windows.delete(key);
        entry = undefined;
      }
      if (!entry) {
        if (windows.size >= maxClients) return false;
        entry = { until: time + 60_000, used: 0 };
        windows.set(key, entry);
      }
      if (entry.used >= 30) return false;
      entry.used++;
      return true;
    }
  };
}

/** Runs before parsing a deletion token; identity failures never reach account storage. */
export function protectDeletion({ proxyIp, limits }: DeletionProtection) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = proxyClientIp(request.raw.socket.remoteAddress ?? "", proxyIp, request.raw.rawHeaders);
    if (!ip) {
      return reply.header("Retry-After", "60").code(503).send({
        error: "request_protection_unavailable",
        message: "This request can't be checked right now. Try again later."
      });
    }
    if (!limits.allow(ip)) return tooMany(reply);
  };
}
