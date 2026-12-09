import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { bedrockJoinStatus } from "./query-protocols";

// Verbatim reply from a live Bedrock 1.26.70 dedicated server (NetherNet).
const LIVE_REPLY =
  '{"name":"Vieira","protocol":2259,"version":"1.26.70","level":"world","players":0,"maxPlayers":10,"gameType":0}';

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

/** A local HTTP server standing in for Bedrock's game port. */
async function serve(handler: (path: string) => { status: number; body: string }): Promise<number> {
  server = createServer((req, res) => {
    const { status, body } = handler(req.url ?? "");
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body);
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return (server.address() as AddressInfo).port;
}

describe("bedrockJoinStatus", () => {
  it("reads players and maxPlayers from GET /v1/join on the game port", async () => {
    const port = await serve((path) =>
      path === "/v1/join"
        ? { status: 200, body: LIVE_REPLY.replace('"players":0', '"players":3') }
        : { status: 404, body: "Not Found" },
    );
    expect(await bedrockJoinStatus("127.0.0.1", port)).toEqual({ online: 3, max: 10 });
  });

  it("parses the live 1.26.70 reply", async () => {
    const port = await serve(() => ({ status: 200, body: LIVE_REPLY }));
    expect(await bedrockJoinStatus("127.0.0.1", port)).toEqual({ online: 0, max: 10 });
  });

  it("leaves max empty when the server omits it", async () => {
    const port = await serve(() => ({ status: 200, body: '{"players":2}' }));
    expect(await bedrockJoinStatus("127.0.0.1", port)).toEqual({ online: 2, max: null });
  });

  it("throws (so the caller falls back to RakNet) on a non-200 or a reply with no count", async () => {
    let port = await serve(() => ({ status: 404, body: "Not Found" }));
    await expect(bedrockJoinStatus("127.0.0.1", port)).rejects.toThrow(/404/);
    server?.close();
    port = await serve(() => ({ status: 200, body: '{"name":"x"}' }));
    await expect(bedrockJoinStatus("127.0.0.1", port)).rejects.toThrow(/no player count/);
  });

  it("throws when nothing answers on TCP (an older RakNet-only server)", async () => {
    const port = await serve(() => ({ status: 200, body: LIVE_REPLY }));
    server?.close();
    await new Promise((r) => setTimeout(r, 20));
    await expect(bedrockJoinStatus("127.0.0.1", port, 1000)).rejects.toThrow();
  });
});
