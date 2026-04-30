/**
 * @module websocket
 *
 * Headless WebSocket client for Embeddr backends.
 * Framework-agnostic — works in Node.js (with a WS polyfill), browsers,
 * and can be wrapped by React providers in zen-shell.
 *
 * Usage:
 *   const ws = createEmbeddrWebSocket({
 *     backendUrl: "http://localhost:8003",
 *     apiKey: "my-key",
 *   });
 *   ws.on("message", (msg) => console.log(msg));
 *   ws.connect();
 *   // later…
 *   ws.disconnect();
 */

import { normalizeBackendUrl } from "./url";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type EmbeddrWSMessage = {
  type: string;
  source?: string;
  data?: any;
};

export type EmbeddrWSEventMap = {
  connected: void;
  disconnected: void;
  message: EmbeddrWSMessage;
  error: Event;
  client_hello: {
    client_id: string;
    user_id?: string | null;
    username?: string | null;
  };
};

export type EmbeddrWSConfig = {
  /** Backend URL (e.g. "http://localhost:8003" or "http://localhost:8003/api") */
  backendUrl: string;
  /** Optional API key — sent as `?api_key=` query param */
  apiKey?: string;
  /** Reconnect delay in ms (default 5000) */
  reconnectDelay?: number;
  /** Auto-connect on creation (default false — call .connect() explicitly) */
  autoConnect?: boolean;
  /** Ping interval in ms (default 25000). Set to 0 to disable. */
  pingInterval?: number;
  /** Pong timeout in ms — force-reconnect if no reply (default 10000) */
  pongTimeout?: number;
};

export type ClientSessionInfo = {
  client_id: string;
  user_id?: string | null;
  username?: string | null;
  api_key_id?: string | null;
  address?: string | null;
  user_agent?: string | null;
  origin?: string | null;
  forwarded_for?: string | null;
  path?: string | null;
};

// ---------------------------------------------------------------------------
// Tiny event emitter (no external deps)
// ---------------------------------------------------------------------------

type Listener<T> = (payload: T) => void;

class MiniEmitter<TMap extends Record<string, any>> {
  private subs = new Map<keyof TMap, Set<Listener<any>>>();

  on<TKey extends keyof TMap>(event: TKey, listener: Listener<TMap[TKey]>): () => void {
    if (!this.subs.has(event)) this.subs.set(event, new Set());
    this.subs.get(event)!.add(listener);
    return () => this.off(event, listener);
  }

  off<TKey extends keyof TMap>(event: TKey, listener: Listener<TMap[TKey]>): void {
    this.subs.get(event)?.delete(listener);
  }

  emit<TKey extends keyof TMap>(event: TKey, payload?: TMap[TKey]): void {
    for (const fn of this.subs.get(event) ?? []) fn(payload);
  }

  removeAll(): void {
    this.subs.clear();
  }
}

// ---------------------------------------------------------------------------
// Resolve WebSocket URL from backend URL
// ---------------------------------------------------------------------------

function resolveWsUrl(backendUrl: string, apiKey?: string): string {
  let base = normalizeBackendUrl(backendUrl);
  // Strip /api/v1, /api/v2, /api suffix to get server root
  base = base.replace(/\/api\/v\d+$/, "").replace(/\/api$/, "");
  // http → ws, https → wss
  const wsBase = base.replace(/^http/, "ws");
  let url = `${wsBase}/ws`;
  if (apiKey) {
    url += `?api_key=${encodeURIComponent(apiKey)}`;
  }
  return url;
}

// ---------------------------------------------------------------------------
// EmbeddrWebSocket — the headless client
// ---------------------------------------------------------------------------

export interface EmbeddrWebSocket {
  /** Current connection state */
  readonly isConnected: boolean;
  /** Client ID assigned by the server (null until client_hello) */
  readonly clientId: string | null;

  /** Open the WebSocket connection */
  connect: () => void;
  /** Close the WebSocket connection (stops reconnection) */
  disconnect: () => void;
  /** Send a JSON message to the server */
  send: (payload: Record<string, any>) => void;

  /** Subscribe to events */
  on: <TKey extends keyof EmbeddrWSEventMap>(
    event: TKey,
    listener: (payload: EmbeddrWSEventMap[TKey]) => void,
  ) => () => void;
  /** Unsubscribe from events */
  off: <TKey extends keyof EmbeddrWSEventMap>(
    event: TKey,
    listener: (payload: EmbeddrWSEventMap[TKey]) => void,
  ) => void;

  /** Fetch debug client sessions from REST endpoint */
  refreshClients: () => Promise<{
    clients: Array<string>;
    sessions: Array<ClientSessionInfo>;
  }>;

  /** Destroy the client (disconnect + remove all listeners) */
  destroy: () => void;
}

export function createEmbeddrWebSocket(config: EmbeddrWSConfig): EmbeddrWebSocket {
  const {
    backendUrl,
    apiKey,
    reconnectDelay = 5000,
    autoConnect = false,
    pingInterval = 25_000,
    pongTimeout = 10_000,
  } = config;

  const emitter = new MiniEmitter<EmbeddrWSEventMap>();
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;
  let shouldReconnect = true;
  let connected = false;
  let clientId: string | null = null;
  let lastAlive = 0;

  const clearHeartbeat = () => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (pongTimer) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
  };

  const markAlive = () => {
    lastAlive = Date.now();
  };

  const startHeartbeat = () => {
    clearHeartbeat();
    if (!pingInterval || pingInterval <= 0) return;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    pingTimer = setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        clearHeartbeat();
        return;
      }
      try {
        ws.send("ping");
      } catch {
        // send failed — will be caught by onerror/onclose
        return;
      }
      if (pongTimer) clearTimeout(pongTimer);
      pongTimer = setTimeout(() => {
        const elapsed = Date.now() - lastAlive;
        if (elapsed >= pongTimeout) {
          // Connection is dead — force reconnect
          clearHeartbeat();
          if (ws) {
            ws.onopen = null;
            ws.onclose = null;
            ws.onerror = null;
            ws.onmessage = null;
            ws.close();
            ws = null;
          }
          connected = false;
          emitter.emit("disconnected");
          if (shouldReconnect) {
            if (reconnectTimer) clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(doConnect, reconnectDelay);
          }
        }
      }, pongTimeout);
    }, pingInterval);
  };

  const doConnect = () => {
    if (!backendUrl) return;
    if (ws?.readyState === WebSocket.OPEN || ws?.readyState === WebSocket.CONNECTING) {
      return;
    }

    const url = resolveWsUrl(backendUrl, apiKey);

    ws = new WebSocket(url);

    ws.onopen = () => {
      connected = true;
      markAlive();
      emitter.emit("connected");
      ws?.send(JSON.stringify({ type: "request_status" }));
      startHeartbeat();
    };

    ws.onclose = () => {
      connected = false;
      ws = null;
      clearHeartbeat();
      emitter.emit("disconnected");

      if (shouldReconnect) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(doConnect, reconnectDelay);
      }
    };

    ws.onerror = (err) => {
      emitter.emit("error", err);
    };

    ws.onmessage = (event) => {
      // Handle text pong from heartbeat
      if (event.data === "pong") {
        markAlive();
        return;
      }

      try {
        const msg = JSON.parse(event.data) as EmbeddrWSMessage;
        markAlive();
        emitter.emit("message", msg);

        // Extract client_hello for convenience
        if (msg.type === "client_hello" && msg.data?.client_id) {
          clientId = msg.data.client_id;
          emitter.emit("client_hello", msg.data);
        }
      } catch {
        // Non-JSON message — ignore
      }
    };
  };

  const doDisconnect = () => {
    shouldReconnect = false;
    clearHeartbeat();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws) {
      ws.onopen = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      ws.close();
      ws = null;
    }
    connected = false;
  };

  const refreshClients = async (): Promise<{
    clients: Array<string>;
    sessions: Array<ClientSessionInfo>;
  }> => {
    if (!backendUrl) return { clients: [], sessions: [] };
    let base = normalizeBackendUrl(backendUrl);
    base = base.replace(/\/api\/v\d+$/, "").replace(/\/api$/, "");
    const url = `${base}/system/debug/clients`;
    const headers: HeadersInit = {};
    if (apiKey) headers["X-API-Key"] = apiKey;
    try {
      const res = await fetch(url, { headers, credentials: "include" });
      if (!res.ok) return { clients: [], sessions: [] };
      const data = await res.json();
      return {
        clients: Array.isArray(data.clients) ? data.clients : [],
        sessions: Array.isArray(data.sessions) ? data.sessions : [],
      };
    } catch {
      return { clients: [], sessions: [] };
    }
  };

  const client: EmbeddrWebSocket = {
    get isConnected() {
      return connected;
    },
    get clientId() {
      return clientId;
    },
    connect() {
      shouldReconnect = true;
      doConnect();
    },
    disconnect: doDisconnect,
    send(payload) {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    },
    on: (event, listener) => emitter.on(event, listener),
    off: (event, listener) => emitter.off(event, listener),
    refreshClients,
    destroy() {
      doDisconnect();
      emitter.removeAll();
    },
  };

  if (autoConnect) {
    doConnect();
  }

  return client;
}

export { resolveWsUrl };
