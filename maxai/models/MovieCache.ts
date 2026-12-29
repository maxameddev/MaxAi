import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  query: { type: String, required: true, trim: true, lowercase: true, unique: true },
  movieData: { type: Schema.Types.Mixed, required: true, validate: (data: unknown) => typeof data === "object" && data !== null },
  expiresAt: { type: Date, required: true, expires: 0 },
});

export type MovieCacheRecord = InferSchemaType<typeof schema>;
const MovieCache: Model<MovieCacheRecord> = models.MovieCache ?? model("MovieCache", schema);
export default MovieCache;
