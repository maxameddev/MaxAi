import { tool } from "ai";
import { jokeSchema } from "../validation/jokeSchema";
import { runJokeQuery } from "../services/jokeService";

export function jokeTool(session: string) {
  return tool({
    description: `Retrieve real jokes. Use random for one or several different jokes,
search with a short keyword and optional page for topics, id with jokeId for a known joke.
Categories: dad, programming, general. Use limit 1 to 5. Never invent missing jokes.`,
    inputSchema: jokeSchema,
    execute: (input, { abortSignal }) => runJokeQuery(input, session, abortSignal),
  });
}
