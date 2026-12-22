"use client";

import { useEffect, useState } from "react";
import { currentSubscription, disablePush, enablePush, pushSupported } from "@/lib/push-client";
import { sendTestNotification } from "@/lib/push-actions";

type State = "loading" | "unsupported" | "blocked" | "off" | "on";

export function NotificationSettings({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    (async () => {
      if (!pushSupported()) return setState("unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      const sub = await currentSubscription();
      setState(sub && Notification.permission === "granted" ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(undefined);
    try {
      await action();
    } catch {
      setMessage("That didn't work. Try again.");
    }
    setBusy(false);
  }

  const toggle = () =>
    run(async () => {
      if (state === "on") {
        await disablePush();
        return setState("off");
      }
      const result = await enablePush(publicKey);
      if (result === "failed") setMessage("Notifications weren't turned on. Try again.");
      else setState(result);
    });

  const text: Record<State, string> = {
    loading: "Checking this device...",
    unsupported: "This browser can't show notifications. On an iPhone, add the app to your Home Screen first.",
    blocked: "Blocked. Allow notifications for this site using the icon next to the address bar, then reload.",
    off: "Off on this device.",
    on: "On for this device.",
  };

  return (
    <section className="space-y-3 rounded-2xl border border-black/10 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-medium">Google / browser notifications</h2>
          <p className="text-sm text-zinc-500">{text[state]}</p>
        </div>
        {(state === "on" || state === "off") && (
          <button
            type="button"
            role="switch"
            aria-checked={state === "on"}
            aria-label="Notifications on this device"
            disabled={busy}
            onClick={toggle}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60 ${state === "on" ? "bg-indigo-600" : "bg-black/20"}`}
          >
            <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${state === "on" ? "translate-x-5" : ""}`} />
          </button>
        )}
      </div>
      {state === "on" && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const sent = await sendTestNotification();
              setMessage(sent ? "Test sent." : "The test couldn't be sent. Turn notifications off and on again.");
            })
          }
          className="rounded-lg border border-black/15 px-3 py-1.5 text-sm hover:bg-black/5 disabled:opacity-60"
        >
          Send a test notification
        </button>
      )}
      {message && (
        <p role="status" className="text-sm text-zinc-600">
          {message}
        </p>
      )}
      <p className="text-xs text-zinc-500">
        Turn this on separately on each laptop or phone you use. When someone else assigns you a task you also get an email.
      </p>
    </section>
  );
}
