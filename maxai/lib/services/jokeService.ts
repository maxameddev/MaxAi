import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import Joke from "../../models/Joke";
import { connectDB } from "../db/connect";
import { allowRequest, voteKey } from "./jokeSession";
import { category, jokeId, jokeSchema, ratingSchema, type Category, type Counts,
  type JokeItem, type JokeQuery, type JokeResult, type Rating } from "../validation/jokeSchema";

const remote = z.object({ id: jokeId, joke: z.string().trim().min(1).max(2000) });
const search = z.object({
  results: z.array(remote).max(30), current_page: z.int(), total_pages: z.int(),
});
type Entry = Pick<JokeItem, "jokeId" | "text" | "category">;
const programming = /\b(programm(?:er|ers|ing)|cod(?:er|ers|ing)|source code|debug(?:ging|ger)?|javascript|html|sql|software|compiler|binary code|algorithms?|(?:web|software|app|game) developers?|recursion|git commit|java code|python code|arrays?)\b/i;
const dad = /\b(dad|dads|daddy|father|fathers|son|daughter|pun|puns|punny)\b/i;

function classify(text: string): Category {
  if (programming.test(text)) return "programming";
  return dad.test(text) ? "dad" : "general";
}

function matches(entry: Entry, query: JokeQuery) {
  return (!query.category || entry.category === query.category) &&
    (!query.keyword || entry.text.toLowerCase().includes(query.keyword.toLowerCase())) &&
    (!query.jokeId || entry.jokeId === query.jokeId);
}

class JokeError extends Error {}
let retryAt = 0;

async function fetchJson(url: URL, signal?: AbortSignal): Promise<unknown> {
  const limited = "The joke service is busy. Please try again later.";
  if (Date.now() < retryAt) throw new JokeError(limited);
  for (let attempt = 0; attempt < 2; attempt++) {
    const timeout = AbortSignal.timeout(6000);
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "MaxAI/1.0 (Next.js chat application)" },
        redirect: "error", cache: "no-store",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.status === 429) {
        const retry = response.headers.get("retry-after");
        retryAt = Date.now() + Math.max(1000, Number(retry) * 1000 || Date.parse(retry ?? "") - Date.now() || 60000);
        throw new JokeError(limited);
      }
      if (response.status === 404) return null;
      if (response.status >= 500 || response.status === 408) throw new Error();
      if (!response.ok) throw new JokeError("The joke service could not process the request.");
      return await response.json();
    } catch (error) {
      if (error instanceof JokeError || signal?.aborted) throw error;
      if (attempt) throw new JokeError(timeout.aborted ? "The joke request timed out." : "The joke service is unavailable.");
      await delay(250, undefined, { signal });
    }
  }
}

async function retrieve(query: JokeQuery, signal?: AbortSignal) {
  const url = new URL("https://icanhazdadjoke.com/");
  const limit = query.limit ?? (query.action === "search" ? 5 : 1);
  const page = query.page ?? 1;
  const single = query.action === "id" || (query.action === "random" && limit === 1 && !query.category);
  if (query.action === "id") url.pathname = "/j/" + query.jokeId;
  else if (!single) {
    url.pathname = "/search";
    const term = query.keyword ?? (query.category === "programming" ? "developer" : query.category === "dad" ? "dad" : "");
    url.search = new URLSearchParams({ term, page: String(page),
      limit: String(query.action === "random" ? 20 : limit) }).toString();
  }
  const body = await fetchJson(url, signal);
  if (body === null) return { entries: [], hasNext: false };
  const data = single ? { results: [remote.parse(body)], total_pages: 1, current_page: 1 } : search.parse(body);
  const unique = new Map<string, Entry>();
  for (const { id, joke } of data.results) {
    if (query.jokeId && id !== query.jokeId) continue;
    unique.set(id, { jokeId: id, text: joke, category: classify(joke) });
  }
  const entries = [...unique.values()];
  if (query.action === "random") {
    for (let i = entries.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [entries[i], entries[j]] = [entries[j], entries[i]];
    }
  }
  return { entries, hasNext: query.action === "search" && page < Math.min(data.total_pages, 100) };
}

export async function currentRatings(ids: string[], session: string) {
  const counts = new Map<string, Counts>();
  if (!ids.length) return counts;
  // Read only this session's votes with the counters, never the whole vote map.
  const projection = Object.fromEntries(ids.map(id => ["votes." + voteKey(session, id), 1]));
  const counters = await Joke.collection.find(
    { jokeId: { $in: ids } },
    { projection: { jokeId: 1, likes: 1, dislikes: 1, ...projection }, maxTimeMS: 2000 },
  ).toArray();
  for (const doc of counters) {
    const rating = doc.votes?.[voteKey(session, doc.jokeId)] ?? null;
    counts.set(doc.jokeId, { likes: doc.likes, dislikes: doc.dislikes, rating });
  }
  return counts;
}

async function stored(query: JokeQuery, session: string, fresh?: Entry[]) {
  await connectDB();
  if (fresh?.length) {
    await Joke.bulkWrite(fresh.map(({ jokeId, text, category }) => ({
      updateOne: { filter: { jokeId }, update: { $set: { text }, $setOnInsert: { category, likes: 0, dislikes: 0 } },
        upsert: true },
    })), { ordered: false });
  }
  const limit = query.limit ?? (query.action === "search" ? 5 : 1);
  const filter = fresh ? { jokeId: { $in: fresh.map(item => item.jokeId) } } : {
    ...(query.jokeId && { jokeId: query.jokeId }),
    ...(query.category && { category: query.category }),
    ...(query.keyword && { text: new RegExp(query.keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }),
  };
  const rows = await Joke.find(filter).select("jokeId text category -_id")
    .sort({ jokeId: 1 }).skip(fresh ? 0 : ((query.page ?? 1) - 1) * limit)
    .limit(fresh ? fresh.length : limit + 1).maxTimeMS(3000).lean();
  const ordered = fresh ? fresh.flatMap(item => rows.filter(row => row.jokeId === item.jokeId)) : rows;
  const valid = ordered.filter(row => category.safeParse(row.category).success && matches(row as Entry, query));
  const selected = valid.slice(0, limit);
  const counts = await currentRatings(selected.map(row => row.jokeId), session);
  const jokes = selected.map(({ jokeId, text, category }) => ({
    jokeId, text, category: category as Category, counts: counts.get(jokeId) ?? null,
  }));
  return { jokes, hasNext: !fresh && valid.length > limit };
}

export async function runJokeQuery(input: unknown, session: string, signal?: AbortSignal): Promise<JokeResult> {
  const parsed = jokeSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the joke ID, keyword or page." };
  if (!allowRequest("jokes", session)) return { error: "Too many joke requests. Please wait a minute." };
  const query = parsed.data;
  const page = query.page ?? 1;
  try {
    signal?.throwIfAborted();
    if (query.action === "id") {
      const hit = await stored(query, session).catch(() => null);
      if (hit?.jokes.length) return { ...hit, page, cached: true };
    }
    const { entries, hasNext } = await retrieve(query, signal);
    if (!entries.length) {
      const cached = query.category ? await stored(query, session).catch(() => null) : null;
      if (cached?.jokes.length) return { ...cached, page, cached: true };
      return { jokes: [], page, hasNext, cached: false };
    }
    const saved = await stored(query, session, entries).catch(() => null);
    const jokes = saved?.jokes ?? entries.filter(entry => matches(entry, query))
      .slice(0, query.limit ?? (query.action === "search" ? 5 : 1)).map(entry => ({ ...entry, counts: null }));
    return { jokes, page, hasNext, cached: false };
  } catch (error) {
    if (signal?.aborted) return { error: "Joke request stopped." };
    const fallback = await stored(query, session).catch(() => null);
    if (fallback?.jokes.length) return { ...fallback, page, cached: true };
    return { error: error instanceof JokeError ? error.message : "No jokes could be retrieved. Please try again." };
  }
}

export async function rateJoke(input: unknown, session: string): Promise<Counts | null> {
  const { jokeId, rating } = ratingSchema.parse(input);
  await connectDB();
  const field = "votes." + voteKey(session, jokeId);
  // MongoDB evaluates all expressions against the same pre-update document.
  const counter = (name: string, vote: Rating) => ({
    $max: [0, { $subtract: [
      { $add: [{ $ifNull: ["$" + name, 0] }, rating === vote ? 1 : 0] },
      { $cond: [{ $eq: ["$" + field, vote] }, 1, 0] },
    ] }],
  });
  const updated = await Joke.collection.findOneAndUpdate({ jokeId }, [{ $set: {
    [field]: rating ?? "$$REMOVE", likes: counter("likes", "like"),
    dislikes: counter("dislikes", "dislike"), updatedAt: "$$NOW",
  } }], { returnDocument: "after", projection: { likes: 1, dislikes: 1 }, maxTimeMS: 3000 });
  return updated ? { likes: updated.likes, dislikes: updated.dislikes, rating } : null;
}


