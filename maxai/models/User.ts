import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, trim: true, lowercase: true, unique: true, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  age: { type: Number, required: true, min: 0, max: 130, validate: Number.isInteger },
  favoriteGenre: { type: String, required: true, trim: true },
});

export type UserRecord = InferSchemaType<typeof schema>;
const User: Model<UserRecord> = models.User ?? model("User", schema);
export default User;
