"use client";

import { useState } from "react";
import type { MovieResult } from "../../lib/validation/movieSchema";
import MovieCard, { fetchMovies } from "./MovieCard";
import styles from "./movies.module.css";

type Props = { result?: MovieResult; pending?: boolean; failed?: boolean };

export default function MovieResults({ result, pending, failed }: Props) {
  const [current, setCurrent] = useState<MovieResult>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const data = current ?? result;

  async function go(page: number) {
    if (!data || "error" in data || loading) return;
    if (data.query.action === "exact" || data.query.action === "details") return;
    setLoading(true);
    setError("");
    const next = await fetchMovies({ ...data.query, page });
    if ("error" in next) setError(next.error);
    else setCurrent(next);
    setLoading(false);
  }

  if (failed) return <p role="alert">Check the movie title or search filters and try again.</p>;
  if (!data) return <p role="status">{pending ? "Finding movies…" : "Movie search stopped."}</p>;
  if ("error" in data) return <p role="alert">{data.error}</p>;
  const { movies, page, totalPages, note } = data;
  return (
    <section className={styles.results} aria-label="Movie results" aria-busy={loading}>
      {note && <div className="progress">{note}</div>}
      {!movies.length && <p role="status">No matching movies found.</p>}
      {movies.map(movie => <MovieCard key={movie.imdbId ?? JSON.stringify([movie.title, movie.year, movie.director])} movie={movie} />)}
      {(page > 1 || totalPages > 1) && (
        <div className={styles.pages}>
          <button disabled={loading || page <= 1} onClick={() => go(page - 1)}>Previous</button>
          <span role="status">{loading ? "Loading…" : "Page " + page + (totalPages ? " of " + totalPages : "")}</span>
          <button disabled={loading || page >= totalPages} onClick={() => go(page + 1)}>Next</button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

