import "server-only";

// A small Google Drive client. It signs in with a refresh token for the company account
// (see tools/google-auth.mjs) using the drive.file scope, so it can only see and change
// files that this app created.

const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
const ROOT_NAME = "Daily Tasks";

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  parents?: string[];
  trashed?: boolean;
  appProperties?: Record<string, string>;
};

let token: { value: string; expires: number } | undefined;

async function accessToken() {
  if (token && token.expires > Date.now()) return token.value;
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN } = process.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REFRESH_TOKEN) {
    throw new Error("Google Drive isn't connected (see .env.example)");
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      refresh_token: GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Google sign-in failed (${res.status}) ${await res.text()}`);
  const data = (await res.json()) as { access_token: string; expires_in: number };
  token = { value: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
  return token.value;
}

async function drive(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${await accessToken()}`);
  const res = await fetch(url, { ...init, headers, cache: "no-store" });
  if (!res.ok) throw new Error(`Google Drive error (${res.status}) ${(await res.text()).slice(0, 300)}`);
  return res;
}

const json = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json; charset=UTF-8" },
  body: JSON.stringify(body),
});

async function search(q: string): Promise<DriveFile[]> {
  const params = new URLSearchParams({ q, fields: "files(id,name)", orderBy: "createdTime", pageSize: "10" });
  return ((await (await drive(`${API}?${params}`)).json()) as { files: DriveFile[] }).files;
}

/** Finds the folder tagged with key=value, creating it if it doesn't exist yet. */
async function ensureFolder(key: string, value: string, name: string, parent?: string) {
  const [found] = await search(
    `mimeType = '${FOLDER}' and trashed = false and appProperties has { key='${key}' and value='${value}' }`,
  );
  if (found) {
    if (found.name !== name) await drive(`${API}/${found.id}`, json({ name }, "PATCH"));
    return found.id;
  }
  const res = await drive(
    API,
    json({ name, mimeType: FOLDER, appProperties: { [key]: value }, parents: parent ? [parent] : undefined }),
  );
  return ((await res.json()) as DriveFile).id;
}

/** "Daily Tasks / <task title>". */
export async function taskFolder(groupId: string, title: string) {
  const root = await ensureFolder("dailyTasks", "root", ROOT_NAME);
  return ensureFolder("taskGroup", groupId, title, root);
}

/**
 * Opens a resumable upload and returns its one-off URL. The browser sends the file's bytes
 * straight to that URL; `origin` is what lets Google accept them from our page (CORS).
 */
export async function startResumableUpload(file: {
  name: string;
  mime: string;
  size: number;
  folder: string;
  groupId: string;
  origin: string;
}) {
  const res = await drive(`${UPLOAD}?uploadType=resumable`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": file.mime,
      "X-Upload-Content-Length": String(file.size),
      Origin: file.origin,
    },
    body: JSON.stringify({ name: file.name, parents: [file.folder], appProperties: { taskGroup: file.groupId } }),
  });
  const url = res.headers.get("location");
  if (!url) throw new Error("Google Drive did not return an upload URL");
  return url;
}

export async function getFile(id: string): Promise<DriveFile> {
  const fields = "id,name,mimeType,size,parents,trashed,appProperties";
  return (await drive(`${API}/${encodeURIComponent(id)}?fields=${fields}`)).json() as Promise<DriveFile>;
}

export function download(id: string, range: string | null) {
  return drive(`${API}/${encodeURIComponent(id)}?alt=media`, { headers: range ? { Range: range } : {} });
}

/** Drive keeps trashed files for 30 days. */
export async function trashFile(id: string) {
  await drive(`${API}/${encodeURIComponent(id)}`, json({ trashed: true }, "PATCH"));
}

/** Trashes a task's folder once nothing is left in it. */
export async function trashTaskFolderIfEmpty(groupId: string) {
  const folders = await search(
    `mimeType = '${FOLDER}' and trashed = false and appProperties has { key='taskGroup' and value='${groupId}' }`,
  );
  for (const folder of folders) {
    const children = await search(`'${folder.id}' in parents and trashed = false`);
    if (children.length === 0) await trashFile(folder.id);
  }
}
