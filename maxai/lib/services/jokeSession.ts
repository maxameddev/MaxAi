import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const shared = globalThis as typeof globalThis & {
  jokeSecret?: Buffer;
  jokeLimits?: Map<string, { until: number; count: number }>;
};
const fallback = shared.jokeSecret ??= randomBytes(32);
const limits = shared.jokeLimits ??= new Map();
const sign = (input: string) => createHmac("sha256", process.env.MAXAI_SESSION_SECRET?.trim() || fallback).update(input).digest("hex");

export function jokeSession(request: Request) {
  const cookies = request.headers.get("cookie") ?? "";
  const unique = cookies.split(";").filter(pair => pair.trim().startsWith("maxai_jokes=")).length === 1;
  const token = cookies.match(/(?:^|;\s*)maxai_jokes=([a-f0-9]{64})\.([a-f0-9]{64})(?:;|$)/);
  if (unique && token && timingSafeEqual(Buffer.from(token[2]), Buffer.from(sign(token[1])))) {
    return { id: token[1], cookie: null, invalid: false };
  }
  const id = randomBytes(32).toString("hex");
  const invalid = /(?:^|;\s*)maxai_jokes=/.test(request.headers.get("cookie") ?? "");
  const secure = process.env.NODE_ENV === "production" || new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return { id, invalid, cookie: "maxai_jokes=" + id + "." + sign(id) + "; HttpOnly; SameSite=Strict; Path=/api" + secure };
}

export function voteKey(session: string, jokeId: string) {
  return sign("vote:" + session + ":" + jokeId);
}

// Bound per-process memory and traffic, including clients that discard cookies.
export function allowRequest(kind: "jokes" | "ratings", session: string) {
  const now = Date.now();
  if (limits.size > 500) {
    for (const [key, value] of limits) if (value.until <= now) limits.delete(key);
  }
  function consume(key: string, max: number) {
    const previous = limits.get(key);
    if (!previous || previous.until <= now) {
      limits.set(key, { count: 1, until: now + 60000 });
      return true;
    }
    return ++previous.count <= max;
  }
  return consume(kind, kind === "jokes" ? 120 : 600) &&
    consume(kind + ":" + session, kind === "jokes" ? 12 : 30);
}



