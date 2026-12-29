import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  movieId: { type: Schema.Types.ObjectId, ref: "Movie", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  rating: { type: Number, required: true, min: 0, max: 10 },
  comment: { type: String, required: true, trim: true },
  date: { type: Date, required: true, default: Date.now },
});
schema.index({ movieId: 1, userId: 1 }, { unique: true });
export type ReviewRecord = InferSchemaType<typeof schema>;
const Review: Model<ReviewRecord> = models.Review ?? model("Review", schema);
export default Review;
