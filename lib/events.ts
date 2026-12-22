import "server-only";
import { after } from "next/server";
import { query } from "./db";
import { deliverPending, notify } from "./notify";
import { nameOf } from "./tasks";

export type Actor = { id: number; username: string };

export type TaskInfo = { groupId: string; title: string; assignees: number[]; creator: number | null };

/** The task that row `id` belongs to. */
export async function taskByRow(id: number) {
  return taskInfo(`group_id = (SELECT group_id FROM tasks WHERE id = $1)`, id);
}

export async function taskByGroup(groupId: string) {
  return taskInfo(`group_id = $1::uuid`, groupId);
}

async function taskInfo(where: string, value: unknown): Promise<TaskInfo | undefined> {
  const rows = await query<{ group_id: string; title: string; user_id: number; created_by: number | null }>(
    `SELECT group_id, title, user_id, created_by FROM tasks WHERE ${where} ORDER BY id`,
    [value],
  );
  if (!rows.length) return undefined;
  return {
    groupId: rows[0].group_id,
    title: rows[0].title,
    assignees: rows.map((r) => r.user_id),
    creator: rows[0].created_by,
  };
}

/** Assignees plus the creator: the people a task's changes matter to. */
export const followers = (t: TaskInfo) => [...t.assignees, ...(t.creator === null ? [] : [t.creator])];

export async function logActivity(groupId: string, actor: Actor, text: string) {
  await query("INSERT INTO activity (group_id, actor_id, text) VALUES ($1, $2, $3)", [groupId, actor.id, text]);
}

/** Adds to the task's history and tells its followers. */
export async function announce(
  actor: Actor,
  task: TaskInfo,
  // `text` is what recipients read after the actor's name; `history` is the task's own log.
  change: { type: string; text: string; history?: string; loud: boolean; to?: number[] },
) {
  await logActivity(task.groupId, actor, change.history ?? change.text);
  await notify(change.to ?? followers(task), {
    actorId: actor.id,
    type: change.type,
    groupId: task.groupId,
    title: `${nameOf(actor.username)} ${change.text}`,
    body: task.title,
    loud: change.loud,
  });
  deliverLater();
}

/** Sends once the response is on its way, so nobody waits for the mail server. */
export function deliverLater() {
  after(() => deliverPending().catch((e) => console.error("Delivery failed", e)));
}
