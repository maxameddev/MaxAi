export function chatTitle(message: string) {
  const text = message.trim().replace(/\s+/g, " ");
  const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const limit = 10;
  const suffix = "...";
  const prefix: string[] = [];
  for (const { segment } of characters.segment(text)) {
    if (prefix.length === limit) {
      return prefix.slice(0, limit - suffix.length).join("") + suffix;
    }
    prefix.push(segment);
  }
  return text || "New Chat";
}


