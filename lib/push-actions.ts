"use server";

import { cookies } from "next/headers";
import { requireUser, SESSION_COOKIE } from "./auth";
import { query } from "./db";
import { sendMail } from "./mail";
import { sendPush } from "./notify";
import { buildSummary } from "./summary";

// The server posts to whatever address is saved, so only real push services are accepted.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.push\.apple\.com|[\w.-]+\.notify\.windows\.com)$/;

/** Remembers this browser. It's forgotten again when the user logs out. */
export async function saveSubscription(sub: { endpoint?: string; keys?: Record<string, string> }) {
  const user = await requireUser();
  const endpoint = String(sub?.endpoint ?? "");
  const { p256dh, auth } = sub?.keys ?? {};
  const url = URL.canParse(endpoint) ? new URL(endpoint) : null;
  if (url?.protocol !== "https:" || !PUSH_HOSTS.test(url.hostname) || !p256dh || !auth) return false;
  await query(
    `INSERT INTO push_subscriptions (endpoint, user_id, session_token, p256dh, auth) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = $2, session_token = $3, p256dh = $4, auth = $5`,
    [endpoint, user.id, (await cookies()).get(SESSION_COOKIE)!.value, String(p256dh), String(auth)],
  );
  return true;
}

export async function removeSubscription(endpoint: string) {
  const user = await requireUser();
  await query("DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2", [String(endpoint), user.id]);
}

/** Sends a sample to every device of the current user. Returns how many accepted it. */
export async function sendTestNotification() {
  const user = await requireUser();
  return (await sendPush(user.id, { title: "Daily Tasks", body: "Notifications are working.", url: "/settings" })).sent;
}

export async function setEmailNotifications(on: boolean) {
  const user = await requireUser();
  await query("UPDATE users SET email_notifications = $2 WHERE id = $1", [user.id, !!on]);
}

/** Emails a sample to the current user's own address. */
export async function sendTestEmail() {
  const user = await requireUser();
  try {
    await sendMail({ to: user.username, subject: "Daily Tasks test email", html: "<p>Email notifications are working.</p>" });
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}

/** Emails the current user what tonight's 6PM summary would say right now. */
export async function sendSummaryNow() {
  const user = await requireUser();
  const s = await buildSummary(user.id);
  try {
    await sendMail({
      to: user.username,
      subject: s.title,
      html: `<pre style="font-family:sans-serif;white-space:pre-wrap">${s.body.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`,
    });
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}
