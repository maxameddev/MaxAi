import { z } from "zod";

const text = z.string().trim().min(1).max(120).regex(/^[^\u0000-\u001f]+$/);
const year = z.int().min(1888).max(2100);
const page = z.int().min(1).max(100).optional();
const imdbId = z.string().regex(/^tt\d{7,12}$/);

export const movieSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("exact"), title: text, year: year.optional() }),
  z.strictObject({ action: z.literal("search"), title: text, year: year.optional(), page }),
  z.strictObject({ action: z.literal("details"), imdbId }),
  z.strictObject({ action: z.literal("recommend"), genre: text.max(50), year: year.optional(),
    afterYear: year.optional(), page }),
  z.strictObject({ action: z.literal("actor"), actor: text.max(80), page }),
]).refine(q => q.action !== "recommend" || !q.year || !q.afterYear, "Choose year or afterYear.");

// OpenRouter expects an object at the root of the function schema.
export const movieToolInput = z.strictObject({
  action: z.enum(["exact", "search", "details", "recommend", "actor"]),
  title: text.optional(), year: year.optional(), page, imdbId: imdbId.optional(),
  genre: text.max(50).optional(), afterYear: year.optional(), actor: text.max(80).optional(),
}).refine(value => movieSchema.safeParse(value).success, "Invalid movie search parameters.");

export type MovieQuery = z.infer<typeof movieSchema>;

export function safePoster(value: string | null | undefined) {
  if (!value || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !["m.media-amazon.com", "ia.media-imdb.com", "images-na.ssl-images-amazon.com"].includes(url.hostname)) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

export type MovieInfo = {
  source: "OMDb" | "Local sample";
  title: string;
  year: string | null;
  genre: string | null;
  plot: string | null;
  actors: string | null;
  director: string | null;
  imdbRating: string | null;
  runtime: string | null;
  poster: string | null;
  imdbId: string | null;
  summary?: boolean;
};

export type MovieResult = { error: string } | {
  query: MovieQuery;
  movies: MovieInfo[];
  page: number;
  totalPages: number;
  totalResults: number;
  note?: string;
};

