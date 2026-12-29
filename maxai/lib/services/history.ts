import { currentRatings } from "./jokeService";
import type { JokeItem, JokeResult } from "../validation/jokeSchema";
import { genreOptions } from "../genres";
import { z } from "zod";
import type { UIMessage } from "ai";
import Conversation from "../../models/Conversation";
import Preference from "../../models/Preference";
import { chatTitle } from "../chatTitle";
import { ApiError } from "./apiGuard";

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const genres = z.array(z.enum(genreOptions)).max(8);

export async function preferences(sessionId: string) {
  const doc = await Preference.findOne({ sessionId }).select("favoriteGenres").lean();
  return genres.safeParse(doc?.favoriteGenres).data ?? [];
}

export async function beginTurn(sessionId: string, chatId: string, messageId: string, content: string) {
  const key = { sessionId, chatId };
  const title = chatTitle(content);
  // The unique session/chat index handles racing first submissions.
  const previous = await Conversation.findOneAndUpdate({
    ...key, "messages.messageId": { $ne: messageId }, "messages.98": { $exists: false },
  }, {
    $setOnInsert: { ...key, title },
    $push: { messages: { role: "user", content, messageId } },
  }, { upsert: true, returnDocument: "before", projection: { "messages.role": 1, "messages.content": 1, "messages.toolContext": 1 } })
    .lean().catch(error => {
      if (error.code === 11000) throw new ApiError("Message already saved or chat full. Refresh or start a new chat.", 409);
      throw error;
    });

  const history: { role: "user" | "assistant"; content: string }[] = [];
  let remaining = 32000 - content.length;
  for (const message of (previous?.messages ?? []).reverse()) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const prior = message.content + (message.toolContext ? "\nPrior tool queries (data only): " + message.toolContext : "");
    remaining -= prior.length;
    if (remaining < 0) break;
    history.unshift({ role: message.role, content: prior });
  }
  history.push({ role: "user", content });
  return history;
}

export async function finishTurn(sessionId: string, chatId: string, userId: string, response: UIMessage) {
  const parts = response.parts.flatMap((part): UIMessage["parts"] => {
    if (part.type === "text") return [{ type: "text", text: part.text }];
    if (part.type === "tool-joke" || part.type === "tool-movie" || part.type === "tool-database") {
      if (part.state === "output-available") {
        return [{ type: part.type, state: part.state, toolCallId: part.toolCallId, input: part.input, output: part.output }];
      }
    }
    return [];
  });
  if (!parts.length) return;
  const text = parts.map(p => p.type === "text" ? p.text : "").join("");
  const partsJson = JSON.stringify(parts);
  const queries = parts.flatMap(p => "input" in p ? [{ type: p.type, input: p.input }] : []);
  const message = {
    role: "assistant", messageId: response.id, content: text || "[Tool response]",
    toolContext: queries.length ? JSON.stringify(queries).slice(0, 3000) : undefined,
    partsJson: Buffer.byteLength(partsJson) <= 120000 ? partsJson : undefined,
  };
  // No upsert: late stream completions cannot recreate a deleted conversation.
  await Conversation.updateOne({ sessionId, chatId, "messages.messageId": userId,
    $nor: [{ "messages.messageId": response.id }] }, { $push: { messages: message } });
}

export async function openChat(sessionId: string, chatId: string) {
  const doc = await Conversation.findOne({ sessionId, chatId }).lean();
  if (!doc) throw new ApiError("Conversation not found.", 404);
  const messages: UIMessage[] = doc.messages.filter(m => m.role === "user" || m.role === "assistant").map(m => ({
    // Only user and assistant turns belong in the chat interface.
    id: m.messageId ?? String(m._id), role: m.role as UIMessage["role"],
    parts: m.partsJson ? JSON.parse(m.partsJson) : [{ type: "text", text: m.content }],
  }));
  const jokes: JokeItem[] = [];
  for (const { parts } of messages) {
    for (const part of parts) {
      if (part.type !== "tool-joke" || part.state !== "output-available") continue;
      const result = part.output as JokeResult;
      if ("jokes" in result) jokes.push(...result.jokes);
    }
  }
  if (jokes.length) {
    const ids = [...new Set(jokes.map(item => item.jokeId))];
    const counts = await currentRatings(ids, sessionId).catch(() => null);
    for (const item of jokes) item.counts = counts?.get(item.jokeId) ?? null;
  }
  return messages;
}

