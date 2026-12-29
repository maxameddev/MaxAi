import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { connectDB } from "../db/connect";
import Movie from "../../models/Movie";
import MovieCache from "../../models/MovieCache";
import { movieSchema, safePoster, type MovieInfo, type MovieQuery, type MovieResult } from "../validation/movieSchema";

const optional = z.string().max(5000).nullish();
const film = z.object({
  Title: z.string().trim().min(1).max(500), Year: optional, Genre: optional,
  Actors: optional, Director: optional, Plot: optional, Runtime: optional,
  Poster: optional, imdbRating: optional, imdbID: z.string().regex(/^tt\d{7,12}$/),
  Type: z.literal("movie").optional(),
});
const responseSchema = z.union([
  film, z.object({ Search: z.array(film).max(10), totalResults: z.coerce.number().int().nonnegative() }),
]);
type ResponseData = z.infer<typeof responseSchema>;
type Lookup = Exclude<MovieQuery, { action: "recommend" | "actor" }>;

class MovieError extends Error {}
const clean = (value?: string | null) => value && value !== "N/A" ? value : null;
const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function info(item: z.infer<typeof film>, summary = false): MovieInfo {
  return {
    source: "OMDb", title: item.Title, year: clean(item.Year), genre: clean(item.Genre),
    plot: clean(item.Plot), actors: clean(item.Actors), director: clean(item.Director),
    imdbRating: clean(item.imdbRating), runtime: clean(item.Runtime),
    poster: safePoster(item.Poster), imdbId: item.imdbID, summary,
  };
}

function parameters(q: Lookup) {
  const params = new URLSearchParams({ type: "movie" });
  if (q.action === "details") params.set("i", q.imdbId);
  else {
    params.set(q.action === "search" ? "s" : "t", normalize(q.title));
    if (q.year) params.set("y", String(q.year));
    if (q.action === "search") params.set("page", String(q.page ?? 1));
  }
  return params;
}

let limitedUntil = 0;

async function request(params: URLSearchParams, signal?: AbortSignal): Promise<ResponseData | null> {
  const key = process.env.OMDB_API_KEY?.trim();
  if (!key) throw new MovieError("Movie lookup needs an OMDb API key on the server.");
  const rateMessage = "OMDb request limit reached. Please try again later.";
  const keyMessage = "OMDb rejected the server API key.";
  if (Date.now() < limitedUntil) throw new MovieError(rateMessage);
  params.set("apikey", key);
  for (let attempt = 0; attempt < 2; attempt++) {
    const deadline = AbortSignal.timeout(5000);
    try {
      const res = await fetch("https://www.omdbapi.com/?" + params, {
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        redirect: "error", cache: "no-store",
      });
      if (res.status === 429) {
        const retry = res.headers.get("retry-after");
        const seconds = Number(retry) || (Date.parse(retry ?? "") - Date.now()) / 1000 || 60;
        limitedUntil = Date.now() + Math.max(1, seconds) * 1000;
        throw new MovieError(rateMessage);
      }
      if (res.status === 401 || res.status === 403) throw new MovieError(keyMessage);
      if (res.status >= 500 || res.status === 408) throw new Error();
      if (!res.ok) throw new MovieError("OMDb could not process this search.");
      const body = await res.json();
      if (body?.Response === "False") {
        const reason = String(body.Error);
        if (/limit/i.test(reason)) {
          limitedUntil = Date.now() + 60000;
          throw new MovieError(rateMessage);
        }
        if (/api key/i.test(reason)) throw new MovieError(keyMessage);
        if (/not found|incorrect imdb/i.test(reason)) return null;
        throw new MovieError("Try a more specific title or release year.");
      }
      const parsed = responseSchema.safeParse(body);
      if (!parsed.success || ("Search" in parsed.data) !== params.has("s")) {
        throw new MovieError("OMDb returned incomplete movie information.");
      }
      return parsed.data;
    } catch (error) {
      if (error instanceof MovieError || signal?.aborted) throw error;
      if (attempt) throw new MovieError(deadline.aborted ? "Movie lookup timed out." : "OMDb is temporarily unavailable.");
      await delay(300, undefined, { signal });
    }
  }
  return null;
}

async function lookup(q: Lookup, signal?: AbortSignal) {
  const params = parameters(q);
  const query = "omdb:v1:" + params.toString().toLowerCase();
  let connected = false;
  if (process.env.MONGODB_URI?.trim()) {
    try {
      await connectDB();
      connected = true;
      const cached = await MovieCache.findOne({ query, expiresAt: { $gt: new Date() } })
        .select("movieData -_id").maxTimeMS(1500).lean();
      const parsed = responseSchema.safeParse(cached?.movieData);
      if (parsed.success && ("Search" in parsed.data) === params.has("s")) return parsed.data;
    } catch {
      // Cache outages must not block OMDb lookups.
      connected = false;
    }
  }

  const movieData = await request(params, signal);
  if (q.action === "details" && movieData && "imdbID" in movieData && movieData.imdbID !== q.imdbId) {
    throw new MovieError("OMDb returned an unexpected movie. Please try again.");
  }
  if (connected && movieData) {
    const ttl = Number(process.env.OMDB_CACHE_TTL_SECONDS);
    const seconds = Number.isSafeInteger(ttl) && ttl > 0 ? Math.min(ttl, 31536000) : 86400;
    const expiresAt = new Date(Date.now() + seconds * 1000);
    await MovieCache.updateOne({ query }, { $set: { movieData, expiresAt } },
      { upsert: true, maxTimeMS: 1500 }).catch(() => undefined);
  }
  return movieData;
}

async function recommendations(q: Extract<MovieQuery, { action: "recommend" }>, signal?: AbortSignal) {
  await connectDB();
  const page = q.page ?? 1;
  const filter = {
    genre: new RegExp("^" + escape(q.genre) + "$", "i"),
    ...(q.year ? { year: q.year } : q.afterYear ? { year: { $gt: q.afterYear } } : {}),
  };
  const [rows, totalResults] = await Promise.all([
    Movie.find(filter).select("title year director genre description -_id")
      .sort({ rating: -1, _id: 1 }).skip((page - 1) * 3).limit(3).maxTimeMS(3000).lean(),
    Movie.countDocuments(filter).maxTimeMS(3000),
  ]);
  const movies: MovieInfo[] = [];
  let warning = "";
  for (const row of rows) {
    signal?.throwIfAborted();
    if (!warning) {
      try {
        const match = await lookup({ action: "exact", title: row.title, year: row.year }, signal);
        if (match && "Title" in match && normalize(match.Title) === normalize(row.title)
            && match.Year === String(row.year) && normalize(match.Director ?? "") === normalize(row.director)) {
          movies.push(info(match));
          continue;
        }
      } catch (error) {
        signal?.throwIfAborted();
        warning = error instanceof MovieError ? error.message : "OMDb details unavailable.";
      }
    }
    movies.push({ source: "Local sample", title: row.title, year: String(row.year),
      director: row.director, genre: row.genre, plot: row.description, actors: null,
      imdbId: null, imdbRating: null, runtime: null, poster: null });
  }
  return { movies, page, totalResults, totalPages: Math.min(100, Math.ceil(totalResults / 3)),
    note: ("Local sample recommendations may be fictional. " + warning).trim() };
}

async function byActor(q: Extract<MovieQuery, { action: "actor" }>) {
  await connectDB();
  const page = q.page ?? 1;
  const [data] = await MovieCache.aggregate<{ rows: unknown[]; totals: { count: number }[] }>([
    { $match: { query: /^omdb:v1:/, expiresAt: { $gt: new Date() },
      "movieData.Actors": new RegExp(escape(q.actor), "i") } },
    { $group: { _id: "$movieData.imdbID", movie: { $first: "$movieData" } } },
    { $sort: { _id: 1 } },
    { $facet: { rows: [{ $skip: (page - 1) * 10 }, { $limit: 10 }, { $replaceWith: "$movie" }],
      totals: [{ $count: "count" }] } },
  ]).option({ maxTimeMS: 3000 });
  const totalResults = data.totals[0]?.count ?? 0;
  return { page, totalResults, totalPages: Math.min(100, Math.ceil(totalResults / 10)),
    movies: data.rows.map(row => info(film.parse(row))),
    note: "Only cached OMDb cast lists were searched. This is not a complete filmography." };
}

export async function runMovieQuery(input: unknown, signal?: AbortSignal): Promise<MovieResult> {
  const parsed = movieSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the movie title, year and search options." };
  const query = parsed.data;
  try {
    signal?.throwIfAborted();
    if (query.action === "recommend") return { query, ...await recommendations(query, signal) };
    if (query.action === "actor") return { query, ...await byActor(query) };
    const data = await lookup(query, signal);
    const page = query.action === "search" ? query.page ?? 1 : 1;
    const totalResults = !data ? 0 : "Search" in data ? data.totalResults : 1;
    const movies = !data ? [] : "Search" in data ? data.Search.map(item => info(item, true)) : [info(data)];
    return { query, movies, page, totalResults, totalPages: Math.min(100, Math.ceil(totalResults / 10)) };
  } catch (error) {
    if (signal?.aborted) return { error: "Movie search cancelled." };
    if (error instanceof MovieError) return { error: error.message };
    return { error: query.action === "actor" ? "Actor search requires cached cast data. The cache is unavailable."
      : "The local movie database is unavailable. Please try again later." };
  }
}


