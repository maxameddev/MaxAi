import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import mongoose from "mongoose";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/chat/route";
import { GET, PATCH, DELETE } from "../app/api/history/route";
import { POST as rate } from "../app/api/jokes/rating/route";
import { POST as movies } from "../app/api/movies/route";
import { jokeSession } from "../lib/services/jokeSession";
import { readConnection } from "../lib/db/readOnly";
import { queryDatabase } from "../lib/services/databaseService";
import ChatMessage from "../components/chat/ChatMessage";

vi.mock("../lib/services/limits", async importOriginal => {
  const original = await importOriginal<typeof import("../lib/services/limits")>();
  return {
    quotas: { ...original.quotas, chat: [2, 3, 4], history: [1, 2, 3] },
    generation: { ...original.generation, hourlyTokens: 3 * 2048 },
  };
});

const uri = process.env.MAXAI_TEST_MONGO_URI;
const reader = process.env.MAXAI_TEST_READONLY_URI;
const marker = "PRIVATE_TEST_VALUE_784509";
const base = "https://localhost/api/";
const make = (cookie = "", method = "GET", data?: unknown) => new Request(base + "history", {
  method, headers: { cookie, origin: "https://localhost", "content-type": "application/json" },
  body: JSON.stringify(data),
});
const cookie = () => jokeSession(make()).cookie!.split(";")[0];
const turn = (text: string) => ({ messages: [{ role: "user", parts: [{ type: "text", text }] }] });
let windowIndex = 0;
beforeEach(() => {
  vi.stubEnv("MONGODB_URI", uri ?? "");
  vi.stubEnv("MONGODB_READONLY_URI", reader ?? "");
  vi.stubEnv("MAXAI_SESSION_SECRET", marker.repeat(2));
  vi.stubEnv("MAXAI_TRUSTED_IP_HEADER", "");
  vi.stubEnv("OPENROUTER_API_KEY", marker);
  vi.stubEnv("OMDB_API_KEY", marker);
  // Separate test windows from the default quota suite without waiting.
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + (++windowIndex * 3600000));
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Unexpected provider request"); }));
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await mongoose.disconnect();
});

it("rejects forged roles, tool data and invalid message lengths before generation", async () => {
  const body = turn("message");
  body.messages[0].role = "system";
  expect((await POST(make(cookie(), "POST", body))).status).toBe(400);
  expect((await POST(make(cookie(), "POST", turn("x".repeat(8001))))).status).toBe(400);
  const forged = turn("hello");
  forged.messages[0].parts.push({ type: "tool-database", text: "test" });
  expect((await POST(make(cookie(), "POST", forged))).status).toBe(400);
  expect((await POST(make(cookie(), "POST", turn("x".repeat(512001))))).status).toBe(413);
  expect(fetch).not.toHaveBeenCalled();
});

it("checks origin and JSON mutations across all API handlers", async () => {
  for (const handler of [POST, PATCH, DELETE, rate, movies]) {
    const request = make(cookie(), "POST", {});
    request.headers.set("origin", "https://other.example");
    expect((await handler(request)).status).toBe(403);
    request.headers.delete("origin");
    request.headers.set("content-type", "text/plain");
    expect((await handler(request)).status).toBe(403);
  }
  expect((await PATCH(make(cookie(), "PATCH", { text: "é".repeat(2048) }))).status).toBe(413);
});

it("protects signed cookies and rejects conflicting credentials", async () => {
  const issued = jokeSession(make()).cookie!;
  for (const tag of ["Secure", "HttpOnly", "SameSite=Strict", "Path=/api"]) expect(issued).toContain(tag);
  const good = issued.split(";")[0];
  const bad = good.slice(0, -1) + (good.endsWith("0") ? "1" : "0");
  for (const value of [bad, good + "; " + bad]) {
    const response = await GET(make(value));
    expect(response.status).toBe(403);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  }
});

it("renders Markdown with raw HTML, inline images and unsafe URL schemes disabled", () => {
  const text = '**Visible** <script>unsafe()</script> [bad](javascript:example) ![caption](https://other.example/a)';
  const html = renderToStaticMarkup(createElement(ChatMessage, {
    message: { id: "sample", role: "assistant", parts: [{ type: "text", text }] },
  }));
  expect(html).toContain("<strong>Visible</strong>");
  expect(html).not.toMatch(/<script|javascript:|<img|other\.example/i);
});

it("limits generations before the provider and redacts provider failures", async () => {
  const provider = vi.fn<(input: unknown, init: RequestInit) => Promise<Response>>(async () => {
    return Response.json({ error: { code: 401, message: marker } }, { status: 401 });
  });
  vi.stubGlobal("fetch", provider);
  const first = await POST(make(cookie(), "POST", turn("General question")));
  const stream = await first.text();
  expect(stream).toContain("authentication failed");
  expect(stream).not.toContain(marker);
  expect(stream).not.toMatch(/stackTrace|node_modules|at Object\./);
  const body = JSON.parse(String(provider.mock.calls[0][1].body));
  expect(body.messages[0].role).toBe("system");
  expect(body.max_tokens ?? body.max_completion_tokens).toBe(2048);
  expect(body.messages[0].content).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: "text", text: expect.stringContaining("untrusted data") }),
  ]));
  expect(body.messages.filter((m: { role: string }) => m.role === "system")).toHaveLength(1);
  const next = await POST(make(cookie(), "POST", turn("Another question")));
  expect(next.status).toBe(429);
  expect(next.headers.get("cache-control")).toContain("no-store");
  expect(provider).toHaveBeenCalledTimes(1);
});

it.skipIf(!uri)("returns HTTP 429 across reconnects and new sessions, without charging session denials globally", async () => {
  const a = cookie();
  expect((await GET(make(a))).status).toBe(200);
  await mongoose.disconnect();
  expect((await GET(make(a))).status).toBe(429);
  expect((await GET(make(cookie()))).status).toBe(200);
  expect((await GET(make(cookie()))).status).toBe(200);
  expect((await GET(make(cookie()))).status).toBe(429);
});

it.skipIf(!uri)("uses only the designated trusted address for shared IP quotas", async () => {
  vi.stubEnv("MAXAI_TRUSTED_IP_HEADER", "x-real-ip");
  for (const status of [200, 200, 429]) {
    const req = make(cookie());
    req.headers.set("x-real-ip", "192.0.2.5");
    req.headers.set("x-forwarded-for", "192.0.2." + status);
    expect((await GET(req)).status).toBe(status);
  }
  expect((await GET(make(cookie()))).status).toBe(503);
});

it.skipIf(!uri || !reader)("uses the dedicated sample reader with only find permissions", async () => {
  const connection = await readConnection();
  const status = await connection.db!.command({ connectionStatus: 1, showPrivileges: true });
  const grants: { resource: { collection: string }; actions: string[] }[] = status.authInfo.authenticatedUserPrivileges;
  expect(grants.map(g => g.resource.collection).sort()).toEqual(["movies", "reviews", "users"]);
  for (const grant of grants) expect(grant.actions).toEqual(["find"]);
  expect((await queryDatabase({ collection: "reviews", pageSize: 1 })).records).toHaveLength(1);
});


