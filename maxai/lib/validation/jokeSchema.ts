import { z } from "zod";

export const jokeId = z.string().regex(/^[a-zA-Z0-9_-]{3,40}$/);
export const category = z.enum(["dad", "programming", "general"]);
export const jokeSchema = z.strictObject({
  action: z.enum(["random", "search", "id"]),
  category: category.optional(),
  keyword: z.string().trim().min(1).max(60).regex(/^[^\u0000-\u001f]+$/).optional(),
  jokeId: jokeId.optional(),
  page: z.int().min(1).max(100).optional(),
  limit: z.int().min(1).max(5).optional(),
}).refine(q => {
  if (q.action === "id") return !!q.jokeId && !q.keyword && !q.page && !q.limit;
  if (q.jokeId) return false;
  return q.action === "search" || (!q.keyword && !q.page);
}, "Invalid search options.");

export const ratingSchema = z.strictObject({
  jokeId,
  rating: z.enum(["like", "dislike"]).nullable(),
});

export type JokeQuery = z.infer<typeof jokeSchema>;
export type Category = z.infer<typeof category>;
export type Rating = z.infer<typeof ratingSchema>["rating"];
export type Counts = { likes: number; dislikes: number; rating: Rating };
export type JokeItem = {
  jokeId: string; text: string; category: Category; counts: Counts | null;
};
export type JokeResult = { error: string } | {
  jokes: JokeItem[]; page: number; hasNext: boolean; cached: boolean;
};
