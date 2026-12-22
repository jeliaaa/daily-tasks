"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { markAllRead, markRead, markSeen } from "@/lib/inbox-actions";
import { INBOX_CHANGED } from "../unread-badge";

export type InboxItem = {
  id: number;
  type: string;
  groupId: string | null;
  title: string;
  body: string;
  when: string;
  seen: boolean;
  read: boolean;
  delivery: string;
};

const changed = () => window.dispatchEvent(new Event(INBOX_CHANGED));

export function Inbox({ items }: { items: InboxItem[] }) {
  const router = useRouter();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [pending, startTransition] = useTransition();
  // Keeps the "new" markers of this visit after they've been saved as seen.
  const [fresh] = useState(() => new Set(items.filter((i) => !i.seen).map((i) => i.id)));

  // Being on screen is what "seen" means.
  useEffect(() => {
    const unseen = items.filter((i) => !i.seen).map((i) => i.id);
    if (unseen.length) markSeen(unseen).catch(console.error);
  }, [items]);

  function open(item: InboxItem) {
    startTransition(async () => {
      if (!item.read) {
        await markRead([item.id]);
        changed();
      }
      if (item.groupId) router.push(`/tasks/${item.groupId}`);
    });
  }

  const shown = unreadOnly ? items.filter((i) => !i.read) : items;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
          Unread only
        </label>
        <button
          type="button"
          disabled={pending || items.every((i) => i.read)}
          onClick={() =>
            startTransition(async () => {
              await markAllRead();
              changed();
            })
          }
          className="rounded px-2 py-1 text-indigo-700 hover:bg-black/5 disabled:opacity-50"
        >
          Mark all as read
        </button>
      </div>
      {shown.length === 0 && (
        <p className="rounded-2xl border border-black/10 px-3 py-10 text-center text-sm text-zinc-500">Nothing here.</p>
      )}
      <ul className="space-y-2">
        {shown.map((i) => (
          <li key={i.id}>
            <button
              type="button"
              onClick={() => open(i)}
              className={`block w-full rounded-xl border p-3 text-left text-sm shadow-sm hover:bg-indigo-50/60 ${
                i.read ? "border-black/10 bg-white" : "border-indigo-300 bg-indigo-50"
              }`}
            >
              <span className="flex items-start justify-between gap-2">
                <span className={`break-words ${i.read ? "" : "font-semibold"}`}>{i.title}</span>
                {fresh.has(i.id) && <span className="shrink-0 rounded-full bg-indigo-600 px-2 text-xs text-white">New</span>}
              </span>
              <span className="mt-0.5 block whitespace-pre-wrap break-words text-zinc-600">{i.body}</span>
              <span className="mt-1 block text-xs text-zinc-500">
                {i.when} · {i.read ? "Read" : "Unread"}
                {i.delivery && ` · ${i.delivery}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
