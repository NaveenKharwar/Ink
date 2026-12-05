import { isIP } from "node:net";

/** Accept one plain IP address and use one spelling for equivalent IPv6 addresses. */
export function canonicalClientIp(value: string): string | null {
  if (value.includes("%") || value.trim() !== value) return null;
  const family = isIP(value);
  if (family === 4) return value;
  if (family !== 6) return null;
  const normalized = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (mapped) {
    const high = parseInt(mapped[1]!, 16);
    const low = parseInt(mapped[2]!, 16);
    return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  return normalized;
}

/**
 * A proxy identity is valid only from the configured immediate peer and exactly one header.
 * Raw headers retain duplicate fields that Node's normalized headers can merge.
 */
export function proxyClientIp(peer: string, trustedProxy: string, rawHeaders: readonly string[]): string | null {
  const expected = canonicalClientIp(trustedProxy);
  if (!expected || canonicalClientIp(peer) !== expected) return null;
  const values: string[] = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    if (rawHeaders[i]!.toLowerCase() === "x-ink-visitor-ip") values.push(rawHeaders[i + 1]!);
  }
  return values.length === 1 ? canonicalClientIp(values[0]!) : null;
}
