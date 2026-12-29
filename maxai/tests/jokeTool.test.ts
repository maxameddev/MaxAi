import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import mongoose from "mongoose";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as chatRoute } from "../app/api/chat/route";
import { POST as rate } from "../app/api/jokes/rating/route";
import ChatMessage from "../components/chat/ChatMessage";
import { allowRequest, jokeSession } from "../lib/services/jokeSession";
import { runJokeQuery } from "../lib/services/jokeService";
import { jokeSchema, ratingSchema } from "../lib/validation/jokeSchema";
import Joke from "../models/Joke";

const uri = process.env.MAXAI_TEST_MONGO_URI;
const item = { id: "programmer01", joke: "A programmer walks into a bar." };
const other = { id: "dad01", joke: "Dad walked into a bar." };
const results = () => Response.json({ results: [item, other, item], total_pages: 3, current_page: 2 });
const base = "https://localhost/api/jokes/rating";
const session = () => jokeSession(new Request(base)).cookie!.split(";")[0];
function submit(cookie: string, rating: unknown, jokeId = item.id) {
  return rate(new Request(base, {
    method: "POST", headers: { cookie, origin: "https://localhost", "Content-Type": "application/json" },
    body: JSON.stringify({ jokeId, rating }),
  }));
}

beforeEach(() => vi.stubEnv("MONGODB_URI", ""));
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await mongoose.disconnect();
});

it("validates bounded searches and rejects injected vote fields", async () => {
  for (const invalid of [
    { limit: 6 }, { page: 0 }, { keyword: "a".repeat(61) }, { category: "other" },
    { keyword: { $ne: "" } }, { action: "id", jokeId: "../invalid" },
  ]) expect(jokeSchema.safeParse({ action: "search", ...invalid }).success).toBe(false);
  expect(ratingSchema.safeParse({ jokeId: item.id, rating: "like", session: "spoof" }).success).toBe(false);
  expect((await submit(session(), "up")).status).toBe(400);
  expect((await submit(session() + "bad", "like")).status).toBe(403);
  expect((await submit(session(), "like", "$bad")).status).toBe(400);
  expect((await submit(session(), "like")).status).toBe(503);
});

it("limits searches and rating attempts independently", () => {
  for (let i = 0; i < 12; i++) expect(allowRequest("jokes", "limited")).toBe(true);
  expect(allowRequest("jokes", "limited")).toBe(false);
  for (let i = 0; i < 30; i++) expect(allowRequest("ratings", "limited")).toBe(true);
  expect(allowRequest("ratings", "limited")).toBe(false);
});

it("requests paginated JSON and filters unrelated and duplicate results", async () => {
  const fetcher = vi.fn<(url: URL, options: RequestInit) => Promise<Response>>(async () => results());
  vi.stubGlobal("fetch", fetcher);
  const response = await runJokeQuery({ action: "search", keyword: "bar", category: "programming", page: 2 }, "query");
  expect(response).toMatchObject({ page: 2, hasNext: true, jokes: [{ jokeId: item.id, counts: null }] });
  const [url, init] = fetcher.mock.calls[0];
  expect(url.searchParams.get("term")).toBe("bar");
  expect(url.searchParams.get("page")).toBe("2");
  expect(init.headers).toMatchObject({ Accept: "application/json", "User-Agent": expect.stringContaining("MaxAI") });
  expect(await runJokeQuery({ action: "search", keyword: "a&b" }, "query")).toMatchObject({ jokes: [] });
  expect(fetcher.mock.calls[1][0].searchParams.get("term")).toBe("a&b");
});

it("uses ID lookup and retries a transient failure only once", async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new Error("private"))
    .mockResolvedValueOnce(Response.json(item));
  vi.stubGlobal("fetch", fetcher);
  expect(await runJokeQuery({ action: "id", jokeId: item.id }, "lookup")).toMatchObject({
    jokes: [{ text: item.joke }],
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0][0].pathname).toBe("/j/" + item.id);
});

it("streams a tool result to a joke card without disclosing the session", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-only");
  const calls: string[] = [];
  let cookie = "";
  vi.stubGlobal("fetch", async (input: URL | string, init: RequestInit) => {
    if (String(input).startsWith("https://icanhazdadjoke.com/")) return Response.json(item);
    calls.push(String(init.body));
    const first = calls.length === 1;
    const delta = first ? { tool_calls: [{ index: 0, id: "one", type: "function",
      function: { name: "joke", arguments: JSON.stringify({ action: "random" }) } }] } : { content: "Done" };
    const chunk = { id: "reply", model: "test", created: 1, choices: [
      { index: 0, delta, finish_reason: first ? "tool_calls" : "stop" },
    ] };
    return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n",
      { headers: { "Content-Type": "text/event-stream" } });
  });
  const chat = new Chat<UIMessage>({
    transport: new DefaultChatTransport({
      fetch: async (_, init) => {
        const request = new Request("https://localhost/api/chat", init);
        if (cookie) request.headers.set("cookie", cookie);
        const response = await chatRoute(request);
        if (!cookie) {
          const header = response.headers.get("Set-Cookie")!;
          expect(header).toContain("HttpOnly");
          cookie = header.split(";")[0];
        }
        return response;
      },
    }),
  });
  await chat.sendMessage({ text: "Tell me a joke" });
  expect(chat.error).toBeUndefined();
  expect(calls[1]).toContain(item.joke);
  const html = renderToStaticMarkup(createElement(ChatMessage, { message: chat.messages.at(-1)! }));
  expect(html).toContain(item.joke);
  expect(html).not.toContain(cookie.split("=")[1].split(".")[0]);
  await chat.sendMessage({ text: "Thanks" });
  expect(chat.error).toBeUndefined();
});

it.skipIf(!uri)("persists unique jokes, atomic votes, switched votes and strict cached fallback", async () => {
  vi.stubEnv("MONGODB_URI", uri);
  const fetcher = vi.fn(async () => results());
  vi.stubGlobal("fetch", fetcher);
  const a = session();
  const b = session();
  const sid = jokeSession(new Request(base, { headers: { cookie: a } })).id;
  const query = { action: "search", keyword: "bar", category: "programming" };
  await runJokeQuery(query, sid);
  await runJokeQuery(query, sid);
  expect(await Joke.countDocuments({ jokeId: item.id })).toBe(1);
  const doc = await Joke.findOne({ jokeId: item.id }).orFail();
  expect(doc.createdAt).toBeInstanceOf(Date);
  const votes = await Promise.all(Array.from({ length: 8 }, () => submit(a, "like")));
  for (const response of votes) expect(await response.json()).toEqual({ likes: 1, dislikes: 0, rating: "like" });
  expect(await (await submit(b, "dislike")).json()).toMatchObject({ likes: 1, dislikes: 1 });
  expect(await (await submit(a, "dislike")).json()).toMatchObject({ likes: 0, dislikes: 2 });
  expect(await (await submit(b, null)).json()).toMatchObject({ likes: 0, dislikes: 1 });
  expect((await submit(b, "like", "unknown")).status).toBe(404);
  fetcher.mockImplementation(async () => new Response(null, { status: 403 }));
  expect(await runJokeQuery(query, sid)).toMatchObject({ cached: true, jokes: [
    { jokeId: item.id, counts: { likes: 0, dislikes: 1, rating: "dislike" } },
  ] });
  expect(await runJokeQuery({ ...query, keyword: "dad" }, sid)).toHaveProperty("error");
  expect(await runJokeQuery({ ...query, keyword: ".*" }, sid)).toHaveProperty("error");
  const before = fetcher.mock.calls.length;
  await runJokeQuery({ action: "id", jokeId: item.id }, sid);
  expect(fetcher).toHaveBeenCalledTimes(before);
}, 20000);

it("returns a controlled timeout after bounded retries", async () => {
  const timer = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  const fetcher = vi.fn().mockRejectedValue(new Error("private"));
  vi.stubGlobal("fetch", fetcher);
  try {
    expect(await runJokeQuery({ action: "random" }, "timeout")).toEqual({ error: "The joke request timed out." });
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    timer.mockRestore();
  }
});

it("honors upstream rate limits without additional requests", async () => {
  const fetcher = vi.fn(async () => new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
  vi.stubGlobal("fetch", fetcher);
  expect(await runJokeQuery({ action: "random" }, "busy")).toHaveProperty("error");
  expect(await runJokeQuery({ action: "random" }, "busy")).toHaveProperty("error");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
