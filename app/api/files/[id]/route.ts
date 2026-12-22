import { getUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { download } from "@/lib/drive";

export const maxDuration = 300;

// Types a browser can show without running anything from the file. Everything else
// (HTML and SVG in particular) is sent as a plain download.
const INLINE = /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf|text\/plain|video\/(mp4|webm)|audio\/[\w.+-]+)$/;

/** Streams an attachment out of Drive to a signed-in user. Nothing is shared in Drive itself. */
export async function GET(req: Request, ctx: RouteContext<"/api/files/[id]">) {
  if (!(await getUser())) return new Response("Unauthorized", { status: 401 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });
  const [file] = await query<{ drive_file_id: string; name: string; mime: string }>(
    "SELECT drive_file_id, name, mime FROM attachments WHERE id = $1",
    [id],
  );
  if (!file) return new Response("Not found", { status: 404 });

  let res: Response;
  try {
    res = await download(file.drive_file_id, req.headers.get("range"));
  } catch (e) {
    console.error(e);
    return new Response("Couldn't fetch the file from Google Drive.", { status: 502 });
  }

  const inline = INLINE.test(file.mime);
  const headers = new Headers({
    "Content-Type": inline ? file.mime : "application/octet-stream",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  for (const h of ["content-length", "content-range", "accept-ranges"]) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(res.body, { status: res.status, headers });
}
