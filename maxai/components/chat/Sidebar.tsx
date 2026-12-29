"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Clock, MessageSquare, Plus, Search, Trash2, UserRound, X } from "lucide-react";
import { genreOptions } from "../../lib/genres";

export type ChatSummary = { id: string; title: string; updatedAt: string };

type Props = {
  chats: ChatSummary[];
  active: string | null;
  remove: (id: string | null) => Promise<boolean>;
  preferences: string[] | null;
  save: (value: string[]) => Promise<string>;
  more?: () => void;
  select: (chat: ChatSummary | null) => void;
};

type Results = { chats: ChatSummary[]; hasNext: boolean };

function groupChats(chats: ChatSummary[], openedAt: number) {
  const today = new Date(openedAt);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const groups: Record<string, ChatSummary[]> = { Today: [], Yesterday: [], Older: [] };
  for (const chat of chats) {
    const date = new Date(chat.updatedAt);
    const label = date >= today ? "Today" : date >= yesterday ? "Yesterday" : "Older";
    groups[label].push(chat);
  }
  return Object.entries(groups).filter(([, rows]) => rows.length);
}

// Keep the native dialog and its backdrop mounted through the CSS exit.
async function dismiss(dialog: HTMLDialogElement | null) {
  if (!dialog?.open || dialog.dataset.closing) return false;
  dialog.dataset.closing = "true";
  await Promise.allSettled(dialog.getAnimations().map(animation => animation.finished));
  dialog.close();
  delete dialog.dataset.closing;
  return true;
}

export default function Sidebar({ chats, active, select, remove, preferences, save, more }: Props) {
  const drawer = useRef<HTMLDialogElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<ChatSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<Results>({ chats: [], hasNext: false });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const term = search.trim();
  const remote = !!term && preferences !== null;

  function changeSearch(value: string) {
    setSearch(value);
    if (value.trim() === term && page === 1) return;
    setPage(1);
    setResults({ chats: [], hasNext: false });
    setFailed(false);
    setLoading(!!value.trim() && preferences !== null);
  }

  useEffect(() => {
    if (!remote) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ q: term, page: String(page) });
      try {
        const response = await fetch("/api/history?" + params, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
          cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const data: Results = await response.json();
        if (controller.signal.aborted) return;
        setResults(old => ({
          chats: page === 1 ? data.chats : [...old.chats, ...data.chats.filter(item =>
            !old.chats.some(row => row.id === item.id))],
          hasNext: data.hasNext,
        }));
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [remote, term, page]);

  const visible = remote ? results.chats : chats.filter(chat =>
    chat.title.toLowerCase().includes(term.toLowerCase()));
  const [openedAt, setOpenedAt] = useState(0);
  const open = () => {
    setOpenedAt(Date.now());
    drawer.current?.showModal();
  };
  const close = () => dismiss(drawer.current);

  async function navigate(chat: ChatSummary | null) {
    if (await close()) select(chat);
  }

  function ask(chat: ChatSummary | null) {
    setTarget(chat);
    setDeleteError(false);
    confirmation.current?.showModal();
  }

  async function confirmRemoval() {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(false);
    try {
      if (!await remove(target?.id ?? null)) {
        setDeleteError(true);
        return;
      }
      changeSearch("");
      await dismiss(confirmation.current);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <nav className="rail" aria-label="Chat navigation">
        <button className="logo" aria-label="Open sidebar" title="Open sidebar" onClick={open}>
          <Image src="/icon.png" width={38} height={38} alt="" unoptimized />
        </button>
        <button aria-label="New Chat" title="New Chat" onClick={() => select(null)}>
          <Plus size={22} />
        </button>
        <button aria-label="Chat history" title="Chat history" onClick={open}>
          <Clock size={18} />
        </button>
      </nav>
      <dialog className="sidebar-dialog" ref={drawer} aria-label="Chat history"
        onCancel={event => { event.preventDefault(); void close(); }}
        onClose={() => changeSearch("")}
        onClick={event => { if (event.target === drawer.current) close(); }}>
        <nav className="drawer" aria-label="Chats">
          <div className="drawer-brand">
            <Image src="/icon.png" width={42} height={42} alt="" unoptimized />MaxAI
            <button aria-label="Collapse sidebar" onClick={close}><X size={23} /></button>
          </div>
          <label className="drawer-search">
            <Search size={20} />
            <input type="search" aria-label="Search chats" placeholder="Search chats"
              maxLength={100} value={search} onChange={event => changeSearch(event.target.value)} />
          </label>
          <button className="drawer-new" onClick={() => navigate(null)}><Plus size={22} />New chat</button>
          <section className="drawer-history hide-scrollbar" aria-label="Conversations" tabIndex={0}>
            <h2>Chat history</h2>
            {groupChats(visible, openedAt).map(([label, rows]) => (
              <div key={label}>
                <h3>{label}</h3>
                {rows.map(chat => (
                  <div className="history-row" key={chat.id} data-selected={active === chat.id}>
                    <button aria-current={active === chat.id} onClick={() => navigate(chat)}>
                      <MessageSquare size={18} /><span>{chat.title}</span>
                    </button>
                    <button aria-label={"Delete " + chat.title} onClick={() => ask(chat)}>
                      <Trash2 size={17} />
                    </button>
                  </div>
                ))}
              </div>
            ))}
            {loading && <p role="status">Searching…</p>}
            {failed && <p role="alert">Search unavailable. Try again shortly.</p>}
            {!loading && !failed && !visible.length && <p>{term ? "No matching chats" : "No chats yet"}</p>}
            {remote ? results.hasNext && !loading && !failed && (
              <button className="drawer-link" onClick={() => { setLoading(true); setPage(page + 1); }}>Load more</button>
            ) : more && <button className="drawer-link" onClick={more}>Load more</button>}
            {!!chats.length && <button className="drawer-link" onClick={() => ask(null)}>Clear history</button>}
            {preferences && <GenreForm key={preferences.join()} initial={preferences} save={save} />}
          </section>
          <section className="drawer-account" aria-label="Account">
            <div><UserRound size={23} />Account</div>
            <button disabled>Log in</button>
            <button disabled>Sign up</button>
          </section>
        </nav>
      </dialog>
      <dialog ref={confirmation} className="drawer-confirm" aria-labelledby="confirm-title"
        aria-describedby="confirm-description" onCancel={event => {
          event.preventDefault();
          if (!deleting) void dismiss(confirmation.current);
        }}>
        <h2 id="confirm-title">{target ? "Delete chat?" : "Clear history?"}</h2>
        <p id="confirm-description">{target ? "Delete “" + target.title + "”?" : "Delete all chats from this session?"} This cannot be undone.</p>
        {deleteError && <p role="alert">Could not delete. Please try again.</p>}
        <div>
          <button disabled={deleting} onClick={() => dismiss(confirmation.current)}>Cancel</button>
          <button disabled={deleting} onClick={confirmRemoval}>{deleting ? "Deleting…" : target ? "Delete" : "Clear history"}</button>
        </div>
      </dialog>
    </>
  );
}

function GenreForm({ initial, save }: { initial: string[]; save: Props["save"] }) {
  const [feedback, setFeedback] = useState("");
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="genres">
      <button className="genre-toggle" aria-expanded={expanded} aria-controls="genre-options"
        onClick={() => setExpanded(!expanded)}>Favorite movie genres</button>
      <div className="genre-options" id="genre-options" inert={!expanded}>
        <form onSubmit={async event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          setFeedback(await save(data.getAll("genres").map(String)));
        }}>
          <p>Choose up to 8</p>
          {genreOptions.map(genre => (
            <label key={genre}>
              <input type="checkbox" name="genres" value={genre} defaultChecked={initial.includes(genre)} />
              {genre}
            </label>
          ))}
          <button type="submit">Save preferences</button>
          <small role="status">{feedback}</small>
        </form>
      </div>
    </div>
  );
}




