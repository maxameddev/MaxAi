import { APICallError, createUIMessageStreamResponse, stepCountIs, streamText, type UIMessageChunk } from "ai";
import { z } from "zod";
import { getChatModel } from "../../../lib/ai/provider";
import { generation } from "../../../lib/services/limits";
import { systemPrompt } from "../../../lib/ai/systemPrompt";

import { jokeTool } from "../../../lib/tools/jokeTool";
import { ApiError, guarded, charge, readBody, reserveGeneration } from "../../../lib/services/apiGuard";
import { identifier, beginTurn, finishTurn, preferences } from "../../../lib/services/history";
import ToolLog from "../../../models/ToolLog";
import { movieTool } from "../../../lib/tools/movieTool";
import { databaseTool } from "../../../lib/tools/databaseTool";

const payload = z.object({
  id: identifier.optional(),
  messages: z.array(z.object({
    id: identifier.optional(),
    role: z.enum(["user", "assistant"]),
    parts: z.array(z.discriminatedUnion("type", [
      z.object({ type: z.literal("text"), text: z.string().max(12000) }),
      z.object({ type: z.literal("step-start") }),
      // Accept history markers but never trust client-supplied tool outputs.
      z.object({ type: z.enum(["tool-database", "tool-movie", "tool-joke"]) }),
    ])).max(100),
  })).min(1).max(100),
});

function publicError(error: unknown) {
  if (APICallError.isInstance(error)) {
    if (error.statusCode === 429) return "Rate limit reached. Please try again shortly.";
    if (error.statusCode === 401 || error.statusCode === 403) return "OpenRouter authentication failed.";
    if (error.statusCode === 402) return "OpenRouter credits are unavailable.";
    if (error.statusCode === 504 || error.statusCode === 408) return "The request timed out. Please try again.";
  }
  return "MaxAI could not complete the response. Please try again.";
}


export function POST(request: Request) {
  return guarded(request, "chat", async session => {
    const parsed = payload.safeParse(await readBody(request, 512000));
    if (!parsed.success) throw new ApiError("Invalid chat request.", 400);
    const input = parsed.data.messages;
    const last = input.at(-1)!;
    const texts = input.map(({ role, parts }) => ({
      role, content: parts.map(p => p.type === "text" ? p.text : "").join(""),
    })).filter(message => message.role === "user" || message.content.trim());
    const text = texts.at(-1)?.content;
    if (texts[0]?.role !== "user" || last.role !== "user" || !text?.trim() ||
        texts.some(m => !m.content.trim() || (m.role === "user" && m.content.length > 8000))) {
      throw new ApiError("Send a message of up to 8,000 characters.", 400);
    }
    if (texts.reduce((n, m) => n + m.content.length, 0) > 120000) {
      throw new ApiError("Conversation too long. Start a new chat.", 413);
    }
    if (input.some(m => m.role === "user" && m.parts.some(p => p.type !== "text"))) {
      throw new ApiError("Only text can be submitted by users.", 400);
    }
    const model = getChatModel();
    if (!model) throw new ApiError("MaxAI is missing its OpenRouter API key.", 503);
    await reserveGeneration();
    const persistent = Boolean(process.env.MONGODB_URI?.trim());
    const chatId = parsed.data.id ?? crypto.randomUUID();
    const messageId = last.id ?? crypto.randomUUID();
    const messages = persistent ? await beginTurn(session.id, chatId, messageId, text) : texts;
    const wantsMovie = /movie|film|cinema|watch|película|sinema/i.test(text) &&
      /recommend|suggest|watch|movie night|find a movie|recomienda|pendekeza/i.test(text);
    const favorites = persistent && wantsMovie
      ? await preferences(session.id) : [];
    const deadline = AbortSignal.timeout(60000);
    const signal = AbortSignal.any([request.signal, deadline]);
    let toolCalls = 0;
    function limited<Args extends unknown[], Output>(execute: (...args: Args) => Output) {
      return async (...args: Args) => {
        if (++toolCalls > 3) return { error: "Tool call limit reached." };
        try {
          await charge("tools", request, session.id);
          signal.throwIfAborted();
          const output = await execute(...args);
          if (Buffer.byteLength(JSON.stringify(output)) > 32000) return { error: "Narrow your search for fewer results." };
          return output;
        } catch (error) {
          return { error: error instanceof ApiError ? error.message : "Tool temporarily unavailable." };
        }
      };
    }
    const joke = jokeTool(session.id);
    const result = streamText({
      model, messages,
      system: systemPrompt + (favorites.length ? "\nFavorite genres for recommendations only: " + favorites.join(", ") : ""),
      tools: {
        database: { ...databaseTool, execute: limited(databaseTool.execute!) },
        movie: { ...movieTool, execute: limited(movieTool.execute!) },
        joke: { ...joke, execute: limited(joke.execute!) },
      },
      toolChoice: "auto",
      stopWhen: stepCountIs(generation.steps),
      maxOutputTokens: generation.tokensPerStep,
      maxRetries: 0,
      abortSignal: signal,
      onError: () => {},
      onToolExecutionEnd: async ({ toolCall, toolOutput, toolExecutionMs }) => {
        if (!persistent) return;
        const value = toolOutput.type === "tool-result" ? toolOutput.output : null;
        const failure = value && typeof value === "object" && "error" in value ? value.error : !value;
        const timeout = deadline.aborted || /timed out|timeout/i.test(String(failure));
        await ToolLog.create({
          sessionId: session.id, toolName: toolCall.toolName, duration: Math.round(toolExecutionMs),
          status: timeout ? "timeout" : failure ? "error" : "success",
        }).catch(() => undefined);
      },
    });
    const stream = result.toUIMessageStream({
      sendReasoning: false,
      generateMessageId: () => crypto.randomUUID(),
      onError: publicError,
      onEnd: async ({ responseMessage }) => {
        if (persistent) await finishTurn(session.id, chatId, messageId, responseMessage);
      },
    }).pipeThrough(new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        if (deadline.aborted && (chunk.type === "abort" || chunk.type === "error")) {
          controller.enqueue({ type: "error", errorText: "The request timed out. Please try again." });
        } else {
          controller.enqueue(chunk);
        }
      },
    }));
    return createUIMessageStreamResponse({ stream });
  });
}



