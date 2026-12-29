import { expect, it } from "vitest";
import Movie from "../models/Movie";
import User from "../models/User";
import Review from "../models/Review";
import Conversation from "../models/Conversation";
import MovieCache from "../models/MovieCache";
import Joke from "../models/Joke";
import Preference from "../models/Preference";
import ToolLog from "../models/ToolLog";

it("validates movie and user fields and links review ObjectIds", async () => {
  const movie = new Movie({ title: "Test", year: 2020, director: "A", genre: "Drama", description: "Story", rating: 8 });
  const user = new User({ name: "Test", email: "TEST@example.com", age: 30, favoriteGenre: "Drama" });
  const review = new Review({ movieId: movie._id, userId: user._id, comment: "Good", rating: 9 });
  await Promise.all([movie.validate(), user.validate(), review.validate()]);
  expect(user.email).toBe("test@example.com");
  expect(Review.schema.path("movieId").options.ref).toBe("Movie");
  expect(Review.schema.path("userId").options.ref).toBe("User");
  expect(review.date).toBeInstanceOf(Date);
  movie.year = 2000.5;
  user.email = "invalid";
  review.rating = 11;
  await expect(movie.validate()).rejects.toThrow(/year/);
  await expect(user.validate()).rejects.toThrow(/email/);
  await expect(review.validate()).rejects.toThrow(/rating/);
  await expect(new Review({ movieId: "bad" }).validate()).rejects.toThrow(/movieId/);
});

it("validates session records, roles and tool outcomes", async () => {
  const conversation = new Conversation({ sessionId: "s", title: "Hi", messages: [{ role: "user", content: "Hi" }] });
  await conversation.validate();
  conversation.set("messages.0.role", "unknown");
  await expect(conversation.validate()).rejects.toThrow(/role/);
  await expect(new Preference({ sessionId: " " }).validate()).rejects.toThrow(/sessionId/);
  const log = new ToolLog({ sessionId: "s", toolName: "movies", duration: -1, status: "bad" });
  await expect(log.validate()).rejects.toThrow(/duration/);
  log.duration = 1;
  await expect(log.validate()).rejects.toThrow(/status/);
});

it("validates joke counts and cache expiry", async () => {
  const joke = new Joke({ jokeId: "j", text: "Test", category: "general" });
  await joke.validate();
  expect(joke.likes).toBe(0);
  joke.dislikes = -1;
  await expect(joke.validate()).rejects.toThrow(/dislikes/);
  await expect(new MovieCache({ query: "test", movieData: {} }).validate()).rejects.toThrow(/expiresAt/);
  expect(MovieCache.schema.indexes()).toContainEqual([{ expiresAt: 1 }, expect.objectContaining({ expireAfterSeconds: 0 })]);
  expect(Joke.schema.indexes()).toContainEqual([{ jokeId: 1 }, expect.objectContaining({ unique: true })]);
});
