import mongoose from "mongoose";
import { connectDB } from "../lib/db/connect";
import Movie from "../models/Movie";
import User from "../models/User";
import Review from "../models/Review";
import Conversation from "../models/Conversation";
import MovieCache from "../models/MovieCache";
import Joke from "../models/Joke";
import Preference from "../models/Preference";
import ToolLog from "../models/ToolLog";

// Fictional films with one sample review each.
const films = [
  ["Night Ferry", 2018, "Drama", 8.1, "Leah Kito", "Two sisters reunite on the last ferry home.", "The silence between the sisters said so much."],
  ["Signal Hill", 2021, "Thriller", 7.6, "Miles Chen", "A radio host intercepts a coded distress call.", "The studio scenes kept me on edge."],
  ["Sunlit Streets", 2015, "Comedy", 7.2, "Sara Ali", "Rival food vendors team up for a street festival.", "Loved the kitchen rivalry."],
  ["Orbit Seven", 2024, "Sci-Fi", 8.4, "Alex Park", "An engineer finds a garden aboard a deserted station.", "The greenhouse reveal was stunning."],
  ["Clay Wings", 2020, "Animation", 8.2, "Winnie Oduor", "A clay bird builds a flying machine.", "Beautiful stop motion and a lovely score."],
  ["Beyond the Pass", 2017, "Adventure", 7.9, "Kai Santos", "Two hikers retrace a lost mountain route.", "I could almost feel the altitude."],
  ["Paper Bridges", 2016, "Romance", 7.5, "Eva James", "A translator falls for a poet through letters.", "The last letter caught me off guard."],
  ["Deep Current", 2023, "Documentary", 8.7, "Sam Odhiambo", "Divers map a reef recovering from a storm.", "Excellent underwater photography."],
  ["The Sixth Key", 2019, "Mystery", 7.8, "Theo Lane", "A locksmith investigates a hotel disappearance.", "The clues were hiding in plain sight."],
  ["After the Encore", 2022, "Music", 8.0, "Ivy Cole", "A touring band returns for a hometown show.", "The live finale made it worth watching."],
  ["Last Harvest Road", 2014, "Drama", 7.3, "David Ng", "A family decides the fate of its coffee farm.", "A patient portrait of family duty."],
  ["Platform Zero", 2025, "Thriller", 8.3, "Hana Ford", "A commuter witnesses a vanishing train.", "A tense ride from the opening shot."],
  ["Borrowed Suits", 2021, "Comedy", 6.9, "Jon Abbas", "Two tailors accidentally swap wedding orders.", "The fitting room scene was hilarious."],
  ["A Second Earthrise", 2022, "Sci-Fi", 7.7, "Mina Roy", "Lunar settlers receive messages from their future.", "Clever time loops, though the ending felt rushed."],
  ["The Lantern Fox", 2018, "Animation", 8.5, "Dani Wu", "A fox guides lost travelers through winter.", "The snowy forest looked magical."],
  ["Kite Coast", 2016, "Adventure", 7.4, "Peter Bello", "A young sailor races across an archipelago.", "Great sailing sequences."],
  ["April at Noon", 2023, "Romance", 7.1, "Faith Kariuki", "Former classmates meet at a city bookshop.", "The bookshop felt like a character."],
  ["River Keepers", 2020, "Documentary", 8.6, "Ada Finn", "Volunteers restore a polluted river.", "I appreciated the years of follow-up footage."],
  ["The Silent Frame", 2019, "Mystery", 7.9, "Luca Vale", "An archivist discovers a missing reel.", "The final flashback tied everything together."],
  ["Blue Note Sunday", 2024, "Music", 8.2, "Nora Shah", "A jazz pianist mentors a young drummer.", "Their improvised duet was unforgettable."],
] as const;

const names = [
  "Amani Otieno", "Lena Mora", "Noah Reed", "Zuri Mwangi", "Leo Kim",
  "Nia Patel", "Omar Silva", "Maya Brooks", "Eli Kamau", "Tara Lin",
];

async function seed() {
  await connectDB();
  // Build declared indexes without dropping any existing ones.
  await Promise.all([Movie, User, Review, Conversation, MovieCache, Joke, Preference, ToolLog]
    .map(model => model.createIndexes()));

  const users = await Promise.all(names.map((name, i) => {
    const email = name.toLowerCase().replace(" ", ".") + "@example.com";
    return User.findOneAndUpdate({ email }, {
      $setOnInsert: { name, email, age: 21 + i * 3, favoriteGenre: films[i][2] },
    }, { upsert: true, returnDocument: "after", runValidators: true });
  }));

  for (const [i, [title, year, genre, rating, director, description, comment]] of films.entries()) {
    const key = { title, year, director };
    const movie = await Movie.findOneAndUpdate(key, {
      $setOnInsert: { ...key, genre, rating, description },
    }, { upsert: true, returnDocument: "after", runValidators: true });

    const pair = { movieId: movie._id, userId: users[i % users.length]._id };
    await Review.updateOne(pair, {
      $setOnInsert: { ...pair, rating: Math.round(rating), comment, date: new Date(Date.UTC(2025, 10, i + 1)) },
    }, { upsert: true, runValidators: true });
  }
  console.log("Seed complete: 20 movies, 10 users, 20 reviews checked or inserted.");
}

seed().finally(() => mongoose.disconnect()).catch(() => {
  console.error(process.env.MONGODB_URI?.trim()
    ? "Seed failed. Check database connectivity, permissions and unique indexes."
    : "Set MONGODB_URI in .env.local before seeding.");
  process.exitCode = 1;
});
