import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  sessionId: { type: String, required: true, trim: true },
  chatId: { type: String, default: () => crypto.randomUUID() },
  title: { type: String, required: true, trim: true },
  messages: [{
    messageId: String,
    partsJson: String,
    toolContext: String,
    role: { type: String, required: true, enum: ["user", "assistant", "system", "tool"] },
    content: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  }],
}, { timestamps: true });
schema.index({ sessionId: 1, updatedAt: -1 });
schema.index({ sessionId: 1, chatId: 1 }, { unique: true, partialFilterExpression: { chatId: { $type: "string" } } });
export type ConversationRecord = InferSchemaType<typeof schema>;
const Conversation: Model<ConversationRecord> = models.Conversation ?? model("Conversation", schema);
export default Conversation;


