import type { IncomingMessage, ServerResponse } from "node:http";
import type { MindChoice } from "./minds.js";

/** What every route of the daemon reads and answers with. */
const MAX_BODY_BYTES = 1_048_576; // 1 MiB

export function readBytes(req: IncomingMessage, most: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > most) {
        reject(new Error(`The file is larger than ${most / 1_048_576} MB.`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body exceeds 1 MiB limit."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new Error("Request body must be a JSON object."));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error("Invalid JSON request body."));
      }
    });
    req.on("error", reject);
  });
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

export function sendFile(res: ServerResponse, { bytes, type }: { bytes: Buffer; type: string }): void {
  if (bytes.byteLength === 0) return void res.writeHead(204, { "cache-control": "no-store" }).end();
  res.writeHead(200, {
    "content-type": type,
    "content-length": bytes.byteLength,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(bytes);
}

export function briefOf(body: Record<string, unknown>): string {
  const brief = String(body.brief ?? "").trim();
  if (brief.length < 3 || brief.length > 4000) throw new Error("The brief must be 3 to 4000 characters.");
  return brief;
}
export const mindOf = (body: Record<string, unknown>): MindChoice => ({
  tool: String(body.tool ?? "ollama"),
  model: typeof body.model === "string" ? body.model : undefined,
});
