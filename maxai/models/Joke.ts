import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  jokeId: { type: String, required: true, trim: true, unique: true },
  text: { type: String, required: true, trim: true },
  category: { type: String, required: true, trim: true },
  likes: { type: Number, default: 0, min: 0, validate: Number.isInteger },
  dislikes: { type: Number, default: 0, min: 0, validate: Number.isInteger },
  votes: { type: Map, of: { type: String, enum: ["like", "dislike"] }, select: false },
}, { timestamps: true });

export type JokeRecord = InferSchemaType<typeof schema>;
const Joke: Model<JokeRecord> = models.Joke ?? model("Joke", schema);
export default Joke;

