"use client";

import { ArrowUp, Plus, Square } from "lucide-react";
import { useLayoutEffect, type RefObject } from "react";
import styles from "./ChatInput.module.css";

type Props = {
  input: RefObject<HTMLTextAreaElement | null>;
  draft: string;
  change: (value: string) => void;
  send: () => void;
  loading?: boolean;
  stop?: () => void;
};

export default function ChatInput({ input, draft, change, send, stop, loading }: Props) {
  useLayoutEffect(() => {
    const field = input.current;
    if (!field || CSS.supports("field-sizing", "content")) return;

    // Older browsers need an explicit height for wrapped text and preset prompts.
    const resize = () => {
      field.style.setProperty("height", "auto");
      field.style.setProperty("height", field.scrollHeight + "px");
    }

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(field);
    return () => observer.disconnect();
  }, [draft, input]);

  return (
    <form className={styles.composer} onSubmit={event => {
      event.preventDefault();
      send();
    }}>
      <button type="button" disabled className={styles.attach}
        aria-label="Attachments unavailable" title="Attachments unavailable">
        <Plus size={21} />
      </button>
      <span className={styles.divider} aria-hidden="true" />
      <textarea
        ref={input}
        rows={1} maxLength={8000}
        aria-label="Message MaxAI"
        placeholder="Message MaxAI..."
        value={draft}
        onChange={event => change(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
          }
        }}
      />
      {stop ? (
        <button type="button" className={styles.send} onClick={stop}
          aria-label="Stop generation" title="Stop generation">
          <Square size={16} fill="currentColor" />
        </button>
      ) : (
        <button type="submit" className={styles.send} aria-label="Send message" disabled={loading || !draft.trim()}>
          <ArrowUp size={21} />
        </button>
      )}
    </form>
  );
}




