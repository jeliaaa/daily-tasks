import { query } from "@/lib/db";
import { todayStr } from "@/lib/dates";
import { deliverPending } from "@/lib/notify";
import { buildSummary, queueDailySummaries } from "@/lib/summary";

export const maxDuration = 300;

// Called by Vercel Cron (see vercel.json) every day at 14:00 UTC, which is 18:00 in
// Tbilisi. On the free plan Vercel may start it any time up to 18:59.
// Add ?dry=1 to see the summaries without sending anything.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const day = todayStr();
  if (new URL(req.url).searchParams.get("dry") === "1") {
    const users = await query<{ id: number; username: string }>("SELECT id, username FROM users ORDER BY id");
    const summaries = await Promise.all(users.map(async (u) => ({ to: u.username, ...(await buildSummary(u.id, day)) })));
    return Response.json({ day, summaries });
  }
  const queued = await queueDailySummaries(day);
  const delivery = await deliverPending();
  return Response.json({ day, queued, ...delivery });
}
