import { z } from "zod";
import Conversation from "../../../models/Conversation";
import Preference from "../../../models/Preference";
import { ApiError, guarded, readBody } from "../../../lib/services/apiGuard";
import { genres, identifier, openChat, preferences } from "../../../lib/services/history";

function history(request: Request, handler: (sessionId: string) => Promise<Response>) {
  return guarded(request, "history", async session => {
    if (!process.env.MONGODB_URI?.trim()) throw new ApiError("History needs MongoDB.", 503);
    return handler(session.id);
  });
}

export function GET(request: Request) {
  return history(request, async sessionId => {
    const url = new URL(request.url);
    const params = z.strictObject({
      id: identifier.optional(),
      q: z.string().trim().max(100).optional(),
      page: z.coerce.number().int().min(1).max(1000).default(1),
    })
      .safeParse(Object.fromEntries(url.searchParams));
    if (!params.success) throw new ApiError("Invalid history request.", 400);
    const { id, page, q } = params.data;
    if (id) return Response.json({ messages: await openChat(sessionId, id) });
    const literal = q && new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const rows = await Conversation.find({
      sessionId, chatId: { $exists: true },
      ...(literal && { $or: [{ title: literal }, { "messages.content": literal }] }),
    }).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * 25).limit(26)
      .select("chatId title updatedAt").maxTimeMS(5000).lean();
    return Response.json({
      chats: rows.slice(0, 25).map(row => ({ id: row.chatId, title: row.title, updatedAt: row.updatedAt })),
      hasNext: rows.length > 25, favoriteGenres: q ? undefined : await preferences(sessionId),
    });
  });
}

export function PATCH(request: Request) {
  return history(request, async sessionId => {
    const parsed = z.strictObject({ favoriteGenres: genres }).safeParse(await readBody(request));
    if (!parsed.success) throw new ApiError("Invalid favorite genres.", 400);
    const favoriteGenres = [...new Set(parsed.data.favoriteGenres)];
    await Preference.updateOne({ sessionId }, { $set: { favoriteGenres } }, { upsert: true, runValidators: true });
    return Response.json({ favoriteGenres });
  });
}

export function DELETE(request: Request) {
  return history(request, async sessionId => {
    const parsed = z.union([z.strictObject({ id: identifier }), z.strictObject({ reset: z.literal(true) })])
      .safeParse(await readBody(request));
    if (!parsed.success) throw new ApiError("Select a conversation or confirm reset.", 400);
    if ("id" in parsed.data) {
      const result = await Conversation.deleteOne({ sessionId, chatId: parsed.data.id });
      if (!result.deletedCount) throw new ApiError("Conversation not found.", 404);
    } else {
      await Conversation.deleteMany({ sessionId });
    }
    return Response.json({ ok: true });
  });
}
