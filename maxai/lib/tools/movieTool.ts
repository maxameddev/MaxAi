import { tool } from "ai";
import { movieToolInput } from "../validation/movieSchema";
import { runMovieQuery } from "../services/movieService";

export const movieTool = tool({
  description: `Find films. Use exact for a named film, search for partial titles or franchises,
details for an IMDb ID, recommend for local sample recommendations by genre and year
(afterYear is exclusive), actor for limited searches of recently cached movie casts only.
Use Sci-Fi for science fiction. Pages start at 1. Never guess missing movie details.`,
  inputSchema: movieToolInput,
  execute: (input, { abortSignal }) => runMovieQuery(input, abortSignal),
});

