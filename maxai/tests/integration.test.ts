import { afterEach, beforeEach, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { GET, PATCH, DELETE } from "../app/api/history/route";
import { POST } from "../app/api/chat/route";
import { chatTitle } from "../lib/chatTitle";
import { readBody } from "../lib/services/apiGuard";
import { jokeSession } from "../lib/services/jokeSession";
import ToolLog from "../models/ToolLog";
import Conversation from "../models/Conversation";

const uri = process.env.MAXAI_TEST_MONGO_URI;
const base = "https://localhost/api/";
const request = (cookie: string, path: string, method = "GET", body?: unknown) =>
  new Request(base + path, { method, headers: {
    cookie, "content-type": "application/json", origin: "https://localhost",
  }, body: JSON.stringify(body) });
const cookieFor = () => jokeSession(request("", "history")).cookie!.split(";")[0];

beforeEach(() => {
  vi.stubEnv("MONGODB_URI", uri ?? "");
  vi.stubEnv("OPENROUTER_API_KEY", "fixture-only");
  vi.stubEnv("MAXAI_SESSION_SECRET", "a-test-secret-with-at-least-32-characters");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await mongoose.disconnect();
});

it("keeps titles within ten graphemes and rejects oversized bodies", async () => {
  expect(chatTitle("1234567890")).toBe("1234567890");
  expect(chatTitle("👨‍👧".repeat(11))).toBe("👨‍👧".repeat(7) + "...");
  await expect(readBody(request("", "history", "PATCH", "a".repeat(4096)))).rejects.toMatchObject({ status: 413 });
});

it("rejects tampering, forged session IDs and cross-site mutations", async () => {
  const cookie = cookieFor();
  expect((await GET(request(cookie + "x", "history"))).status).toBe(403);
  const forged = request(cookie, "history", "DELETE", { reset: true });
  forged.headers.set("origin", "https://other.example");
  expect((await DELETE(forged)).status).toBe(403);
  if (uri) {
    expect((await GET(request(cookie, "history?sessionId=spoof"))).status).toBe(400);
    expect((await PATCH(request(cookie, "history", "PATCH", { favoriteGenres: [{ $ne: "" }] }))).status).toBe(400);
  }
});

it.skipIf(!uri)("persists cards, deduplicates turns, logs executions and isolates reset and preferences", async () => {
  const first = await GET(request("", "history"));
  const a = first.headers.get("set-cookie")!.split(";")[0];
  const b = cookieFor();
  const genres = { favoriteGenres: ["Sci-Fi"] };
  expect((await PATCH(request(a, "history", "PATCH", genres))).status).toBe(200);
  expect(await (await GET(request(b, "history"))).json()).toMatchObject({ favoriteGenres: [], chats: [] });
  const modelCalls: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    modelCalls.push(String(init.body));
    const tool = modelCalls.length === 1;
    const delta = tool ? { tool_calls: [{ index: 0, id: "lookup", type: "function",
      function: { name: "database", arguments: JSON.stringify({ collection: "movies", pageSize: 2 }) } }] }
      : { content: "Two sample movies." };
    const chunk = { id: "reply", model: "test", created: 1, choices: [
      { index: 0, delta, finish_reason: tool ? "tool_calls" : "stop" },
    ] };
    return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n",
      { headers: { "Content-Type": "text/event-stream" } });
  });
  const send = async (id: string, text: string, messageId = "user-one") => {
    const body = { id, messages: [{ id: messageId, role: "user", parts: [{ type: "text", text }] }] };
    const response = await POST(request(a, "chat", "POST", body));
    await response.text();
    return response.status;
  };
  expect(await send("first", "Show sample movies")).toBe(200);
  expect(modelCalls[0]).not.toContain("Favorite genres for recommendations only:");
  expect(await send("first", "Show sample movies")).toBe(409);
  const listing = await (await GET(request(a, "history"))).json();
  expect(listing).toMatchObject({ ...genres, chats: [{ id: "first", title: "Show sa..." }] });
  const { messages } = await (await GET(request(a, "history?id=first"))).json();
  expect(messages).toHaveLength(2);
  expect(messages[1].parts).toContainEqual(expect.objectContaining({ type: "tool-database" }));
  expect((await GET(request(b, "history?id=first"))).status).toBe(404);
  expect((await DELETE(request(b, "history", "DELETE", { id: "first" }))).status).toBe(404);
  const id = jokeSession(request(a, "history")).id;
  const log = await ToolLog.findOne({ sessionId: id }).lean();
  expect(log).toMatchObject({ toolName: "database", status: "success", duration: expect.any(Number) });
  expect(await send("second", "Recommend a movie")).toBe(200);
  expect(modelCalls.at(-1)).toContain("Favorite genres for recommendations only: Sci-Fi");
  await DELETE(request(b, "history", "DELETE", { reset: true }));
  expect(await Conversation.countDocuments({ sessionId: id })).toBe(2);
  await DELETE(request(a, "history", "DELETE", { id: "first" }));
  expect(await Conversation.countDocuments({ sessionId: id })).toBe(1);
  await DELETE(request(a, "history", "DELETE", { reset: true }));
  expect(await Conversation.countDocuments({ sessionId: id })).toBe(0);
}, 20000);


