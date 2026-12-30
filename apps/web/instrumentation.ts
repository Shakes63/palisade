import type { IncomingMessage } from "node:http";

/** Next's rewrite proxy doesn't tell the API who the client is, so add the socket's address when no reverse proxy did. */
export async function register() {
  // Next also compiles this for edge and only drops the node: import when it sits inside this check.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { subscribe } = await import("node:diagnostics_channel");
    subscribe("http.server.request.start", (message) => {
      const { request } = message as { request: IncomingMessage };
      // A dual-stack socket reports IPv4 clients as ::ffff:a.b.c.d.
      request.headers["x-forwarded-for"] ??= request.socket.remoteAddress?.replace(/^::ffff:(?=\d+\.)/, "");
    });
  }
}
