import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";

interface Message {
  type?: string;
  playerId?: string | number;
  [more: string]: unknown;
}

const EDITOR = "/v1/live/editor/";
const WATCH = "/v1/live/watch/";
/** What a watcher may say to the editor. */
const PASSED = new Set(["offer", "answer", "iceCandidate", "layerPreference"]);

const send = (to: WebSocket | undefined, message: Message) => to?.readyState === 1 && to.send(JSON.stringify(message));

/**
 * Brings the editor's picture and the browser together (the signalling of Unreal's Pixel Streaming). The picture
 * itself, the mouse and the keys then go straight from one to the other, on this computer.
 */
export class Live {
  private readonly tickets = { editor: randomBytes(24).toString("hex"), watch: randomBytes(24).toString("hex") };
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: 1_048_576 });
  private readonly watchers = new Map<string, WebSocket>();
  private editor: WebSocket | undefined;
  private name = "";
  private count = 0;
  /** Hears when the first page begins to watch, and when the last one leaves. */
  onWatched: (watched: boolean) => void = () => undefined;

  private readonly onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Nobody else listens here: an error of a caller that hangs up would end the daemon.
    socket.on("error", () => socket.destroy());
    const part = this.admit(request);
    if (!part) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    this.sockets.handleUpgrade(request, socket, head, (ws) => (part === "editor" ? this.stream(ws) : this.watch(ws)));
  };

  constructor(private readonly server: Server) {
    server.on("upgrade", this.onUpgrade);
  }

  /** Where the editor sends its picture, and where a page of the Studio finds it. */
  address(part: "editor" | "watch"): string {
    const { port } = this.server.address() as AddressInfo;
    return `ws://127.0.0.1:${port}${part === "editor" ? EDITOR : WATCH}${this.tickets[part]}`;
  }

  get watched(): boolean {
    return this.watchers.size > 0;
  }

  get on(): boolean {
    return Boolean(this.editor);
  }

  close(): void {
    this.server.off("upgrade", this.onUpgrade);
    for (const ws of this.sockets.clients) ws.terminate();
    this.sockets.close();
  }

  /** Only somebody with the ticket, and no page of another site: a browser says where a page is from. */
  private admit(request: IncomingMessage): "editor" | "watch" | undefined {
    const addr = this.server.address();
    if (!addr || typeof addr === "string") return undefined;
    const { port } = addr;
    const homes = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (!homes.includes(request.headers.host ?? "")) return undefined;
    const from = request.headers.origin;
    const pathname = (request.url ?? "").split("?")[0]!; // `new URL` throws at an address like "//"
    const holds = (start: string, ticket: string) => {
      const given = Buffer.from(pathname.startsWith(start) ? pathname.slice(start.length) : "");
      return given.length === ticket.length && timingSafeEqual(given, Buffer.from(ticket));
    };
    if (holds(EDITOR, this.tickets.editor)) return "editor";
    return holds(WATCH, this.tickets.watch) && homes.some((home) => from === `http://${home}`) ? "watch" : undefined;
  }

  private stream(ws: WebSocket): void {
    this.editor?.close();
    this.editor = ws;
    send(ws, { type: "config", peerConnectionOptions: { iceServers: [] } });
    send(ws, { type: "identify" });
    ws.on("message", (data) => {
      const message = read(data);
      if (message.type === "endpointId") {
        this.name = String(message.id);
        send(ws, { type: "endpointIdConfirm", committedId: this.name });
      } else if (message.type === "ping") send(ws, { type: "pong", time: message.time });
      else if (message.playerId !== undefined) send(this.watchers.get(String(message.playerId)), message);
    });
    ws.on("close", () => {
      if (this.editor !== ws) return;
      this.editor = undefined;
      for (const watcher of this.watchers.values()) watcher.close();
    });
    ws.on("error", () => ws.terminate());
  }

  private watch(ws: WebSocket): void {
    const playerId = String(++this.count);
    this.watchers.set(playerId, ws);
    if (this.watchers.size === 1) this.onWatched(true);
    send(ws, { type: "config", peerConnectionOptions: { iceServers: [] } });
    ws.on("message", (data) => {
      const message = read(data);
      if (message.type === "listStreamers") send(ws, { type: "streamerList", ids: this.editor && this.name ? [this.name] : [] });
      else if (message.type === "subscribe") send(this.editor, { type: "playerConnected", playerId, dataChannel: true, sfu: false, sendOffer: true });
      else if (message.type === "ping") send(ws, { type: "pong", time: message.time });
      else if (PASSED.has(message.type ?? "")) send(this.editor, { ...message, playerId });
    });
    ws.on("close", () => {
      this.watchers.delete(playerId);
      if (this.watchers.size === 0) this.onWatched(false);
      send(this.editor, { type: "playerDisconnected", playerId });
    });
    ws.on("error", () => ws.terminate());
  }
}

function read(data: unknown): Message {
  try {
    const message = JSON.parse(String(data)) as unknown;
    return message && typeof message === "object" ? (message as Message) : {};
  } catch {
    return {};
  }
}
