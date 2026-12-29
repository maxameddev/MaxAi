import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  sessionId: { type: String, required: true, trim: true, unique: true },
  favoriteGenres: [{ type: String, required: true, trim: true }],
});

export type PreferenceRecord = InferSchemaType<typeof schema>;
const Preference: Model<PreferenceRecord> = models.Preference ?? model("Preference", schema);
export default Preference;
