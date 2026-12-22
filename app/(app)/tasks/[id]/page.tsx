import Link from "next/link";
import { notFound } from "next/navigation";
import { attachmentsByGroup } from "@/lib/attachments";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { shortDay, timeLabel } from "@/lib/dates";
import { nameOf, PRIORITIES, PRIORITY_STYLE, type Status } from "@/lib/tasks";
import { FileLink } from "../../files";
import { CommentForm, MarkRead, TaskControls } from "./task-controls";

type Row = {
  id: number;
  user_id: number;
  created_by: number | null;
  day: string;
  title: string;
  description: string;
  done: boolean;
  status: Status;
  priority: number;
  progress: number;
};

type Receipt = {
  user_id: number;
  notified_at: Date | null;
  seen_at: Date | null;
  read_at: Date | null;
  push_state: string;
  email_state: string;
};

function receiptLabel(r: Receipt | undefined) {
  if (!r) return "";
  if (r.read_at) return `Read ${timeLabel(r.read_at)}`;
  if (r.seen_at) return `Seen ${timeLabel(r.seen_at)}`;
  if (r.notified_at) return `Notified ${timeLabel(r.notified_at)}`;
  return r.push_state === "pending" || r.email_state === "pending" ? "Sending" : "In their inbox, not seen";
}

export default async function TaskPage({ params }: PageProps<"/tasks/[id]">) {
  const user = await requireUser();
  const groupId = (await params).id;
  if (!/^[0-9a-f-]{36}$/i.test(groupId)) notFound();
  const rows = await query<Row>(
    `SELECT id, user_id, created_by, day, title, description, done, status, priority, progress
     FROM tasks WHERE group_id = $1::uuid ORDER BY id`,
    [groupId],
  );
  const task = rows[0];
  if (!task) notFound();

  const users = await query<{ id: number; username: string }>("SELECT id, username FROM users ORDER BY id");
  const names = new Map(users.map((u) => [u.id, nameOf(u.username)]));
  const who = (id: number | null) => (id === null ? "Someone" : id === user.id ? "Me" : (names.get(id) ?? "Someone"));
  const assignees = rows.map((r) => r.user_id);
  const files = (await attachmentsByGroup()).get(groupId) ?? [];
  const comments = await query<{ id: number; user_id: number | null; body: string; created_at: Date }>(
    "SELECT id, user_id, body, created_at FROM comments WHERE group_id = $1::uuid ORDER BY id",
    [groupId],
  );
  const history = await query<{ id: number; actor_id: number | null; text: string; created_at: Date }>(
    "SELECT id, actor_id, text, created_at FROM activity WHERE group_id = $1::uuid ORDER BY id DESC LIMIT 100",
    [groupId],
  );
  // The latest notification each person got about this task.
  const receipts = new Map(
    (
      await query<Receipt>(
        `SELECT DISTINCT ON (user_id) user_id, notified_at, seen_at, read_at, push_state, email_state
         FROM notifications WHERE group_id = $1::uuid ORDER BY user_id, id DESC`,
        [groupId],
      )
    ).map((r) => [r.user_id, r]),
  );
  const canManage = assignees.includes(user.id) || task.created_by === user.id;
  const card = "space-y-3 rounded-2xl border border-black/10 bg-white p-4";

  return (
    <div className="max-w-2xl space-y-4">
      <MarkRead groupId={groupId} stamp={history[0]?.id ?? 0} />
      <Link href="/tasks" className="text-sm text-indigo-700 hover:underline">
        ← All tasks
      </Link>

      <section className={card}>
        <h1 className="break-words text-xl font-semibold">{task.title}</h1>
        {task.description && <p className="whitespace-pre-wrap break-words text-sm text-zinc-600">{task.description}</p>}
        <p className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          <span className={`rounded px-1.5 py-0.5 font-medium ${PRIORITY_STYLE[task.priority]}`}>
            {PRIORITIES[task.priority]} priority
          </span>
          <span>Deadline {shortDay(task.day)}</span>
          {task.created_by !== null && <span>Created by {who(task.created_by)}</span>}
        </p>
        {files.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {files.map((f) => (
              <FileLink key={f.id} file={f} />
            ))}
          </div>
        )}
        <TaskControls
          task={{
            id: task.id,
            title: task.title,
            description: task.description,
            deadline: task.day,
            priority: task.priority,
            assignees,
            files,
          }}
          status={task.done ? "done" : task.status}
          progress={task.progress}
          canManage={canManage}
          assigned={assignees.includes(user.id)}
          people={users.map((u) => ({ id: u.id, name: nameOf(u.username) }))}
          meId={user.id}
        />
      </section>

      <section className={card}>
        <h2 className="font-medium">Assigned to</h2>
        <ul className="space-y-1 text-sm">
          {assignees.map((id) => (
            <li key={id} className="flex flex-wrap justify-between gap-2">
              <span>{who(id)}</span>
              <span className="text-xs text-zinc-500">{id === user.id ? "" : receiptLabel(receipts.get(id))}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className={card}>
        <h2 className="font-medium">
          Comments <span className="text-sm font-normal text-zinc-500">{comments.length}</span>
        </h2>
        <ul className="space-y-3">
          {comments.map((c) => (
            <li key={c.id} className="text-sm">
              <p className="text-xs text-zinc-500">
                <strong className="text-zinc-700">{who(c.user_id)}</strong> · {timeLabel(c.created_at)}
              </p>
              <p className="whitespace-pre-wrap break-words">{c.body}</p>
            </li>
          ))}
        </ul>
        <CommentForm groupId={groupId} names={users.filter((u) => u.id !== user.id).map((u) => nameOf(u.username))} />
      </section>

      <section className={card}>
        <h2 className="font-medium">Activity</h2>
        {history.length === 0 && <p className="text-sm text-zinc-500">No changes recorded yet.</p>}
        <ul className="space-y-1 text-xs text-zinc-600">
          {history.map((h) => (
            <li key={h.id} className="break-words">
              {timeLabel(h.created_at)} · {who(h.actor_id)} {h.text}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
