// Attachment types and limits, shared by the server and the browser.

export type Attachment = { id: number; name: string; size: number; mime: string; driveId: string };

export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Why this file can't be attached, or null if it can. */
export function fileProblem(file: { name: string; size: number }) {
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > MAX_FILE_BYTES) return `${file.name} is over ${fileSize(MAX_FILE_BYTES)}.`;
  return null;
}
