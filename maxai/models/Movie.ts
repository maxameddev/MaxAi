import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  title: { type: String, required: true, trim: true },
  year: { type: Number, required: true, min: 1888, max: 9999, validate: Number.isInteger },
  genre: { type: String, required: true, trim: true },
  rating: { type: Number, required: true, min: 0, max: 10 },
  director: { type: String, required: true, trim: true },
  description: { type: String, required: true, trim: true },
});
schema.index({ title: 1, year: 1, director: 1 }, { unique: true });
schema.index({ genre: 1, year: 1 });
schema.index({ year: 1 });
export type MovieRecord = InferSchemaType<typeof schema>;
const Movie: Model<MovieRecord> = models.Movie ?? model("Movie", schema);
export default Movie;
