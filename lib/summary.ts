import "server-only";
import { query } from "./db";
import { shiftDay, shortDay, todayStr } from "./dates";
import { statusLabel } from "./tasks";

// The end-of-day report: what you finished today and what is left for tomorrow.

type Row = { title: string; day: string; done: boolean; progress: number; status: string; priority: number };

export async function buildSummary(userId: number, today = todayStr()) {
  const rows = await query<Row>(
    `SELECT title, day, done, progress, status, priority FROM tasks
     WHERE user_id = $1 AND (NOT done OR (done_at AT TIME ZONE 'Asia/Tbilisi')::date = $2::date)
     ORDER BY day, priority DESC, id`,
    [userId, today],
  );
  const done = rows.filter((r) => r.done);
  const open = rows.filter((r) => !r.done);
  const tomorrow = shiftDay(today, 1);
  const due = (day: string) =>
    day < today ? "OVERDUE" : day === today ? "due today" : day === tomorrow ? "due tomorrow" : `due ${shortDay(day)}`;
  const total = done.length + open.length;
  const percent = total ? Math.round((done.length * 100 + open.reduce((a, r) => a + r.progress, 0)) / total) : 0;

  const lines = [
    `Progress: ${done.length} finished, ${open.length} still open${total ? ` (${percent}% overall)` : ""}.`,
    "",
    `DONE TODAY (${done.length})`,
    ...(done.length ? done.map((r) => `✓ ${r.title}`) : ["Nothing was marked as done today."]),
    "",
    `LEFT FOR TOMORROW (${open.length})`,
    ...(open.length
      ? open.map((r) => `○ ${r.title}: ${r.progress}%, ${statusLabel(r.status)}, ${due(r.day)}`)
      : ["Nothing left. All clear."]),
  ];
  return { title: `Your day, ${shortDay(today)}: ${done.length} done, ${open.length} left`, body: lines.join("\n") };
}

/**
 * Queues today's summary for everyone who hasn't had it yet, so running twice (a retry,
 * or a second scheduler) never sends it twice.
 */
export async function queueDailySummaries(today = todayStr()) {
  const users = await query<{ id: number }>("SELECT id FROM users ORDER BY id");
  let queued = 0;
  for (const u of users) {
    const s = await buildSummary(u.id, today);
    const rows = await query(
      `WITH claim AS (
         INSERT INTO daily_summaries (user_id, day) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING user_id
       )
       INSERT INTO notifications (user_id, type, title, body, push_state, email_state)
       SELECT u.id, 'summary', $3, $4, 'pending', CASE WHEN u.email_notifications THEN 'pending' ELSE 'none' END
       FROM claim JOIN users u ON u.id = claim.user_id
       RETURNING id`,
      [u.id, today, s.title, s.body],
    );
    queued += rows.length;
  }
  return queued;
}
