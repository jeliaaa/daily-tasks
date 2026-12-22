import { finishUpload, startUpload } from "./attachment-actions";
import { fileProblem, type Attachment } from "./files";

/** PUTs the file to Drive's upload URL and resolves with the new Drive file id. */
function send(url: string, file: File, onProgress: (percent: number) => void) {
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest(); // fetch can't report upload progress
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status !== 200 && xhr.status !== 201) return reject(new Error(`Upload failed (${xhr.status})`));
      resolve((JSON.parse(xhr.responseText) as { id: string }).id);
    };
    xhr.onerror = () => reject(new Error("Upload failed"));
    xhr.send(file);
  });
}

/** Uploads one file and attaches it to a task. */
export async function uploadFile(
  taskId: number,
  file: File,
  onProgress: (percent: number) => void,
): Promise<{ file: Attachment } | { error: string }> {
  const problem = fileProblem(file);
  if (problem) return { error: problem };
  try {
    onProgress(0);
    const started = await startUpload(taskId, { name: file.name, size: file.size, type: file.type });
    if ("error" in started) return started;
    return await finishUpload(taskId, await send(started.url, file, onProgress));
  } catch {
    return { error: `${file.name} didn't upload. Check your connection and try again.` };
  }
}
