"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Chat, useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { chatTitle } from "@/lib/chatTitle";
import Sidebar, { type ChatSummary } from "@/components/chat/Sidebar";
import ThemeToggle from "@/components/chat/ThemeToggle";
import WelcomeScreen from "@/components/chat/WelcomeScreen";
import ChatInput from "@/components/chat/ChatInput";
import ChatMessage from "@/components/chat/ChatMessage";

type Thread = ChatSummary & { session?: Chat<UIMessage> };
type HistoryPage = { chats: Thread[]; favoriteGenres: string[]; hasNext: boolean };

function newChat(saved: boolean, id?: string, messages?: UIMessage[]) {
  return new Chat<UIMessage>({
    id, messages,
    transport: new DefaultChatTransport({
      prepareSendMessagesRequest: ({ id, messages }) => ({
        body: { id, messages: saved ? messages.slice(-1) : messages },
      }),
    }),
  });
}

async function historyRequest<T>(path = "", method = "GET", data?: object): Promise<T> {
  const response = await fetch("/api/history" + path, {
    method, cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error("History unavailable");
  return response.json();
}

async function loadChat(id: string) {
  const data = await historyRequest<{ messages: UIMessage[] }>("?id=" + encodeURIComponent(id));
  return newChat(true, id, data.messages);
}

export default function Home() {
  const [chats, setChats] = useState<Thread[]>([]);
  const [session, setSession] = useState(() => newChat(false));
  const [viewKey, setViewKey] = useState(0);
  const [draft, setDraft] = useState("");
  const [dark, setDark] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [genres, setGenres] = useState<string[] | null>(null);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const chat = chats.find(item => item.id === session.id);
  const { messages, status, error, sendMessage, stop } = useChat({ chat: session });
  const busy = status === "submitted" || status === "streaming";
  const saved = genres !== null;

  useEffect(() => {
    let active = true;
    async function restore() {
      try {
        const data = await historyRequest<HistoryPage>();
        const first = data.chats[0];
        const current = first ? await loadChat(first.id) : newChat(true);
        if (!active) return;
        if (first) first.session = current;
        setSession(current);
        setChats(data.chats);
        setGenres(data.favoriteGenres);
        setPage(data.hasNext ? 2 : 0);
      } catch {
        if (active) setNotice("History unavailable. Chats may clear on refresh.");
      } finally {
        if (active) setLoading(false);
      }
    }
    // Avoid issuing duplicate session cookies during development effect replay.
    const timer = setTimeout(restore, 0);
    return () => { active = false; clearTimeout(timer); };
  }, []);

  async function more() {
    if (!page || loading) return;
    setLoading(true);
    try {
      const data = await historyRequest<HistoryPage>("?page=" + page);
      setChats(old => [...old, ...data.chats.filter(next => !old.some(c => c.id === next.id))]);
      setPage(data.hasNext ? page + 1 : 0);
    } catch { setNotice("Could not load older chats."); }
    finally { setLoading(false); }
  }

  async function select(summary: ChatSummary | null) {
    const id = summary?.id;
    if (loading || session.id === id) return;
    if (busy) void stop();
    const next = chats.find(item => item.id === id);
    setLoading(true);
    try {
      const current = next?.session ?? (id ? await loadChat(id) : newChat(saved));
      if (summary && !next) {
        setChats(old => [...old, summary].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      }
      setSession(current);
      setViewKey(key => key + 1);
      setStopped(false);
      setDraft("");
      if (saved) setNotice("");
      requestAnimationFrame(() => input.current?.focus());
    } catch { setNotice("Could not open that chat."); }
    finally { setLoading(false); }
  }

  async function remove(id: string | null) {
    if (loading) return false;
    const current = !id || session.id === id;
    if (current && busy) void stop();
    setLoading(true);
    try {
      if (saved) await historyRequest("", "DELETE", id ? { id } : { reset: true });
      setChats(old => id ? old.filter(item => item.id !== id) : []);
      if (!id) setPage(0);
      if (current) {
        setSession(newChat(saved));
        setViewKey(key => key + 1);
        setDraft("");
        setStopped(false);
      }
      return true;
    } catch { return false; }
    finally { setLoading(false); }
  }

  async function save(favoriteGenres: string[]) {
    if (favoriteGenres.length > 8) return "Choose up to eight genres.";
    try {
      await historyRequest("", "PATCH", { favoriteGenres });
      setGenres(favoriteGenres);
      return "Saved";
    } catch { return "Could not save preferences."; }
  }

  function send() {
    if (!draft.trim() || busy || loading) return;
    const thread = { id: session.id, title: chat?.title ?? chatTitle(draft), session, updatedAt: new Date().toISOString() };
    setChats([thread, ...chats.filter(item => item.id !== thread.id)]);
    setStopped(false);
    setDraft("");
    input.current?.focus();
    void sendMessage({ text: draft }).catch(() => setNotice("Could not send this message."));
  }

  const progress = error ? error.message
    : stopped ? "Generation stopped"
    : status === "submitted" ? "Thinking…"
    : status === "streaming" ? "Generating…"
    : status === "ready" && messages.at(-1)?.role === "assistant" ? "MaxAI can make mistakes."
    : null;

  return (
    <div className="shell" data-dark={dark}>
      <Sidebar chats={chats} active={chat?.id ?? null} select={select} remove={remove}
        preferences={genres} save={save} more={page ? more : undefined} />
      <main>
        <header>
          <span className="header-brand">
            <Image src="/icon.png" width={36} height={36} alt="" unoptimized />
            MaxAI
          </span>
          <ThemeToggle dark={dark} toggle={() => setDark(!dark)} />
        </header>
        <div key={viewKey} className={chat ? "content conversation" : "content"}>
          {chat ? (
            <section className="messages hide-scrollbar" tabIndex={0} aria-label="Messages" aria-live="polite"
              ref={node => { if (node) node.scrollTop = node.scrollHeight; }}>
              {messages.map(message =>
                <ChatMessage key={message.id} message={message} pending={busy && message === messages.at(-1)} />)}
              {progress && <p className="progress" role={error ? "alert" : "status"}>{progress}</p>}
            </section>
          ) : <h1>How can I help you today?</h1>}
          <ChatInput input={input} draft={draft} change={setDraft} send={send} loading={loading}
            stop={busy ? () => { setStopped(true); void stop(); } : undefined} />
          {!chat && <WelcomeScreen choose={prompt => {
            setDraft(prompt);
            input.current?.focus();
          }} />}
        </div>
        <footer role="status">{loading ? "Loading history…" : notice}</footer>
      </main>
    </div>
  );
}
