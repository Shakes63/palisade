import { isIP } from "node:net";
import { loadEnv } from "../config/env";

type IpRequest = { headers?: Record<string, string | string[] | undefined>; ips?: string[]; ip?: string };

function header(req: IpRequest, name: string): string | undefined {
  const value = req.headers?.[name];
  return (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
}

/**
 * The client's IP for the login throttle and the failed-login log line.
 *
 * CF-Connecting-IP is read only when TRUST_CF_CONNECTING_IP is on: Cloudflare
 * overwrites it, but without Cloudflare in front any client can send its own.
 * Otherwise the first X-Forwarded-For hop that is a real IP, then Express's own.
 * Anything that isn't an IP is skipped, so it never reaches a log a blocker parses.
 */
export function clientIp(req: IpRequest, trustCloudflare = loadEnv().TRUST_CF_CONNECTING_IP): string | undefined {
  if (trustCloudflare) {
    const cf = header(req, "cf-connecting-ip");
    if (cf && isIP(cf)) return cf;
  }
  const forwarded = header(req, "x-forwarded-for")
    ?.split(",")
    .map((hop) => hop.trim())
    .find((hop) => isIP(hop));
  if (forwarded) return forwarded;
  return [req.ips?.[0], req.ip].find((ip): ip is string => !!ip && isIP(ip) !== 0);
}

/** A user-supplied string made safe for one log line: no control characters, bounded length. */
export function logSafe(value: unknown, max = 64): string {
  const text = typeof value === "string" ? value : String(value ?? "");
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\u0000-\u001f\u007f"\\]/g, "?");
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}
