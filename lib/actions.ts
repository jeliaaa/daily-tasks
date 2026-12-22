"use server";

import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { query } from "./db";
import { createSession, destroySession, requireUser } from "./auth";
import { isDay, shortDay } from "./dates";
import { announce, deliverLater, followers, taskByGroup, taskByRow, type Actor, type TaskInfo } from "./events";
import { notify } from "./notify";
import { isStatus, nameOf, NORMAL, PRIORITIES, statusLabel } from "./tasks";
import { discardAttachments } from "./attachments";

// bcrypt hash of a random string, used only for constant-time-ish failed logins
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

export type AuthState = { error?: string } | undefined;

export async function authenticate(_: AuthState, formData: FormData): Promise<AuthState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  // Accounts are created by scripts/seed-users.mjs; there is no public sign-up.
  const [user] = await query<{ id: number; password_hash: string }>(
    "SELECT id, password_hash FROM users WHERE lower(username) = lower($1)",
    [email],
  );
  // Compare even when the user doesn't exist, to keep timing similar.
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) return { error: "Wrong email or password." };
  await createSession(user.id);
  redirect("/tasks");
}

export async function logout() {
  await destroySession();
  redirect("/login");
}

// Matches every row of the task that row $1 belongs to, but only if user $2 is one of
// its assignees or created it.
const MANAGED_TASK = `group_id = (SELECT group_id FROM tasks WHERE id = $1)
  AND group_id IN (SELECT group_id FROM tasks WHERE user_id = $2 OR created_by = $2)`;

function readTaskForm(formData: FormData) {
  const title = String(formData.get("title") ?? "").trim().slice(0, 300);
  const description = String(formData.get("description") ?? "").trim().slice(0, 2000);
  const day = formData.get("day"); // the deadline
  const assignees = formData.getAll("assignee").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const chosen = Number(formData.get("priority") ?? NORMAL);
  const priority = Number.isInteger(chosen) && PRIORITIES[chosen] ? chosen : NORMAL;
  if (!title || !isDay(day)) return null;
  return { title, description, day, assignees, priority };
}

function revalidateTasks() {
  revalidatePath("/tasks", "layout"); // includes each task's own page
  revalidatePath("/overview");
}

export async function addTask(formData: FormData): Promise<{ id: number } | undefined> {
  const user = await requireUser();
  const task = readTaskForm(formData);
  if (!task) return;
  const done = formData.get("done") === "1";
  // Anyone can add a task for anyone; every assignee gets a row in the same group.
  const assignees = task.assignees.length ? task.assignees : [user.id];
  const groupId = randomUUID();
  const rows = await query<{ id: number; user_id: number }>(
    `INSERT INTO tasks (user_id, created_by, group_id, day, title, description, done, done_at, priority)
     SELECT u.id, $1, $2::uuid, $3, $4, $5, $6::boolean, CASE WHEN $6::boolean THEN now() END, $8
     FROM users u WHERE u.id = ANY($7::int[])
     RETURNING id, user_id`,
    [user.id, groupId, task.day, task.title, task.description, done, assignees, task.priority],
  );
  const added = rows[0];
  if (!added) return;
  // A copied task keeps the original's files: new rows, same files in Drive.
  const copyFrom = Number(formData.get("copyFrom"));
  const keep = formData.getAll("keepFile").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (Number.isInteger(copyFrom) && keep.length) {
    await query(
      `INSERT INTO attachments (group_id, drive_file_id, name, size, mime, uploaded_by)
       SELECT $1::uuid, drive_file_id, name, size, mime, uploaded_by FROM attachments
       WHERE id = ANY($3::int[]) AND group_id = (SELECT group_id FROM tasks WHERE id = $2)`,
      [groupId, copyFrom, keep],
    );
  }
  const info = { groupId, title: task.title, assignees: rows.map((r) => r.user_id), creator: user.id };
  // Logging finished work isn't an assignment, so it stays in the inbox only.
  await announce(user, info, {
    type: done ? "logged" : "assigned",
    text: done ? "logged a finished task with you" : "assigned you a task",
    history: done ? "logged the finished task" : "created the task",
    loud: !done,
  });
  revalidateTasks();
  return { id: added.id };
}

export async function updateTask(formData: FormData) {
  const user = await requireUser();
  const id = Number(formData.get("id"));
  const task = readTaskForm(formData);
  if (!Number.isInteger(id) || !task || !task.assignees.length) return;
  const before = await taskByRow(id);
  if (!before || !followers(before).includes(user.id)) return; // only assignees and the creator
  const [old] = await query<{ description: string; day: string; priority: number }>(
    "SELECT description, day, priority FROM tasks WHERE id = $1",
    [id],
  );
  // One statement, so the edit is atomic: drop removed assignees, update the ones who
  // stay, and add new ones with the original creator, date added, state and progress.
  await query(
    `WITH src AS (
       SELECT group_id, COALESCE(created_by, user_id) AS created_by, created_at, done, done_at, progress, status
       FROM tasks WHERE ${MANAGED_TASK}
       ORDER BY id LIMIT 1
     ),
     wanted AS (SELECT id FROM users WHERE id = ANY($3::int[])),
     removed AS (
       DELETE FROM tasks t USING src
       WHERE t.group_id = src.group_id
         AND EXISTS (SELECT 1 FROM wanted) AND t.user_id NOT IN (SELECT id FROM wanted)
     ),
     updated AS (
       UPDATE tasks t SET title = $4, description = $5, day = $6, priority = $7, created_by = src.created_by
       FROM src
       WHERE t.group_id = src.group_id AND t.user_id IN (SELECT id FROM wanted)
     )
     INSERT INTO tasks (user_id, created_by, group_id, day, title, description, done, done_at, created_at, progress, status, priority)
     SELECT w.id, src.created_by, src.group_id, $6, $4, $5, src.done, src.done_at, src.created_at, src.progress, src.status, $7
     FROM wanted w CROSS JOIN src
     WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.group_id = src.group_id AND t.user_id = w.id)`,
    [id, user.id, task.assignees, task.title, task.description, task.day, task.priority],
  );

  // Tell people what actually changed.
  const after = await taskByGroup(before.groupId);
  if (!after) return;
  const added = after.assignees.filter((a) => !before.assignees.includes(a));
  const removed = before.assignees.filter((a) => !after.assignees.includes(a));
  const stayed = followers(after).filter((a) => !added.includes(a));
  if (added.length) await announce(user, after, { type: "assigned", text: "assigned you a task", history: "added people to the task", loud: true, to: added });
  if (removed.length) {
    await announce(user, after, { type: "removed", text: "removed you from a task", history: "removed people from the task", loud: false, to: removed });
  }
  if (old.day !== task.day) await announceDeadline(user, after, old.day, task.day, stayed);
  if (before.title !== task.title || old.description !== task.description || old.priority !== task.priority) {
    const text = old.priority !== task.priority ? `set priority to ${PRIORITIES[task.priority]}` : "edited a task";
    await announce(user, after, { type: "edited", text, history: text.replace("a task", "the task"), loud: false, to: stayed });
  }
  revalidateTasks();
}

function announceDeadline(user: Actor, task: TaskInfo, from: string, to: string, recipients?: number[]) {
  return announce(user, task, {
    type: "deadline",
    text: `moved a deadline from ${shortDay(from)} to ${shortDay(to)}`,
    history: `moved the deadline from ${shortDay(from)} to ${shortDay(to)}`,
    loud: true,
    to: recipients,
  });
}

/** Finishes, reopens or re-labels a task. A shared task is one task, so it changes for everyone. */
export async function setTaskStatus(id: number, status: string) {
  const user = await requireUser();
  if (!Number.isInteger(id) || !isStatus(status)) return;
  const done = status === "done";
  const [old] = await query<{ done: boolean; status: string }>("SELECT done, status FROM tasks WHERE id = $1", [id]);
  if (!old || (done ? old.done : !old.done && old.status === status)) return;
  const changed = await query(
    `UPDATE tasks SET done = $3::boolean, status = COALESCE($4, status),
       done_at = CASE WHEN $3::boolean THEN COALESCE(done_at, now()) END
     WHERE ${MANAGED_TASK} RETURNING id`,
    [id, user.id, done, done ? null : status],
  );
  const task = changed.length ? await taskByRow(id) : undefined;
  if (task) {
    await announce(
      user,
      task,
      done
        ? { type: "done", text: "finished a task", history: "finished the task", loud: true }
        : old.done
          ? { type: "reopened", text: "reopened a task", history: "reopened the task", loud: false }
          : { type: "status", text: `set the status to ${statusLabel(status)}`, loud: false },
    );
  }
  revalidateTasks();
}

export async function setTaskDone(id: number, done: boolean) {
  const user = await requireUser();
  if (!Number.isInteger(id)) return;
  if (done) return setTaskStatus(id, "done");
  // Reopening keeps the status the task had before it was finished.
  const [row] = await query<{ status: string }>("SELECT status FROM tasks WHERE id = $1 AND done AND $2::int > 0", [id, user.id]);
  if (row) await setTaskStatus(id, row.status);
}

/** Only the people a task is assigned to may set its progress; creating it isn't enough. */
export async function setTaskProgress(id: number, progress: number) {
  const user = await requireUser();
  if (!Number.isInteger(id) || !Number.isInteger(progress) || progress < 0 || progress > 100) return;
  const [old] = await query<{ progress: number; status: string }>("SELECT progress, status FROM tasks WHERE id = $1", [id]);
  // A finished task always shows 100%; its saved progress comes back if it's reopened.
  // Moving a To do task off 0 starts it. Other statuses are left as they are.
  const changed = await query(
    `UPDATE tasks SET progress = $3,
       status = CASE WHEN status = 'todo' AND progress = 0 AND $3 > 0 THEN 'in_progress' ELSE status END
     WHERE NOT done AND progress <> $3
       AND group_id = (SELECT group_id FROM tasks WHERE id = $1)
       AND group_id IN (SELECT group_id FROM tasks WHERE user_id = $2)
     RETURNING id`,
    [id, user.id, progress],
  );
  const task = changed.length ? await taskByRow(id) : undefined;
  if (task) {
    const started = old?.status === "todo" && old.progress === 0 && progress > 0;
    const text = `set progress to ${progress}%${started ? ` and the status to ${statusLabel("in_progress")}` : ""}`;
    await announce(user, task, { type: "progress", text, loud: false });
  }
  revalidateTasks();
}

export async function setTaskDay(id: number, day: string) {
  const user = await requireUser();
  if (!Number.isInteger(id) || !isDay(day)) return;
  const [old] = await query<{ day: string }>("SELECT day FROM tasks WHERE id = $1", [id]);
  if (!old || old.day === day) return;
  const changed = await query(`UPDATE tasks SET day = $3 WHERE ${MANAGED_TASK} RETURNING id`, [id, user.id, day]);
  const task = changed.length ? await taskByRow(id) : undefined;
  if (task) await announceDeadline(user, task, old.day, day);
  revalidateTasks();
}

/** Deletes a task for everyone on it, after the user re-enters their password. */
export async function removeTask(formData: FormData): Promise<{ error?: string }> {
  const user = await requireUser();
  const id = Number(formData.get("id"));
  const password = String(formData.get("password") ?? "");
  if (!Number.isInteger(id)) return { error: "This task can't be deleted." };
  const [me] = await query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [user.id]);
  if (!(await bcrypt.compare(password, me?.password_hash ?? DUMMY_HASH))) return { error: "Wrong password." };
  const task = await taskByRow(id);
  const deleted = await query<{ group_id: string }>(
    `DELETE FROM tasks WHERE ${MANAGED_TASK} RETURNING group_id`,
    [id, user.id],
  );
  if (task && deleted.length) {
    await discardAttachments(task.groupId);
    await query("DELETE FROM comments WHERE group_id = $1", [task.groupId]);
    await query("DELETE FROM activity WHERE group_id = $1", [task.groupId]);
    // Old notifications stay readable, but no longer link to the task.
    await query("UPDATE notifications SET group_id = NULL WHERE group_id = $1", [task.groupId]);
    await notify(followers(task), {
      actorId: user.id,
      type: "deleted",
      groupId: null,
      title: `${nameOf(user.username)} deleted a task`,
      body: task.title,
      loud: false,
    });
    deliverLater();
  }
  revalidateTasks();
  return deleted.length ? {} : { error: "This task no longer exists, or you can't delete it." };
}
