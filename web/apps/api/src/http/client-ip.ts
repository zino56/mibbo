import { BlockList, isIP } from "node:net";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context, MiddlewareHandler } from "hono";
import { CLIENT_IP_HEADER } from "../auth/index.js";

/**
 * Adapted from research/rakazo/apps/api/src/http/client-ip.ts and socket-peer.ts.
 * Strips client-supplied x-mibbo-client-ip and resolves the real peer/proxy IP.
 */
export function socketPeer(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
}

function normalizeIp(address: string): string {
  const trimmed = address.trim();
  return trimmed.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");
}

function buildTrustedRange(entries: string[]): BlockList {
  const ranges = new BlockList();
  for (const entry of entries) {
    const [addr = "", prefix] = entry.split("/");
    const family = isIP(addr);
    if (!family) continue;
    const type = family === 6 ? "ipv6" : "ipv4";
    if (prefix === undefined) {
      ranges.addAddress(addr, type);
    } else {
      const bits = Number(prefix);
      if (Number.isInteger(bits) && bits >= 0 && bits <= (family === 6 ? 128 : 32)) {
        ranges.addSubnet(addr, bits, type);
      }
    }
  }
  return ranges;
}

export function clientIpMiddleware(trustedProxies: string[]): MiddlewareHandler {
  const ranges = buildTrustedRange(trustedProxies);
  return async (c, next) => {
    const rawPeer = socketPeer(c);
    const peer = rawPeer ? normalizeIp(rawPeer) : undefined;
    let resolved = peer;

    if (peer) {
      const family = isIP(peer);
      const isTrusted =
        family > 0 && ranges.check(peer, family === 6 ? "ipv6" : "ipv4");
      if (isTrusted) {
        const forwarded = c.req.header("x-forwarded-for");
        if (forwarded) {
          const hops = forwarded
            .split(",")
            .map((h) => normalizeIp(h))
            .filter((h) => isIP(h) > 0);
          for (let i = hops.length - 1; i >= 0; i--) {
            const hop = hops[i]!;
            const hopFamily = isIP(hop);
            if (!ranges.check(hop, hopFamily === 6 ? "ipv6" : "ipv4")) {
              resolved = hop;
              break;
            }
          }
        }
      }
    }

    const headers = new Headers(c.req.raw.headers);
    if (resolved) {
      headers.set(CLIENT_IP_HEADER, resolved);
    } else {
      headers.delete(CLIENT_IP_HEADER);
    }
    const nextRequest = new Request(c.req.raw, { headers });
    Object.defineProperty(c.req, "raw", { value: nextRequest, configurable: true });
    await next();
  };
}

