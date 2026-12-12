// Server only. Fetches a pasted recipe link, refusing localhost and private networks
// (the server would otherwise fetch any address a user types in).
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36";

export class FetchError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

function isPrivate(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivate(v6.slice(7));
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

async function assertPublic(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new FetchError("only http(s) links", 400);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addrs: { address: string }[];
  try { addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }); }
  catch { throw new FetchError("couldn't find that site", 422); }
  if (addrs.some(a => isPrivate(a.address))) throw new FetchError("that address isn't allowed", 400);
}

export async function fetchPage(input: string): Promise<string> {
  let url: URL;
  try { url = new URL(input); } catch { throw new FetchError("that isn't a link", 400); }
  for (let hop = 0; hop < 5; hop++) { // follow redirects by hand so every hop gets checked
    await assertPublic(url);
    const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "manual", signal: AbortSignal.timeout(15000) });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) { url = new URL(loc, url); continue; }
    if (!res.ok) throw new FetchError(`fetch failed: ${res.status}`, 422);
    return await res.text();
  }
  throw new FetchError("too many redirects", 422);
}
