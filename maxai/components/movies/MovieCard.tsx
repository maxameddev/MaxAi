"use client";

import { useState } from "react";
import { Film } from "lucide-react";
import { safePoster, type MovieInfo, type MovieQuery, type MovieResult } from "../../lib/validation/movieSchema";
import styles from "./movies.module.css";

export async function fetchMovies(query: MovieQuery): Promise<MovieResult> {
  try {
    const response = await fetch("/api/movies", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(query), signal: AbortSignal.timeout(45000),
    });
    if (response.ok) return await response.json();
  } catch {
    // Keep the existing page visible after a network failure.
  }
  return { error: "Could not load movies. Please try again." };
}

export default function MovieCard({ movie }: { movie: MovieInfo }) {
  const [item, setItem] = useState(movie);
  const [failedPoster, setFailedPoster] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const poster = safePoster(item.poster);

  async function expand() {
    if (!item.imdbId || loading) return;
    setLoading(true);
    setError("");
    const result = await fetchMovies({ action: "details", imdbId: item.imdbId });
    if ("error" in result) setError(result.error);
    else if (result.movies.length) setItem(result.movies[0]);
    else setError("No further details found.");
    setLoading(false);
  }

  return (
    <article className={styles.card}>
      {poster && failedPoster !== poster ? (
        // Direct lazy loading keeps poster fetching off the application server.
        // eslint-disable-next-line @next/next/no-img-element
        <img className={styles.poster} alt={item.title + " poster"} loading="lazy"
          referrerPolicy="no-referrer" src={poster} onError={() => setFailedPoster(poster)} />
      ) : <div className={styles.poster} aria-label="Poster unavailable"><Film /></div>}
      <div>
        <strong>{item.title}{item.year && " (" + item.year + ")"}</strong>
        <div className="progress">{[item.source, item.genre, item.runtime,
          item.imdbRating && "IMDb " + item.imdbRating + "/10"].filter(Boolean).join(" · ")}</div>
        {item.summary ? (
          <button disabled={loading} onClick={expand}>{loading ? "Loading…" : "View details"}</button>
        ) : (
          <>
            <p>{item.plot ?? "Plot unavailable."}</p>
            {item.director && <div>Director · {item.director}</div>}
            {item.actors && <div>Cast · {item.actors}</div>}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </article>
  );
}
