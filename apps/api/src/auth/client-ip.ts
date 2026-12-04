import { isIP } from "node:net";

type IpRequest = { headers?: Record<string, string | string[] | undefined>; ips?: string[]; ip?: string };

function header(req: IpRequest, name: string): string | undefined {
  const value = req.headers?.[name];
  return (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
}

// Cloudflare overwrites CF-Connecting-IP, but only appends to a client-supplied X-Forwarded-For.
export function clientIp(req: IpRequest): string | undefined {
  const cf = header(req, "cf-connecting-ip");
  if (cf && isIP(cf)) return cf;
  const first = header(req, "x-forwarded-for")?.split(",")[0]?.trim();
  return first || req.ips?.[0] || req.ip;
}

/** A user-supplied string made safe for one log line: no control characters, bounded length. */
export function logSafe(value: unknown, max = 64): string {
  const text = typeof value === "string" ? value : String(value ?? "");
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\u0000-\u001f\u007f"\\]/g, "?");
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}
