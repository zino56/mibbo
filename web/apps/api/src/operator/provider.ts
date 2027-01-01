import { isIPv4 } from "node:net";

// Operator environment only. Never pass tenant/RPC data to this function.
// Restrict the spelling too: URL normalization can hide controls, encoded
// traversal or userinfo that would be unsafe in a line-oriented .env file.
export function providerBaseUrl(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const invalid = new Error("Invalid operator model endpoint");
  if (raw.length > 2048 || !/^https?:\/\/[a-zA-Z0-9.-]+(?::[0-9]{1,5})?(?:\/[a-zA-Z0-9._~-]+)*\/?$/.test(raw)
      || /[\r\n]/.test(raw) || /\/\.{1,2}(?:\/|$)/.test(raw)) throw invalid;
  let url: URL;
  try { url = new URL(raw); } catch { throw invalid; }
  const host = url.hostname;
  const inputHost = raw.split("/")[2]!.split(":")[0]!.toLowerCase();
  if (host !== inputHost || url.port === "0" || host.length > 253 ||
      host.split(".").some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) throw invalid;
  // The acceptance provider lives on an isolated Docker bridge. Only
  // explicitly ported loopback/RFC1918 literals can use plaintext HTTP.
  if (url.protocol === "http:" && (!url.port || !isIPv4(host) ||
      !/^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host))) throw invalid;
  return url.href.replace(/\/$/, "");
}
