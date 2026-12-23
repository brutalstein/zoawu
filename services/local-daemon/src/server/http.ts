import type { IncomingMessage, ServerResponse } from "node:http";
import type { MindChoice } from "../runtime/minds.js";

/** What every route of the daemon reads and answers with. */
const MAX_BODY_BYTES = 1_048_576; // 1 MiB

export class BodyTooLarge extends Error {}

export function readBytes(req: IncomingMessage, most: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const tooLarge = () => {
      // The rest is read and dropped: closing on somebody who still sends would lose the answer.
      req.removeAllListeners("data").resume();
      reject(new BodyTooLarge(`The request body is larger than ${most} bytes.`));
    };
    if (Number(req.headers["content-length"]) > most) return tooLarge();
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > most) return tooLarge();
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = (await readBytes(req, MAX_BODY_BYTES)).toString("utf8").trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON request body.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Request body must be a JSON object.");
  return parsed as Record<string, unknown>;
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
