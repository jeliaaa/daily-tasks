import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { timeLabel } from "@/lib/dates";
import { Inbox, type InboxItem } from "./inbox";

type Row = {
  id: number;
  type: string;
  group_id: string | null;
  title: string;
  body: string;
  created_at: Date;
  seen_at: Date | null;
  read_at: Date | null;
  push_state: string;
  email_state: string;
};

function delivery(r: Row) {
  const sent = [r.push_state === "sent" && "push", r.email_state === "sent" && "email"].filter(Boolean);
  if (sent.length) return `Sent by ${sent.join(" and ")}`;
  if (r.push_state === "pending" || r.email_state === "pending") return "Sending";
  return r.push_state === "failed" || r.email_state === "failed" ? "Delivery failed" : "";
}

export default async function NotificationsPage() {
  const user = await requireUser();
  const rows = await query<Row>(
    `SELECT id, type, group_id, title, body, created_at, seen_at, read_at, push_state, email_state
     FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`,
    [user.id],
  );
  const items: InboxItem[] = rows.map((r) => ({
    id: r.id,
    type: r.type,
    groupId: r.group_id,
    title: r.title,
    body: r.body,
    when: timeLabel(r.created_at),
    seen: !!r.seen_at,
    read: !!r.read_at,
    delivery: delivery(r),
  }));
  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">Inbox</h1>
      <Inbox items={items} />
    </div>
  );
}
