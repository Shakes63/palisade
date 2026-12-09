"use client";
import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import type { RealtimeMessage } from "@ark/shared";
import { getToken } from "./api";

/**
 * Subscribe to realtime messages, optionally scoped to one server. Returns
 * nothing; pass an onMessage handler. The connection is torn down on unmount.
 */
export function useRealtime(
  onMessage: (msg: RealtimeMessage) => void,
  serverId?: string,
): void {
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => {
    const socket: Socket = io({
      path: "/socket.io",
      auth: { token: getToken() ?? "" },
      query: serverId ? { serverId } : undefined,
      // Open on HTTP long-polling, which always proxies through the Next.js
      // rewrite, then upgrade to WebSocket (the Next rewrite proxies the
      // upgrade too). Polling alone sent a request per realtime message, which
      // floods any reverse proxy that meters requests; if the upgrade fails,
      // socket.io stays on polling.
      transports: ["polling", "websocket"],
    });
    socket.on("message", (msg: RealtimeMessage) => handler.current(msg));
    return () => {
      socket.close();
    };
  }, [serverId]);
}
