import { guarded, readBody } from "../../../lib/services/apiGuard";
import { runMovieQuery } from "../../../lib/services/movieService";
import { movieSchema } from "../../../lib/validation/movieSchema";

// Pagination and detail expansion do not require an extra model turn.
export function POST(request: Request) {
  return guarded(request, "movies", async () => {
    const parsed = movieSchema.safeParse(await readBody(request));
    if (!parsed.success) return Response.json({ error: "Invalid movie request." }, { status: 400 });
    return Response.json(await runMovieQuery(parsed.data, request.signal));
  });
}
