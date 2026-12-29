import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { Schema, model, models, type Model } from "mongoose";
import { connectDB } from "../db/connect";
import { quotas, generation } from "./limits";
import { jokeSession } from "./jokeSession";

const schema = new Schema({
  _id: String, used: Number, expiresAt: { type: Date, expires: 0 },
});
const Budget: Model<{ _id: string; used: number; expiresAt: Date }> =
  models.RequestBudget ?? model("RequestBudget", schema);
const local = new Map<string, number>();
type Scope = keyof typeof quotas;
type Session = ReturnType<typeof jokeSession>;

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function reserve(key: string, limit: number, cost = 1, period = 60000) {
  const window = Math.floor(Date.now() / period);
  const id = [period, window, key].join(":");
  if (!process.env.MONGODB_URI?.trim()) {
    if (process.env.NODE_ENV === "production") throw new ApiError("Database configuration required.", 503);
    if (local.size > 1000) {
      for (const k of local.keys()) {
        const [ms, n] = k.split(":").map(Number);
        if ((n + 1) * ms < Date.now()) local.delete(k);
      }
    }
    if (!local.has(id) && local.size >= 10000) throw new ApiError("Request limit reached.", 429);
    const used = (local.get(id) ?? 0) + cost;
    local.set(id, used);
    if (used <= limit) return;
  } else {
    await connectDB();
    const doc = await Budget.findOneAndUpdate({ _id: id }, {
      $inc: { used: cost }, $setOnInsert: { expiresAt: new Date((window + 2) * period) },
    }, { upsert: true, returnDocument: "after", maxTimeMS: 3000 }).lean();
    if (doc.used <= limit) return;
  }
  throw new ApiError("Request limit reached. Please try again later.", 429);
}

export async function charge(scope: Scope, request: Request, id: string) {
  const [session, ip, global] = quotas[scope];
  const header = process.env.MAXAI_TRUSTED_IP_HEADER;
  const address = header && request.headers.get(header)?.trim();
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  // Only use a single address supplied by an explicitly configured trusted proxy.
  if (header && (!address || !isIP(address))) throw new ApiError("Trusted address unavailable.", 503);
  // Refused session requests must not exhaust shared budgets.
  await reserve(scope + ":session:" + hash(id), session);
  if (address) {
    const canonical = isIP(address) === 6 ? new URL("http://[" + address + "]").hostname : address;
    await reserve(scope + ":ip:" + hash(canonical), ip);
  }
  await reserve(scope + ":global", global);
}

export async function reserveGeneration() {
  // Reserve the maximum possible output before opening a stream, including aborted calls.
  await reserve("output", generation.hourlyTokens, generation.steps * generation.tokensPerStep, 3600000);
}

export async function readBody(request: Request, limit = 4096): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > limit) throw new ApiError("Request too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) return null;
  let bytes = 0;
  let body = "";
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      void reader.cancel().catch(() => {});
      throw new ApiError("Request too large.", 413);
    }
    body += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(body + decoder.decode()); } catch { return null; }
}

export async function guarded(request: Request, scope: Scope, handler: (session: Session) => Promise<Response>) {
  const fail = (error: string, status: number) => {
    const headers = { "Cache-Control": "private, no-store" };
    return scope === "chat" ? new Response(error, { status, headers }) : Response.json({ error }, { status, headers });
  };
  try {
    const origin = request.headers.get("origin");
    const url = new URL(request.url);
    const expected = url.protocol + "//" + (request.headers.get("host") || url.host);
    if ((origin && origin !== expected) || request.headers.get("sec-fetch-site") === "cross-site" ||
        (request.method !== "GET" && request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")) {
      return fail("Invalid request origin or content type.", 403);
    }
    const session = jokeSession(request);
    if (session.invalid) {
      const response = fail("Invalid session. Reload to start a new session.", 403);
      response.headers.set("Set-Cookie", "maxai_jokes=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0" +
        (process.env.NODE_ENV === "production" ? "; Secure" : ""));
      return response;
    }
    if (process.env.NODE_ENV === "production" && (process.env.MAXAI_SESSION_SECRET?.trim().length ?? 0) < 32) {
      return fail("Server session configuration is incomplete.", 503);
    }
    await charge(scope, request, session.id);
    const response = await handler(session);
    if (session.cookie) response.headers.set("Set-Cookie", session.cookie);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return error instanceof ApiError ? fail(error.message, error.status) : fail("Service temporarily unavailable.", 503);
  }
}

