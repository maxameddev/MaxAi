import { tool } from "ai";
import { databaseSchema } from "../validation/databaseSchema";
import { queryDatabase } from "../services/databaseService";

export async function runDatabaseTool(input: unknown, signal?: AbortSignal) {
  const parsed = databaseSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid database filters or operation." } as const;
  try {
    return await queryDatabase(parsed.data, signal);
  } catch (error) {
    if (signal?.aborted) return { error: "Database request cancelled." } as const;
    if (error instanceof Error && (error.name.includes("Timeout") || ("code" in error && error.code === 50))) {
      return { error: "Database query timed out. Try a narrower search." } as const;
    }
    return { error: "Database unavailable. Please try again later." } as const;
  }
}

export const databaseTool = tool({
  description: `Read MaxAI sample data only. Movies: title, year, genre, rating, director, description.
Users: name, age, favoriteGenre. Reviews: movieTitle, userName, rating, comment, date (YYYY-MM-DD).
Use filters combined with AND. Use contains for literal text searches, eq for exact matches,
and numeric values for comparisons. Use genre Sci-Fi for science fiction.
Use count with optional groupBy, or average/min/max/sum with numeric metric.
Sort aggregates by value or grouped field. Pages start at 1, maximum 20 rows.
Use movies sorted by year descending for latest records.`,
  inputSchema: databaseSchema,
  execute: (input, { abortSignal }) => runDatabaseTool(input, abortSignal),
});
