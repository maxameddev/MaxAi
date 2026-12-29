import { guarded, readBody } from "../../../../lib/services/apiGuard";
import { ratingSchema } from "../../../../lib/validation/jokeSchema";
import { rateJoke } from "../../../../lib/services/jokeService";

export function POST(request: Request) {
  return guarded(request, "ratings", async session => {
    if (session.cookie) return Response.json({ error: "Start a chat before rating." }, { status: 403 });
    const parsed = ratingSchema.safeParse(await readBody(request));
    if (!parsed.success) return Response.json({ error: "Invalid joke or rating." }, { status: 400 });
    const counts = await rateJoke(parsed.data, session.id);
    if (!counts) return Response.json({ error: "Joke not found." }, { status: 404 });
    return Response.json(counts);
  });
}
