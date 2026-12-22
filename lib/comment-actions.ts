"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "./auth";
import { query } from "./db";
import { deliverLater, followers, logActivity, taskByGroup } from "./events";
import { notify } from "./notify";
import { nameOf } from "./tasks";

/** Anyone signed in may comment. `@name` notifies that person even if they aren't on the task. */
export async function addComment(groupId: string, text: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const body = String(text).trim().slice(0, 2000);
  if (!body) return { error: "Write something first." };
  const task = /^[0-9a-f-]{36}$/i.test(groupId) ? await taskByGroup(groupId) : undefined;
  if (!task) return { error: "This task no longer exists." };

  const earlier = await query<{ user_id: number }>(
    "SELECT DISTINCT user_id FROM comments WHERE group_id = $1 AND user_id IS NOT NULL",
    [task.groupId],
  );
  await query("INSERT INTO comments (group_id, user_id, body) VALUES ($1, $2, $3)", [task.groupId, user.id, body]);
  await logActivity(task.groupId, user, "commented");

  const names = new Set([...body.matchAll(/@([\p{L}\p{N}_.+-]+)/gu)].map((m) => m[1].replace(/\.+$/, "").toLowerCase()));
  const users = await query<{ id: number; username: string }>("SELECT id, username FROM users");
  const mentioned = users.filter((u) => names.has(nameOf(u.username).toLowerCase())).map((u) => u.id);
  const others = [...followers(task), ...earlier.map((e) => e.user_id)].filter((id) => !mentioned.includes(id));

  const common = { actorId: user.id, groupId: task.groupId, body: `${task.title}\n\n${body}`, loud: true };
  await notify(mentioned, { ...common, type: "mention", title: `${nameOf(user.username)} mentioned you` });
  await notify(others, { ...common, type: "comment", title: `${nameOf(user.username)} commented on a task` });
  deliverLater();
  revalidatePath("/tasks");
  revalidatePath(`/tasks/${task.groupId}`);
  return {};
}
