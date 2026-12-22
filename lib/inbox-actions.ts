"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "./auth";
import { query } from "./db";

const ids = (list: number[]) => list.filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);

export async function markSeen(list: number[]) {
  const user = await requireUser();
  await query(
    "UPDATE notifications SET seen_at = now() WHERE user_id = $1 AND id = ANY($2::int[]) AND seen_at IS NULL",
    [user.id, ids(list)],
  );
}

export async function markRead(list: number[]) {
  const user = await requireUser();
  await query(
    `UPDATE notifications SET read_at = now(), seen_at = COALESCE(seen_at, now())
     WHERE user_id = $1 AND id = ANY($2::int[]) AND read_at IS NULL`,
    [user.id, ids(list)],
  );
  revalidatePath("/notifications");
}

export async function markAllRead() {
  const user = await requireUser();
  await query(
    "UPDATE notifications SET read_at = now(), seen_at = COALESCE(seen_at, now()) WHERE user_id = $1 AND read_at IS NULL",
    [user.id],
  );
  revalidatePath("/notifications");
}

/** Opening a task reads everything about it. */
export async function markTaskRead(groupId: string) {
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(groupId)) return;
  await query(
    `UPDATE notifications SET read_at = now(), seen_at = COALESCE(seen_at, now())
     WHERE user_id = $1 AND group_id = $2::uuid AND read_at IS NULL`,
    [user.id, groupId],
  );
}
