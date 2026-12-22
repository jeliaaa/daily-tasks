import "server-only";
import { query } from "./db";
import { trashFile, trashTaskFolderIfEmpty } from "./drive";
import type { Attachment } from "./files";

/** Every task's attachments, keyed by the task's group_id. */
export async function attachmentsByGroup() {
  const rows = await query<Attachment & { group_id: string }>(
    'SELECT id, group_id, name, size, mime, drive_file_id AS "driveId" FROM attachments ORDER BY id',
  );
  const byGroup = new Map<string, Attachment[]>();
  for (const { group_id, ...file } of rows) byGroup.set(group_id, [...(byGroup.get(group_id) ?? []), file]);
  return byGroup;
}

/** True when no task uses the Drive file any more. Copied tasks share their files. */
export async function isUnused(driveFileId: string, exceptAttachmentId = 0) {
  const rows = await query("SELECT 1 FROM attachments WHERE drive_file_id = $1 AND id <> $2 LIMIT 1", [
    driveFileId,
    exceptAttachmentId,
  ]);
  return rows.length === 0;
}

/**
 * Drops a deleted task's attachments and trashes the files no other task uses. The task is
 * already gone at this point, so a Drive failure is logged rather than reported.
 */
export async function discardAttachments(groupId: string) {
  const removed = await query<{ drive_file_id: string }>(
    "DELETE FROM attachments WHERE group_id = $1 RETURNING drive_file_id",
    [groupId],
  );
  if (!removed.length) return;
  try {
    for (const { drive_file_id } of removed) {
      if (await isUnused(drive_file_id)) await trashFile(drive_file_id);
    }
    await trashTaskFolderIfEmpty(groupId);
  } catch (e) {
    console.error("Could not trash the files of a deleted task", groupId, e);
  }
}
