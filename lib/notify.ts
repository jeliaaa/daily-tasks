import "server-only";
import webpush from "web-push";
import { query } from "./db";
import { sendMail } from "./mail";

// Every notification is a row first. Email and browser push are then delivered from that
// row and retried until they go through, so a mail server hiccup doesn't lose one.
//
//   notified  email_state / push_state = 'sent'
//   seen      the user has had it on screen in their inbox   (seen_at)
//   read      the user opened it or its task                 (read_at)

const MAX_ATTEMPTS = 5;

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

/** Sends to every device the user has enabled, and forgets devices that are gone. */
export async function sendPush(userId: number, message: Message) {
  const devices = await query<{ endpoint: string; p256dh: string; auth: string }>(
    "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1",
    [userId],
  );
  let sent = 0;
  let failed = 0;
  if (!devices.length) return { sent, failed };
  const keys = await vapidKeys();
  await Promise.all(
    devices.map(async (d) => {
      try {
        await webpush.sendNotification(
          { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
          JSON.stringify(message),
          { vapidDetails: { subject: "mailto:info@th.com.ge", ...keys }, timeout: 10_000 },
        );
        sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await query("DELETE FROM push_subscriptions WHERE endpoint = $1", [d.endpoint]);
        } else {
          failed++;
          console.error("Push failed", status, e);
        }
      }
    }),
  );
  return { sent, failed };
}

export type NewNotification = {
  actorId: number | null;
  type: string;
  groupId: string | null;
  title: string;
  body: string;
  /** Loud ones also go out by push and email; quiet ones only appear in the inbox. */
  loud: boolean;
};

/** Puts a notification in each recipient's inbox. The person who acted is left out. */
export async function notify(userIds: number[], n: NewNotification) {
  const recipients = [...new Set(userIds)].filter((id) => id !== n.actorId);
  if (!recipients.length) return;
  // Dragging a progress slider shouldn't fill the inbox: update the unread one instead.
  if (n.type === "progress") {
    const updated = await query<{ user_id: number }>(
      `UPDATE notifications SET title = $1, body = $2, created_at = now(), seen_at = NULL
       WHERE type = 'progress' AND group_id = $3 AND actor_id = $4 AND read_at IS NULL AND user_id = ANY($5::int[])
       RETURNING user_id`,
      [n.title, n.body, n.groupId, n.actorId, recipients],
    );
    const done = new Set(updated.map((u) => u.user_id));
    if (done.size === recipients.length) return;
    recipients.splice(0, recipients.length, ...recipients.filter((id) => !done.has(id)));
  }
  await query(
    `INSERT INTO notifications (user_id, actor_id, type, group_id, title, body, push_state, email_state)
     SELECT u.id, $2, $3, $4::uuid, $5, $6,
       CASE WHEN $7::boolean THEN 'pending' ELSE 'none' END,
       CASE WHEN $7::boolean AND u.email_notifications THEN 'pending' ELSE 'none' END
     FROM users u WHERE u.id = ANY($1::int[])`,
    [recipients, n.actorId, n.type, n.groupId, n.title, n.body, n.loud],
  );
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

type Pending = {
  id: number;
  user_id: number;
  username: string;
  type: string;
  group_id: string | null;
  title: string;
  body: string;
  push_state: string;
  email_state: string;
  attempts: number;
};

async function deliver(n: Pending) {
  const path = n.group_id ? `/tasks/${n.group_id}` : "/notifications";
  let { push_state: push, email_state: email } = n;
  const errors: string[] = [];

  if (push === "pending") {
    try {
      const { sent, failed } = await sendPush(n.user_id, { title: n.title, body: n.body.slice(0, 500), url: path });
      if (sent) push = "sent";
      else if (!failed) push = "none"; // no device has notifications on
      else errors.push("push service refused");
    } catch (e) {
      errors.push(`push: ${String(e)}`);
    }
  }
  if (email === "pending") {
    try {
      await sendMail({
        to: n.username,
        subject: n.title.replace(/\s+/g, " ").slice(0, 200),
        html: `<p><strong>${escapeHtml(n.title)}</strong></p>
<p style="white-space:pre-wrap">${escapeHtml(n.body)}</p>
<p><a href="${appUrl()}${path}">Open in Daily Tasks</a></p>`,
      });
      email = "sent";
    } catch (e) {
      errors.push(`email: ${String(e)}`);
    }
  }

  const giveUp = n.attempts >= MAX_ATTEMPTS;
  if (giveUp && push === "pending") push = "failed";
  if (giveUp && email === "pending") email = "failed";
  const waiting = push === "pending" || email === "pending";
  if (errors.length) console.error("Notification", n.id, errors.join("; "));
  await query(
    `UPDATE notifications SET push_state = $2, email_state = $3, last_error = $4,
       notified_at = CASE WHEN $2 = 'sent' OR $3 = 'sent' THEN COALESCE(notified_at, now()) END,
       locked_until = CASE WHEN $5::boolean THEN now() + make_interval(mins => attempts) END
     WHERE id = $1`,
    [n.id, push, email, errors.join("; ").slice(0, 500) || null, waiting],
  );
  return !errors.length;
}

/**
 * Sends whatever is waiting. Safe to call from several places at once: each row is
 * claimed before it is sent. Returns how many went out and how many will be retried.
 */
export async function deliverPending() {
  let ok = 0;
  let failed = 0;
  for (let batch = 0; batch < 8; batch++) {
    const rows = await query<Pending>(
      `UPDATE notifications n SET locked_until = now() + interval '5 minutes', attempts = n.attempts + 1
       FROM users u
       WHERE u.id = n.user_id AND n.id IN (
         SELECT id FROM notifications
         WHERE (push_state = 'pending' OR email_state = 'pending')
           AND (locked_until IS NULL OR locked_until < now())
         ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED
       )
       RETURNING n.id, n.user_id, u.username, n.type, n.group_id, n.title, n.body, n.push_state, n.email_state, n.attempts`,
    );
    if (!rows.length) break;
    // One at a time: mail servers throttle bursts.
    for (const row of rows) {
      if (await deliver(row)) ok++;
      else failed++;
    }
  }
  return { ok, failed };
}
