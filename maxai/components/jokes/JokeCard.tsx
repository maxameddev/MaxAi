import type { JokeResult } from "../../lib/validation/jokeSchema";
import JokeRating from "./JokeRating";
import styles from "./jokes.module.css";

const labels = { programming: "Programming Joke", dad: "Dad Joke", general: "General Joke" };

type Props = { result?: JokeResult; pending?: boolean; failed?: boolean };

export default function JokeCard({ result, pending, failed }: Props) {
  if (failed) return <p role="alert">Could not retrieve jokes. Try a different search.</p>;
  if (!result) return <p role="status">{pending ? "Finding jokes…" : "Joke search stopped."}</p>;
  if ("error" in result) return <p role="alert">{result.error}</p>;
  return (
    <section aria-label="Jokes">
      {!result.jokes.length && <p role="status">No matching jokes found.</p>}
      {result.jokes.map(({ jokeId, text, category, counts }) => (
        <article key={jokeId} className={styles.card}>
          <strong>{labels[category]}{result.cached && " · Cached"}</strong>
          <p>{text}</p>
          {counts ? <JokeRating jokeId={jokeId} initial={counts} />
            : <small>Ratings unavailable</small>}
        </article>
      ))}
      {(result.page > 1 || result.hasNext) && <small>Page {result.page}
        {result.hasNext && " · Ask for the next page to see more."}</small>}
    </section>
  );
}
