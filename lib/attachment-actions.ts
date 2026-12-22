"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireUser } from "./auth";
import { query } from "./db";
import { isUnused } from "./attachments";
import { announce, taskByGroup } from "./events";
import { getFile, startResumableUpload, taskFolder, trashFile } from "./drive";
import { fileProblem, MAX_FILE_BYTES, type Attachment } from "./files";

/** The task that row `id` belongs to, if the user is one of its assignees or created it. */
async function managedTask(id: number, userId: number) {
  if (!Number.isInteger(id)) return undefined;
  const [task] = await query<{ group_id: string; title: string }>(
    `SELECT group_id, title FROM tasks
     WHERE group_id = (SELECT group_id FROM tasks WHERE id = $1) AND (user_id = $2 OR created_by = $2)
     LIMIT 1`,
    [id, userId],
  );
  return task;
}

const DENIED = "Only the assignees or the creator can change this task's files.";

function failed(e: unknown) {
  console.error(e);
  const notConnected = e instanceof Error && e.message.startsWith("Google Drive isn't connected");
  return { error: notConnected ? "Google Drive isn't connected yet." : "Google Drive didn't respond. Try again." };
}

export async function startUpload(
  taskId: number,
  file: { name: string; size: number; type: string },
): Promise<{ url: string } | { error: string }> {
  const user = await requireUser();
  const name = String(file.name).slice(0, 200) || "file";
  const size = Number(file.size);
  const problem = Number.isInteger(size) && size > 0 ? fileProblem({ name, size }) : `${name} can't be uploaded.`;
  if (problem) return { error: problem };
  const task = await managedTask(taskId, user.id);
  if (!task) return { error: DENIED };
  const origin = (await headers()).get("origin") ?? process.env.APP_URL ?? "";
  try {
    const url = await startResumableUpload({
      name,
      size,
      // Printable ASCII only: this goes into a request header.
      mime: /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type : "application/octet-stream",
      folder: await taskFolder(task.group_id, task.title),
      groupId: task.group_id,
      origin,
    });
    return { url };
  } catch (e) {
    return failed(e);
  }
}

/** Records a file the browser has finished sending to Drive. */
export async function finishUpload(taskId: number, driveFileId: string): Promise<{ file: Attachment } | { error: string }> {
  const user = await requireUser();
  const task = await managedTask(taskId, user.id);
  if (!task) return { error: DENIED };
  try {
    const f = await getFile(String(driveFileId));
    // Only a file that was uploaded for this very task may be attached to it.
    if (f.trashed || f.appProperties?.taskGroup !== task.group_id || Number(f.size) > MAX_FILE_BYTES) {
      return { error: "That upload can't be attached." };
    }
    const [row] = await query<Attachment>(
      `INSERT INTO attachments (group_id, drive_file_id, name, size, mime, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (group_id, drive_file_id) DO UPDATE SET name = EXCLUDED.name
       RETURNING id, name, size, mime, drive_file_id AS "driveId"`,
      [task.group_id, f.id, f.name, Number(f.size), f.mimeType, user.id],
    );
    const info = await taskByGroup(task.group_id);
    if (info) await announce(user, info, { type: "file", text: `attached ${row.name}`.slice(0, 200), loud: false });
    revalidatePath("/tasks", "layout");
    revalidatePath("/overview");
    return { file: row };
  } catch (e) {
    return failed(e);
  }
}

export async function removeAttachment(id: number): Promise<{ error?: string }> {
  const user = await requireUser();
  if (!Number.isInteger(id)) return { error: "That file no longer exists." };
  const [file] = await query<{ drive_file_id: string; group_id: string; name: string }>(
    `SELECT a.drive_file_id, a.group_id, a.name FROM attachments a
     WHERE a.id = $1 AND EXISTS (
       SELECT 1 FROM tasks t WHERE t.group_id = a.group_id AND (t.user_id = $2 OR t.created_by = $2)
     )`,
    [id, user.id],
  );
  if (!file) return { error: DENIED };
  try {
    // Trash first: if Drive fails, the file stays listed and can be removed again.
    if (await isUnused(file.drive_file_id, id)) await trashFile(file.drive_file_id);
  } catch (e) {
    return failed(e);
  }
  await query("DELETE FROM attachments WHERE id = $1", [id]);
  const info = await taskByGroup(file.group_id);
  if (info) await announce(user, info, { type: "file", text: `removed ${file.name}`.slice(0, 200), loud: false });
  revalidatePath("/tasks", "layout");
  revalidatePath("/overview");
  return {};
}
