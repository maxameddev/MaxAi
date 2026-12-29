"use client";

import { useState, useSyncExternalStore } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import type { Counts, Rating } from "../../lib/validation/jokeSchema";
import styles from "./jokes.module.css";

// Keep repeated cards in this tab in sync without storing session identifiers.
const changes = new Map<string, Counts>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export default function JokeRating({ jokeId, initial }: { jokeId: string; initial: Counts }) {
  const counts = useSyncExternalStore(subscribe, () => changes.get(jokeId) ?? initial, () => initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function vote(value: Rating) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/jokes/rating", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jokeId, rating: counts.rating === value ? null : value }),
        signal: AbortSignal.timeout(12000),
      });
      const body = await response.json();
      if (!response.ok) {
        setError(body.error || "Could not save your rating.");
        return;
      }
      changes.set(jokeId, body);
      listeners.forEach(notify => notify());
    } catch {
      setError("Could not save your rating. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.rating} aria-busy={busy}>
      <button disabled={busy} aria-label="Like" aria-pressed={counts.rating === "like"}
        onClick={() => vote("like")}><ThumbsUp size={16} />{counts.likes}</button>
      <button disabled={busy} aria-label="Dislike" aria-pressed={counts.rating === "dislike"}
        onClick={() => vote("dislike")}><ThumbsDown size={16} />{counts.dislikes}</button>
      {busy && <small role="status">Saving…</small>}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
