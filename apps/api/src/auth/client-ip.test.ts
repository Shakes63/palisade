import { describe, it, expect } from "vitest";
import { clientIp, logSafe } from "./client-ip";

describe("clientIp", () => {
  it("ignores CF-Connecting-IP unless TRUST_CF_CONNECTING_IP is on", () => {
    // A proxy that overwrites X-Forwarded-For gives the real address; a client-sent
    // CF-Connecting-IP must not override it (or rotate past the throttle).
    const req = { headers: { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.2" } };
    expect(clientIp(req, false)).toBe("198.51.100.2");
  });

  it("prefers CF-Connecting-IP over a spoofed X-Forwarded-For when trusted", () => {
    const req = { headers: { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.2.3.4, 203.0.113.7" } };
    expect(clientIp(req, true)).toBe("203.0.113.7");
  });

  it("ignores a trusted CF-Connecting-IP that is not an IP", () => {
    const req = { headers: { "cf-connecting-ip": "evil", "x-forwarded-for": "198.51.100.2" } };
    expect(clientIp(req, true)).toBe("198.51.100.2");
  });

  it("falls back to the first X-Forwarded-For hop, then req.ips / req.ip", () => {
    expect(clientIp({ headers: { "x-forwarded-for": " 198.51.100.2 , 10.0.0.1" } }, false)).toBe("198.51.100.2");
    expect(clientIp({ headers: {}, ips: ["192.0.2.9"], ip: "10.0.0.1" }, false)).toBe("192.0.2.9");
    expect(clientIp({ headers: {}, ip: "10.0.0.1" }, false)).toBe("10.0.0.1");
    expect(clientIp({}, false)).toBeUndefined();
  });

  it("skips X-Forwarded-For hops that are not IPs, so free text never reaches the log", () => {
    const fake = 'x" from 1.1.1.1 banned';
    expect(clientIp({ headers: { "x-forwarded-for": `${fake}, 198.51.100.2` } }, false)).toBe("198.51.100.2");
    expect(clientIp({ headers: { "x-forwarded-for": fake }, ip: "10.0.0.1" }, false)).toBe("10.0.0.1");
    expect(clientIp({ headers: { "x-forwarded-for": fake } }, false)).toBeUndefined();
  });
});

describe("logSafe", () => {
  it("strips control characters and quotes so one value stays one log line", () => {
    expect(logSafe('bob"\nFailed login for user "x" from 1.1.1.1')).toBe('bob??Failed login for user ?x? from 1.1.1.1');
  });

  it("bounds the length and handles non-strings", () => {
    expect(logSafe("a".repeat(100), 10)).toBe("aaaaaaaaaa…");
    expect(logSafe(undefined)).toBe("");
    expect(logSafe(42)).toBe("42");
  });
});
