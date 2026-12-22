import "server-only";
import webpush from "web-push";
import { query } from "./db";
import { shortDay } from "./dates";
import { sendMail } from "./mail";

// Browser push ("Google notifications" in Chrome) and email for newly assigned tasks.

const appUrl = () => process.env.APP_URL || "https://tasks.th.com.ge";

/**
 * The key pair that identifies this app to the browsers' push services. It's made on
 * first use and kept in the database, so there is nothing to configure.
 */
export async function vapidKeys() {
  const read = () => query<{ value: string }>("SELECT value FROM app_settings WHERE key = 'vapid'");
  let [row] = await read();
  if (!row) {
    await query("INSERT INTO app_settings (key, value) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING", [
      JSON.stringify(webpush.generateVAPIDKeys()),
    ]);
    [row] = await read();
  }
  return JSON.parse(row.value) as { publicKey: string; privateKey: string };
}

type Message = { title: string; body: string; url: string };

/** Sends to every device the users have enabled, and forgets devices that are gone. */
export async function sendPush(userIds: number[], message: Message) {
  const devices = await query<{ endpoint: string; p256dh: string; auth: string }>(
    "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ANY($1::int[])",
    [userIds],
  );
  if (!devices.length) return 0;
  const keys = await vapidKeys();
  const results = await Promise.all(
    devices.map(async (d) => {
      try {
        await webpush.sendNotification(
          { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
          JSON.stringify(message),
          { vapidDetails: { subject: "mailto:info@th.com.ge", ...keys }, timeout: 10_000 },
        );
        return true;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await query("DELETE FROM push_subscriptions WHERE endpoint = $1", [d.endpoint]);
        } else console.error("Push failed", status, e);
        return false;
      }
    }),
  );
  return results.filter(Boolean).length;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Tells people they were given a task. Failures are logged; the task is saved either way. */
export async function notifyAssigned(
  userIds: number[],
  by: string,
  task: { title: string; description: string; day: string },
) {
  if (!userIds.length) return;
  const who = by.split("@")[0];
  const url = `${appUrl()}/tasks`;
  const people = await query<{ username: string }>(
    "SELECT username FROM users WHERE id = ANY($1::int[]) AND email_notifications",
    [userIds],
  );
  const results = await Promise.allSettled([
    sendPush(userIds, {
      title: `${who} assigned you a task`,
      body: `${task.title} · due ${shortDay(task.day)}`,
      url: "/tasks",
    }),
    ...people.map((p) =>
      sendMail({
        to: p.username,
        subject: `New task from ${who}: ${task.title.replace(/\s+/g, " ")}`,
        html: `<p>Hi,</p>
<p>${escapeHtml(who)} assigned you a task, due <strong>${task.day}</strong>:</p>
<p><strong>${escapeHtml(task.title)}</strong></p>
${task.description ? `<p style="white-space:pre-wrap">${escapeHtml(task.description)}</p>` : ""}
<p><a href="${url}">Open your tasks</a></p>`,
      }),
    ),
  ]);
  for (const r of results) if (r.status === "rejected") console.error("Notification failed", r.reason);
}
