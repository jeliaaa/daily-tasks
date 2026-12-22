"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

// One poller shared by every badge on the page.
const POLL_MS = 30_000;
export const INBOX_CHANGED = "inbox-changed";

let count = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

async function refresh() {
  if (document.visibilityState !== "visible") return;
  const res = await fetch("/api/notifications", { cache: "no-store" }).catch(() => null);
  if (!res?.ok) return;
  count = ((await res.json()) as { unread: number }).unread;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    timer = setInterval(refresh, POLL_MS);
    window.addEventListener(INBOX_CHANGED, refresh);
    document.addEventListener("visibilitychange", refresh);
    navigator.serviceWorker?.addEventListener("message", refresh);
    refresh();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearInterval(timer);
    timer = undefined;
    window.removeEventListener(INBOX_CHANGED, refresh);
    document.removeEventListener("visibilitychange", refresh);
    navigator.serviceWorker?.removeEventListener("message", refresh);
  };
}

export function useUnread() {
  return useSyncExternalStore(
    subscribe,
    () => count,
    () => 0,
  );
}

export function UnreadBadge({ className = "" }: { className?: string }) {
  const unread = useUnread();
  if (!unread) return null;
  return (
    <span
      aria-label={`${unread} unread`}
      className={`min-w-5 rounded-full bg-red-600 px-1.5 text-center text-xs font-semibold leading-5 text-white ${className}`}
    >
      {unread > 99 ? "99+" : unread}
    </span>
  );
}

/** Reloads the current page's data when something new arrives. */
export function LiveRefresh() {
  const unread = useUnread();
  const router = useRouter();
  const last = useRef(unread);
  useEffect(() => {
    if (unread > last.current) router.refresh();
    last.current = unread;
  }, [unread, router]);
  return null;
}
