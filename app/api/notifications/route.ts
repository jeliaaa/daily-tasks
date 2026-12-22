import { getUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { deliverLater } from "@/lib/events";

/** Unread count for the badge. Open tabs poll this, which also retries stuck deliveries. */
export async function GET() {
  const user = await getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const [row] = await query<{ unread: number }>(
    "SELECT count(*)::int AS unread FROM notifications WHERE user_id = $1 AND read_at IS NULL",
    [user.id],
  );
  deliverLater();
  return Response.json(row, { headers: { "Cache-Control": "no-store" } });
}
