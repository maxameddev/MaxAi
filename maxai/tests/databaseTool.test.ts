

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import mongoose from "mongoose";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/chat/route";
import ChatMessage from "../components/chat/ChatMessage";
import DatabaseResults from "../components/database/DatabaseResults";
import { databaseSchema } from "../lib/validation/databaseSchema";
import { buildPipeline, queryDatabase } from "../lib/services/databaseService";
import { runDatabaseTool } from "../lib/tools/databaseTool";

const testUri = process.env.MAXAI_TEST_MONGO_URI;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const movies = { collection: "movies" };
const filter = (field: string, value: unknown, operator = "eq") => ({ field, value, operator });

it("rejects writes, injection, invalid fields and excessive pages", async () => {
  for (const input of [
    ...["insert", "update", "drop", "delete", "$out"].map(operation => ({ operation })),
    { collection: "preferences" }, { pageSize: 21 }, { page: -1 }, { sortBy: "$where" },
    { pipeline: [{ $merge: "users" }] }, { filters: [filter("title", { $ne: "" })] },
    { filters: [filter("title", "x", "$regex")] }, { filters: [filter("rating", "8")] },
    { filters: [filter("age", 22)] }, { collection: "users", sortBy: "email" },
    { operation: "average", metric: "title" }, { operation: "count", groupBy: "__proto__" },
  ]) {
    expect(databaseSchema.safeParse({ ...movies, ...input }).success).toBe(false);
  }
  expect(await runDatabaseTool({ ...movies, operation: "drop" })).toHaveProperty("error");
});

it("escapes regex metacharacters and constructs bounded, projected queries", () => {
  const { stages, columns } = buildPipeline({
    collection: "users", filters: [filter("name", "a.*($)", "contains"), filter("age", 25, "gt")],
    page: 2, direction: "desc", sortBy: "age",
  });
  expect(stages[0]).toEqual({ $match: { $and: [
    { name: { $regex: "a\\.\\*\\(\\$\\)", $options: "i" } }, { age: { $gt: 25 } },
  ] } });
  expect(stages[1]).toEqual({ $sort: { age: -1, _id: 1 } });
  expect(stages[2]).toMatchObject({ $facet: { records: [
    { $skip: 20 }, { $limit: 20 }, { $project: { _id: 0, name: 1, age: 1, favoriteGenre: 1 } },
  ] } });
  expect(columns).not.toContain("email");
});

it("renders accessible tables, loading, empty and failure states", () => {
  const render = (props: Parameters<typeof DatabaseResults>[0]) =>
    renderToStaticMarkup(createElement(DatabaseResults, props));
  const result = { collection: "movies", operation: "find", columns: ["title"],
    records: [{ title: "<sample>" }], totalResults: 1, page: 1, pageSize: 20,
    totalPages: 1, hasNext: false, hasPrevious: false } as const;
  const table = { ...result, records: [...result.records], columns: [...result.columns] };
  expect(render({ result: table })).toContain("<td>&lt;sample&gt;</td>");
  expect(render({ pending: true })).toContain("Searching");
  expect(render({ failed: true })).toContain("alert");
  expect(render({ result: { ...table, records: [], totalResults: 0 } })).toContain("No matching");
});

it("streams tool calls and sanitized failures and stops after three model steps", async () => {
  vi.stubEnv("MONGODB_URI", "");
  vi.stubEnv("MONGODB_READONLY_URI", "");
  vi.stubEnv("OPENROUTER_API_KEY", "test-only");
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (_: unknown, init: RequestInit) => {
    requests.push(String(init.body));
    if (requests.length > 3) throw new Error("Exceeded limit");
    const call = { index: 0, id: "call_" + requests.length, type: "function",
      function: { name: "database", arguments: JSON.stringify(movies) } };
    const chunk = { id: "reply", model: "test", created: 1,
      choices: [{ index: 0, delta: { tool_calls: [call] }, finish_reason: "tool_calls" }] };
    return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n",
      { headers: { "Content-Type": "text/event-stream" } });
  });
  const chat = new Chat<UIMessage>({
    transport: new DefaultChatTransport({
      fetch: async (_, init) => POST(new Request("http://localhost/api/chat", init)),
    }),
  });
  await chat.sendMessage({ text: "Show movies" });
  expect(chat.error).toBeUndefined();
  expect(requests).toHaveLength(3);
  expect(requests[1]).toContain("Database unavailable");
  const parts = chat.messages.at(-1)?.parts.filter(p => p.type === "tool-database");
  expect(parts).toHaveLength(3);
  expect(parts?.[0]).toMatchObject({ state: "output-available", output: { error: expect.any(String) } });
});

it.skipIf(!testUri)("reads seeded movies, reviews, groups and pages", async () => {
  vi.stubEnv("MONGODB_URI", testUri);
  try {
    const sciFi = await queryDatabase({ ...movies, filters: [filter("genre", "sci-fi")] });
    expect(sciFi.records.some(row => row.title === "Orbit Seven")).toBe(true);
    const reviews = await queryDatabase({ collection: "reviews", filters: [filter("movieTitle", "Night Ferry")] });
    expect(reviews.records[0]).toMatchObject({ userName: "Amani Otieno", movieTitle: "Night Ferry" });
    const groups = await queryDatabase({ ...movies, operation: "count", groupBy: "genre" });
    expect(groups.records.find(row => row.genre === "Sci-Fi")?.value).toBe(sciFi.totalResults);
    const users = await queryDatabase({ collection: "users", filters: [filter("age", 25, "gt")],
      pageSize: 2, page: 2, sortBy: "age" });
    expect(users.records).toHaveLength(2);
    expect(users.records[0]).not.toHaveProperty("email");
    const ratings = await queryDatabase({ ...movies, filters: [filter("rating", 8.5, "gt")], operation: "average", metric: "rating" });
    expect(ratings.records[0].value).toBeGreaterThan(8.5);
  } finally {
    await mongoose.disconnect();
  }
}, 20000);

it.skipIf(!testUri)("streams seeded rows into the chat table and accepts a follow-up", async () => {
  vi.stubEnv("MONGODB_URI", testUri);
  vi.stubEnv("OPENROUTER_API_KEY", "test-only");
  let calls = 0;
  vi.stubGlobal("fetch", async () => {
    const first = ++calls === 1;
    const query = { ...movies, filters: [filter("title", "Orbit Seven")] };
    const delta = first ? { tool_calls: [{ index: 0, id: "lookup", type: "function",
      function: { name: "database", arguments: JSON.stringify(query) } }] } : { content: "Done" };
    const chunk = { id: "reply", model: "test", created: 1, choices: [
      { index: 0, delta, finish_reason: first ? "tool_calls" : "stop" },
    ] };
    return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n",
      { headers: { "Content-Type": "text/event-stream" } });
  });
  try {
    const chat = new Chat<UIMessage>({
      transport: new DefaultChatTransport({
        fetch: async (_, init) => POST(new Request("http://localhost/api/chat", init)),
      }),
    });
    await chat.sendMessage({ text: "Find Orbit Seven" });
    expect(chat.error).toBeUndefined();
    const html = renderToStaticMarkup(createElement(ChatMessage, { message: chat.messages.at(-1)! }));
    expect(html).toContain("<td>Orbit Seven</td>");
    expect(html).toContain("<td>8.4</td>");
    await chat.sendMessage({ text: "Thanks" });
    expect(chat.error).toBeUndefined();
    expect(calls).toBe(3);
  } finally {
    await mongoose.disconnect();
  }
}, 20000);


