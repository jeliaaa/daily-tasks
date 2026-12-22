"use client";

import { useEffect, useState } from "react";
import { addTask, updateTask } from "@/lib/actions";
import { fileProblem, fileSize, MAX_FILE_BYTES, type Attachment } from "@/lib/files";
import { uploadFile } from "@/lib/upload";
import { NORMAL, PRIORITIES } from "@/lib/tasks";
import { FileLink, RemoveFile, UploadStatus } from "./files";

export type Person = { id: number; name: string };

export type EditableTask = {
  id: number;
  title: string;
  description: string;
  deadline: string;
  assignees: number[];
  files: Attachment[];
  priority: number;
};

const field =
  "w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-indigo-500";

/**
 * Ctrl + "+"  -> onTodo
 * Shift + "+" -> onDone
 * Ignored while typing in a field.
 */
export function useAddShortcuts(onTodo: () => void, onDone: () => void) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "+" || e.key === "=")) {
        e.preventDefault();
        onTodo();
      } else if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.key === "+") {
        e.preventDefault();
        onDone();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onTodo, onDone]);
}

/**
 * Adds a new task, or edits `task` when one is given. With `copyFrom` the form starts
 * filled in from an existing task and saves it as a new one.
 */
export function AddTaskModal({
  day,
  defaultDone = false,
  task,
  copyFrom,
  people,
  meId,
  onClose,
}: {
  /** Default deadline for a new task. */
  day: string;
  dayLabel?: string;
  defaultDone?: boolean;
  task?: EditableTask;
  copyFrom?: EditableTask;
  people: Person[];
  meId: number;
  onClose: () => void;
}) {
  const initial = task ?? copyFrom;
  const [done, setDone] = useState(defaultDone);
  const [assignees, setAssignees] = useState(initial?.assignees ?? [meId]);
  const heading = task ? "Edit task" : copyFrom ? "Copy task" : "Add task";

  // Files already on the task (editing), or carried over from the original (copying).
  const [files, setFiles] = useState(initial?.files ?? []);
  const [queued, setQueued] = useState<File[]>([]); // picked before the task exists
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<{ name: string; percent: number } | null>(null);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false); // the new task exists, but a file failed

  /** Uploads to an existing task one at a time; returns the error messages. */
  async function upload(taskId: number, picked: File[]) {
    const errors: string[] = [];
    for (const file of picked) {
      const result = await uploadFile(taskId, file, (percent) => setUploading({ name: file.name, percent }));
      if ("error" in result) errors.push(result.error);
      else setFiles((all) => [...all, result.file]);
    }
    setUploading(null);
    return errors;
  }

  // An existing task takes files straight away; a new one gets them once it's saved.
  async function pick(picked: File[]) {
    if (busy || saved || !picked.length) return;
    const problems = picked.map(fileProblem).filter((p) => p !== null);
    const ok = picked.filter((f) => !fileProblem(f));
    setError(problems.join(" ") || undefined);
    if (!task) return setQueued((q) => [...q, ...ok]);
    setBusy(true);
    const failed = await upload(task.id, ok);
    setError([...problems, ...failed].join(" ") || undefined);
    setBusy(false);
  }

  async function submit(form: HTMLFormElement) {
    if (busy || saved) return;
    const data = new FormData(form);
    setBusy(true);
    setError(undefined);
    try {
      if (task) await updateTask(data);
      else {
        const added = await addTask(data);
        const failed = added ? await upload(added.id, queued) : [];
        if (failed.length) {
          setSaved(true);
          setQueued([]);
          setError(`The task was saved. ${failed.join(" ")} You can add files from Edit.`);
          setBusy(false);
          return;
        }
      }
      onClose();
    } catch {
      setError("Couldn't save the task. Try again.");
      setBusy(false);
    }
  }

  // Closing mid-upload would hide whether it worked.
  const close = () => !busy && onClose();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      // On the backdrop too, so a near miss doesn't make the browser open the file.
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        pick([...e.dataTransfer.files]);
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        onSubmit={(e) => {
          e.preventDefault();
          submit(e.currentTarget);
        }}
        className="max-h-full w-full max-w-md space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
      >
        <div className="flex items-start justify-between">
          <h2 className="text-lg font-semibold">{heading}</h2>
          <button type="button" onClick={close} aria-label="Close" className="rounded px-2 text-zinc-500 hover:bg-black/5">
            ✕
          </button>
        </div>

        {task ? (
          <input type="hidden" name="id" value={task.id} />
        ) : (
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-black/5 p-1 text-sm font-medium">
            {[
              { v: false, label: "To do" },
              { v: true, label: "Done" },
            ].map((o) => (
              <label
                key={o.label}
                className={`cursor-pointer rounded-md py-1.5 text-center ${done === o.v ? "bg-white shadow-sm" : "text-zinc-500"}`}
              >
                <input
                  type="radio"
                  name="done"
                  value={o.v ? "1" : "0"}
                  checked={done === o.v}
                  onChange={() => setDone(o.v)}
                  className="sr-only"
                />
                {o.label}
              </label>
            ))}
          </div>
        )}

        <label className="block text-sm">
          <span className="mb-1 block text-zinc-600">Task</span>
          <input name="title" required autoFocus maxLength={300} defaultValue={initial?.title} className={field} />
        </label>

        <label className="block text-sm">
          <span className="mb-1 block text-zinc-600">Description (optional)</span>
          <textarea name="description" rows={3} maxLength={2000} defaultValue={initial?.description} className={field} />
        </label>

        <label className="block text-sm">
          <span className="mb-1 block text-zinc-600">Deadline</span>
          <input type="date" name="day" required defaultValue={initial?.deadline ?? day} className={field} />
        </label>

        <label className="block text-sm">
          <span className="mb-1 block text-zinc-600">Priority</span>
          <select name="priority" defaultValue={initial?.priority ?? NORMAL} className={field}>
            {PRIORITIES.map((label, value) => (
              <option key={label} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="text-sm">
          <legend className="mb-1 text-zinc-600">Assign to</legend>
          <div className="flex flex-wrap gap-2">
            {people.map((p) => {
              const on = assignees.includes(p.id);
              return (
                <label
                  key={p.id}
                  className={`cursor-pointer rounded-full border px-3 py-1 has-focus-visible:ring-2 has-focus-visible:ring-indigo-300 ${
                    on ? "border-indigo-600 bg-indigo-600 text-white" : "border-black/15 text-zinc-700 hover:bg-black/5"
                  }`}
                >
                  <input
                    type="checkbox"
                    name="assignee"
                    value={p.id}
                    checked={on}
                    onChange={() => setAssignees(on ? assignees.filter((a) => a !== p.id) : [...assignees, p.id])}
                    className="sr-only"
                  />
                  {on && "✓ "}
                  {p.id === meId ? `Me (${p.name})` : p.name}
                </label>
              );
            })}
          </div>
          {assignees.length === 0 && <p className="mt-1 text-xs text-red-600">Pick at least one person.</p>}
        </fieldset>

        <div className="space-y-2 text-sm">
          <span className="block text-zinc-600">Files (optional)</span>
          {!task && copyFrom && <input type="hidden" name="copyFrom" value={copyFrom.id} />}
          {(files.length > 0 || queued.length > 0) && (
            <ul className="space-y-1">
              {(!saved || task) &&
                files.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <FileLink file={f} />
                    </span>
                    {task ? (
                      <RemoveFile
                        file={f}
                        onRemoved={() => setFiles((all) => all.filter((x) => x.id !== f.id))}
                        onError={setError}
                      />
                    ) : (
                      <>
                        <input type="hidden" name="keepFile" value={f.id} />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setFiles((all) => all.filter((x) => x.id !== f.id))}
                          className="shrink-0 rounded px-2 py-0.5 text-xs text-red-600 hover:bg-red-50"
                        >
                          Leave out
                        </button>
                      </>
                    )}
                  </li>
                ))}
              {queued.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs">
                    {f.name} <span className="text-zinc-500">{fileSize(f.size)}</span>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setQueued((q) => q.filter((_, j) => j !== i))}
                    className="shrink-0 rounded px-2 py-0.5 text-xs text-red-600 hover:bg-red-50"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          {uploading && <UploadStatus {...uploading} />}
          {/* No "name": the bytes go straight to Drive, not through the form. */}
          <input
            type="file"
            multiple
            disabled={busy || saved}
            aria-label="Attach files"
            onChange={(e) => {
              pick([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
            className="block w-full text-xs text-zinc-500 file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-black/5 file:px-3 file:py-1.5 file:text-sm file:text-zinc-900"
          />
          <p className="text-xs text-zinc-500">Or drop files here. Up to {fileSize(MAX_FILE_BYTES)} each.</p>
          {error && (
            <p role="alert" className="text-xs text-red-600">
              {error}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={close}
            disabled={busy}
            className="rounded-lg px-4 py-2 text-sm hover:bg-black/5 disabled:opacity-60"
          >
            {saved ? "Close" : "Cancel"}
          </button>
          {!saved && (
            <button
              disabled={busy || assignees.length === 0}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
            >
              {busy ? (task ? "Saving..." : "Adding...") : task ? "Save changes" : copyFrom ? "Create copy" : "Add task"}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
