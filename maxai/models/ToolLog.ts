import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  sessionId: { type: String, required: true, trim: true },
  toolName: { type: String, required: true, trim: true },
  status: { type: String, required: true, enum: ["success", "error", "timeout"] },
  duration: { type: Number, required: true, min: 0 },
  createdAt: { type: Date, required: true, default: Date.now },
});
schema.index({ sessionId: 1, createdAt: -1 });
export type ToolLogRecord = InferSchemaType<typeof schema>;
const ToolLog: Model<ToolLogRecord> = models.ToolLog ?? model("ToolLog", schema);
export default ToolLog;
