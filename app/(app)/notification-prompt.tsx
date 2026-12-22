"use client";

import { useEffect, useState } from "react";
import { currentSubscription, enablePush, pushSupported } from "@/lib/push-client";
import { saveSubscription } from "@/lib/push-actions";

const DISMISSED = "notification-prompt-dismissed";

/** Asks once, per browser, whether to turn notifications on. */
export function NotificationPrompt({ publicKey }: { publicKey: string }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    (async () => {
      if (!pushSupported()) return;
      // Already on: link the browser to whoever is signed in now.
      const sub = await currentSubscription();
      if (sub && Notification.permission === "granted") await saveSubscription(sub.toJSON());
      else if (Notification.permission === "default" && !localStorage.getItem(DISMISSED)) setShow(true);
    })().catch(console.error);
  }, []);

  if (!show) return null;

  function dismiss() {
    localStorage.setItem(DISMISSED, "1");
    setShow(false);
  }

  return (
    <div
      role="dialog"
      aria-labelledby="notify-title"
      className="fixed inset-x-4 bottom-20 z-40 space-y-3 rounded-2xl border border-black/10 bg-white p-4 text-sm shadow-xl sm:left-auto sm:w-96 lg:bottom-4"
    >
      <h2 id="notify-title" className="font-semibold">
        Turn on notifications?
      </h2>
      <p className="text-zinc-600">Get a notification on this device when someone assigns, mentions or updates your tasks, and at the end of the day.</p>
      {message && (
        <p role="alert" className="text-red-600">
          {message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={dismiss} className="rounded-lg px-4 py-2 hover:bg-black/5">
          Not now
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const result = await enablePush(publicKey);
            setBusy(false);
            if (result === "on") setShow(false);
            else setMessage(result === "blocked" ? "Your browser blocked notifications." : "That didn't work. Try again in Settings.");
          }}
          className="rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {busy ? "Turning on..." : "Turn on"}
        </button>
      </div>
    </div>
  );
}
