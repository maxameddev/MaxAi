import { createOpenRouter } from "@openrouter/ai-sdk-provider";

export function getChatModel() {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;

  const openrouter = createOpenRouter({ apiKey });
  return openrouter.chat(process.env.OPENROUTER_MODEL?.trim() || "openai/gpt-4o-mini");
}
