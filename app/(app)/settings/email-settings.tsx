"use client";

import { useState } from "react";
import { sendTestEmail, setEmailNotifications } from "@/lib/push-actions";

export function EmailSettings({ email, enabled }: { email: string; enabled: boolean }) {
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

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

  return (
    <section className="space-y-3 rounded-2xl border border-black/10 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-medium">Email notifications</h2>
          <p className="break-words text-sm text-zinc-500">
            {on ? `New assignments are emailed to ${email}.` : "Off. You won't get an email when you're assigned a task."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Email notifications"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await setEmailNotifications(!on);
              setOn(!on);
            })
          }
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60 ${on ? "bg-indigo-600" : "bg-black/20"}`}
        >
          <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`} />
        </button>
      </div>
      {on && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(async () => {
              setMessage((await sendTestEmail()) ? `Test email sent to ${email}.` : "The test email couldn't be sent.");
            })
          }
          className="rounded-lg border border-black/15 px-3 py-1.5 text-sm hover:bg-black/5 disabled:opacity-60"
        >
          Send a test email
        </button>
      )}
      {message && (
        <p role="status" className="text-sm text-zinc-600">
          {message}
        </p>
      )}
    </section>
  );
}
