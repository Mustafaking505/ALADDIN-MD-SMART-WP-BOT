import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { verifySessionToken } from "../security/auth.ts";

interface AliveWebSocket extends WebSocket {
  isAlive?: boolean;
  adminLabel?: string;
}

let wss: WebSocketServer | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

function extractToken(req: IncomingMessage): string {
  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  try {
    const url = new URL(req.url || "/", "http://localhost");
    return (url.searchParams.get("token") || "").trim();
  } catch {
    return "";
  }
}

export function attachRealtimeWebSocketServer(server: HttpServer): void {
  if (wss) return;

  wss = new WebSocketServer({ noServer: true });

  wss.on("connection", (ws: AliveWebSocket, label: string) => {
    ws.isAlive = true;
    ws.adminLabel = label;

    ws.on("pong", () => {
      ws.isAlive = true;
    });

    ws.on("error", () => {
      // Ignore client socket errors cleanly
    });

    try {
      ws.send(
        JSON.stringify({
          type: "ws:connected",
          data: { message: "Real-time notification stream active", label },
          timestamp: new Date().toISOString(),
        })
      );
    } catch {
      // Ignore send failure on immediate close
    }
  });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let pathname = "";
    try {
      pathname = new URL(req.url || "/", "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (pathname !== "/ws") {
      return;
    }

    const token = extractToken(req);
    void verifySessionToken(token)
      .then((session) => {
        if (!session || !wss) {
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss?.emit("connection", ws, session.label);
        });
      })
      .catch(() => {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
      });
  });

  heartbeatTimer = setInterval(() => {
    if (!wss) return;
    for (const client of wss.clients) {
      const ws = client as AliveWebSocket;
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }, 30_000);
}

export function broadcastRealtimeEvent(type: string, data: unknown): void {
  if (!wss || wss.clients.size === 0) return;
  const message = JSON.stringify({
    type,
    data,
    timestamp: new Date().toISOString(),
  });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(message);
      } catch {
        // Non-fatal send failure
      }
    }
  }
}

export function getRealtimeClientCount(): number {
  if (!wss) return 0;
  let count = 0;
  for (const c of wss.clients) {
    if (c.readyState === WebSocket.OPEN) count++;
  }
  return count;
}

export function closeRealtimeServer(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (wss) {
    for (const c of wss.clients) {
      try {
        c.close(1001, "Server shutting down");
      } catch {
        // Ignore
      }
    }
    wss.close();
    wss = null;
  }
}
