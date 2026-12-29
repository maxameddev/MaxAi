import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/chat/route";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function client() {
  vi.stubEnv("MONGODB_URI", process.env.MAXAI_TEST_MONGO_URI ?? "");
  let cookie = "";
  return new Chat<UIMessage>({
    transport: new DefaultChatTransport({
      fetch: async (_, init) => {
        const request = new Request("http://localhost/api/chat", init);
        if (cookie) request.headers.set("cookie", cookie);
        const response = await POST(request);
        cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
        return response;
      },
    }),
  });
}

it("rejects malformed input and handles missing credentials", async () => {
  vi.stubEnv("MONGODB_URI", "");
  vi.stubEnv("OPENROUTER_API_KEY", "");
  const response = await POST(new Request("http://localhost/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" }));
  expect(response.status).toBe(400);
  const chat = client();
  await chat.sendMessage({ text: "Hi" });
  expect(chat.error?.message).toMatch(/missing/i);
});

function providerStream() {
  vi.stubEnv("OPENROUTER_API_KEY", "test-only");
  let signal: AbortSignal | null | undefined;
  let stream: ReadableStreamDefaultController<Uint8Array>;
  const requests: { messages: { role: string; content: string }[] }[] = [];
  vi.stubGlobal("fetch", async (_: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    signal = init.signal;
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        stream = controller;
        signal?.addEventListener("abort", () => controller.error(signal?.reason));
      },
    }), { headers: { "Content-Type": "text/event-stream" } });
  });

  return {
    requests,
    aborted: () => signal?.aborted,
    chunk(content: string, end = false) {
      const data = { id: "test", model: "test", created: 1,
        choices: [{ index: 0, delta: { content }, finish_reason: end ? "stop" : null }] };
      stream.enqueue(new TextEncoder().encode("data: " + JSON.stringify(data) + "\n\n"));
      if (end) {
        stream.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
        stream.close();
      }
    },
  };
}

it("streams partial text, retains context and propagates stop", async () => {
  const server = providerStream();
  const chat = client();
  const first = chat.sendMessage({ text: "First" });
  await vi.waitFor(() => expect(server.requests).toHaveLength(1));
  server.chunk("Part");
  await vi.waitFor(() => expect(chat.messages.at(-1)?.parts).toContainEqual(
    expect.objectContaining({ type: "text", text: "Part" })));
  expect(chat.status).toBe("streaming");
  server.chunk(" two", true);
  await first;
  expect(chat.status).toBe("ready");

  const next = chat.sendMessage({ text: "Next" });
  await vi.waitFor(() => expect(server.requests).toHaveLength(2));
  const context = server.requests[1].messages;
  expect(context.map(m => m.role)).toEqual(["system", "user", "assistant", "user"]);
  expect(JSON.stringify(context)).toContain("Part two");
  server.chunk("Partial");
  await vi.waitFor(() => expect(chat.status).toBe("streaming"));
  await chat.stop();
  await next;
  expect(server.aborted()).toBe(true);
  expect(chat.status).toBe("ready");
});

it("reports rate limits without disclosing provider details", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-only");
  vi.stubGlobal("fetch", async () => Response.json({ error: { message: "private", code: 429 } }, { status: 429 }));
  const chat = client();
  await chat.sendMessage({ text: "Hello" });
  expect(chat.error?.message).toMatch(/rate limit/i);
  expect(chat.error?.message).not.toContain("private");
});
it("reports a deadline as an error instead of a completed response", async () => {
  const server = providerStream();
  const deadline = new AbortController();
  const timer = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
  try {
    const chat = client();
    const pending = chat.sendMessage({ text: "Hello" });
    await vi.waitFor(() => expect(server.requests).toHaveLength(1));
    deadline.abort();
    await pending;
    expect(chat.error?.message).toMatch(/timed out/i);
  } finally {
    timer.mockRestore();
  }
});


