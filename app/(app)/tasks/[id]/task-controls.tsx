"use client";

import { useEffect, useState, useTransition } from "react";
import { setTaskProgress, setTaskStatus } from "@/lib/actions";
import { addComment } from "@/lib/comment-actions";
import { markTaskRead } from "@/lib/inbox-actions";
import type { Status } from "@/lib/tasks";
import { AddTaskModal, type EditableTask, type Person } from "../../add-task-modal";
import { ProgressBar } from "../../progress-bar";
import { StatusSelect } from "../../status-select";
import { INBOX_CHANGED } from "../../unread-badge";

/** Opening the task reads its notifications. */
export function MarkRead({ groupId, stamp }: { groupId: string; stamp: number }) {
  useEffect(() => {
    markTaskRead(groupId)
      .then(() => window.dispatchEvent(new Event(INBOX_CHANGED)))
      .catch(console.error);
  }, [groupId, stamp]); // stamp changes when something new happens on the task
  return null;
}

export function TaskControls({
  task,
  status,
  progress,
  canManage,
  assigned,
  people,
  meId,
}: {
  task: EditableTask;
  status: Status;
  progress: number;
  canManage: boolean;
  assigned: boolean;
  people: Person[];
  meId: number;
}) {
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  return (
    <div className={`space-y-2 ${pending ? "opacity-70" : ""}`}>
      <div className="flex flex-wrap items-center gap-3">
        <StatusSelect
          status={status}
          title={task.title}
          disabled={!canManage || pending}
          onChange={(next) => startTransition(() => setTaskStatus(task.id, next))}
        />
        {canManage && (
          <button type="button" onClick={() => setEditing(true)} className="rounded px-2 py-0.5 text-sm hover:bg-black/10">
            Edit task and files
          </button>
        )}
      </div>
      <ProgressBar
        key={progress}
        title={task.title}
        progress={progress}
        done={status === "done"}
        onChange={assigned ? (p) => startTransition(() => setTaskProgress(task.id, p)) : undefined}
      />
      {editing && (
        <AddTaskModal day={task.deadline} task={task} people={people} meId={meId} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}

export function CommentForm({ groupId, names }: { groupId: string; names: string[] }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function send() {
    if (busy || !text.trim()) return;
    setBusy(true);
    setError(undefined);
    const result = await addComment(groupId, text).catch(() => ({ error: "Couldn't post the comment. Try again." }));
    if (result.error) setError(result.error);
    else setText("");
    setBusy(false);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="space-y-2"
    >
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
        }}
        rows={3}
        maxLength={2000}
        aria-label="Comment"
        placeholder="Write a comment. Use @name to notify someone. Ctrl+Enter sends."
        className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500"
      />
      <div className="flex flex-wrap items-center gap-1 text-xs">
        {names.map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setText((t) => `${t}${t && !/\s$/.test(t) ? " " : ""}@${n} `)}
            className="rounded-full bg-indigo-50 px-2 py-0.5 text-indigo-700 hover:bg-indigo-100"
          >
            @{n}
          </button>
        ))}
        <button
          disabled={busy || !text.trim()}
          className="ml-auto rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {busy ? "Posting..." : "Comment"}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </form>
  );
}
