import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { movieSchema, safePoster } from "../lib/validation/movieSchema";
import { runMovieQuery } from "../lib/services/movieService";
import { POST } from "../app/api/chat/route";
import ChatMessage from "../components/chat/ChatMessage";
import MovieCache from "../models/MovieCache";

const film = { Title: "Inception", Year: "2010", imdbID: "tt1375666", Actors: "Leonardo DiCaprio",
  Director: "Christopher Nolan", Poster: "N/A", Runtime: "148 min", imdbRating: "N/A", Response: "True" };
const exact = { action: "exact", title: "Inception", year: 2010 };
const testUri = process.env.MAXAI_TEST_MONGO_URI;

beforeEach(() => {
  vi.stubEnv("MONGODB_URI", "");
  vi.stubEnv("OMDB_API_KEY", "test-only");
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await mongoose.disconnect();
});

it("validates actions, bounded years, IDs and poster origins", () => {
  for (const bad of [
    { ...exact, title: " " }, { ...exact, title: "a".repeat(121) }, { ...exact, year: 1800 },
    { action: "details", imdbId: "tt123&x=y" }, { ...exact, action: "search", page: 101 },
    { action: "recommend", genre: "Drama", year: 2018, afterYear: 2010 }, { ...exact, url: "x" },
  ]) expect(movieSchema.safeParse(bad).success).toBe(false);
  expect(safePoster("https://m.media-amazon.com/image.jpg")).toBeTruthy();
  expect(safePoster("https://m.media-amazon.com.evil.example/a")).toBeNull();
  expect(safePoster("javascript:alert(1)")).toBeNull();
});

it("encodes partial queries, paginates, then fetches details by ID on demand", async () => {
  const fetcher = vi.fn(async (url: string) => {
    const params = new URL(url).searchParams;
    return Response.json(params.has("s") ? { Search: [film], totalResults: "23" } : film);
  });
  vi.stubGlobal("fetch", fetcher);
  const result = await runMovieQuery({ action: "search", title: "A & B", year: 2010, page: 2 });
  expect(result).toMatchObject({ totalPages: 3, page: 2, movies: [{ summary: true }] });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const params = new URL(fetcher.mock.calls[0][0]).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({ s: "a & b", y: "2010", page: "2" });
  expect(await runMovieQuery({ action: "details", imdbId: film.imdbID })).toMatchObject({
    movies: [{ imdbRating: null, poster: null, runtime: "148 min" }],
  });
  expect(fetcher.mock.calls[1][0]).toContain("i=tt1375666");
});

it("bounds retries and handles empty and rejected responses safely", async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new Error("test-only"))
    .mockResolvedValueOnce(Response.json({ Response: "False", Error: "Movie not found!" }))
    .mockResolvedValueOnce(new Response("private", { status: 401 }));
  vi.stubGlobal("fetch", fetcher);
  expect(await runMovieQuery(exact)).toMatchObject({ movies: [] });
  expect(await runMovieQuery(exact)).toEqual({ error: "OMDb rejected the server API key." });
  vi.stubEnv("OMDB_API_KEY", "");
  expect(await runMovieQuery(exact)).toHaveProperty("error");
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it("streams the movie tool into a card and keeps database registered", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-only");
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (String(url).startsWith("https://www.omdbapi.com/")) return Response.json(film);
    requests.push(String(init.body));
    const first = requests.length === 1;
    const delta = first ? { tool_calls: [{ index: 0, id: "find", type: "function",
      function: { name: "movie", arguments: JSON.stringify(exact) } }] } : { content: "Done" };
    const chunk = { id: "reply", model: "test", created: 1, choices: [
      { index: 0, delta, finish_reason: first ? "tool_calls" : "stop" },
    ] };
    return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n",
      { headers: { "Content-Type": "text/event-stream" } });
  });
  const chat = new Chat<UIMessage>({
    transport: new DefaultChatTransport({
      fetch: async (_, init) => POST(new Request("http://localhost/api/chat", init)),
    }),
  });
  await chat.sendMessage({ text: "Tell me about Inception" });
  expect(chat.error).toBeUndefined();
  expect(JSON.parse(requests[0]).tools).toMatchObject([
    { function: { name: "database" } }, { function: { name: "movie", parameters: { type: "object" } } },
    { function: { name: "joke" } },
  ]);
  expect(requests[1]).toContain("Christopher Nolan");
  const html = renderToStaticMarkup(createElement(ChatMessage, { message: chat.messages.at(-1)! }));
  expect(html).toContain("Inception (2010)");
  expect(html).toContain("Poster unavailable");
  expect(html).not.toContain("test-only");
  await chat.sendMessage({ text: "Thanks" });
  expect(chat.error).toBeUndefined();
});

it.skipIf(!testUri)("reuses and refreshes MongoDB cache, finds cast and recommends seeded films", async () => {
  vi.stubEnv("MONGODB_URI", testUri);
  const fetcher = vi.fn(async () => Response.json(film));
  vi.stubGlobal("fetch", fetcher);
  await runMovieQuery(exact);
  await runMovieQuery({ ...exact, title: "  INCEPTION " });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const cached = await MovieCache.findOne({ "movieData.imdbID": film.imdbID }).orFail();
  await MovieCache.updateOne({ _id: cached._id }, { expiresAt: new Date(0) });
  await runMovieQuery(exact);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(await MovieCache.countDocuments({ query: cached.query })).toBe(1);
  expect(await runMovieQuery({ action: "actor", actor: "DiCaprio" })).toMatchObject({ totalResults: 1 });
  const local = await runMovieQuery({ action: "recommend", genre: "Sci-Fi", afterYear: 2015 });
  expect(local).toMatchObject({ movies: expect.arrayContaining([
    expect.objectContaining({ title: "Orbit Seven", source: "Local sample", imdbRating: null }),
  ]) });
}, 15000);

it("times out after one bounded retry without disclosing the URL", async () => {
  const timer = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  const fetcher = vi.fn().mockRejectedValue(new Error("private"));
  vi.stubGlobal("fetch", fetcher);
  try {
    expect(await runMovieQuery(exact)).toEqual({ error: "Movie lookup timed out." });
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    timer.mockRestore();
  }
});

it("serves OMDb results even when MongoDB cannot connect", async () => {
  vi.stubEnv("MONGODB_URI", "invalid-scheme://private");
  vi.stubGlobal("fetch", async () => Response.json(film));
  expect(await runMovieQuery(exact)).toMatchObject({ movies: [{ title: "Inception" }] });
});
it("honors rate limits without retries", async () => {
  const fetcher = vi.fn(async () => new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", fetcher);
  expect(await runMovieQuery(exact)).toHaveProperty("error");
  await runMovieQuery(exact);
  expect(fetcher).toHaveBeenCalledTimes(1);
});


