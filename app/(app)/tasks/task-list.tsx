"use client";

import {
  useCallback,
  useEffect,
  useOptimistic,
  useState,
  useSyncExternalStore,
  useTransition,
  type CSSProperties,
  type DragEvent,
} from "react";
import Link from "next/link";
import { setTaskDone, setTaskProgress, setTaskStatus } from "@/lib/actions";
import { PRIORITIES, PRIORITY_STYLE, STATUSES, NORMAL, type Status } from "@/lib/tasks";
import { StatusSelect } from "../status-select";
import { claudePrompt } from "@/lib/claude-prompt";
import { daysBetween, shortDay, todayStr } from "@/lib/dates";
import type { Attachment } from "@/lib/files";
import { uploadFile } from "@/lib/upload";
import { FileLink, UploadStatus } from "../files";
import { prioritize, type Prioritizable, type Urgency } from "@/lib/priority";
import { AddTaskModal, useAddShortcuts, type Person } from "../add-task-modal";
import { Icon } from "../nav-link";
import { ProgressBar } from "../progress-bar";
import { DeleteTaskModal } from "./delete-task-modal";
import { DEFAULT_SPLIT, layoutCookie, type Layout } from "./layout-pref";
import { SplitHandle } from "./split-handle";

export type Task = Prioritizable & {
  groupId: string;
  status: Status;
  priority: number;
  comments: number;
  title: string;
  description: string;
  done: boolean;
  doneAt: number | null;
  progress: number;
  assignees: number[];
  createdBy: number | null;
  files: Attachment[];
};

type Modal = { task?: Task; done?: boolean };

type Tab = "todo" | "done";

const SECTIONS: { key: Urgency; title: string; heading: string; border: string; due: string }[] = [
  { key: "overdue", title: "Overdue", heading: "text-red-700", border: "border-l-red-500", due: "bg-red-50 text-red-700" },
  {
    key: "attention",
    title: "Needs attention",
    heading: "text-amber-700",
    border: "border-l-amber-500",
    due: "bg-amber-50 text-amber-800",
  },
  { key: "upcoming", title: "Upcoming", heading: "text-zinc-700", border: "border-l-zinc-300", due: "bg-black/5 text-zinc-600" },
];

const LAYOUTS: { mode: Layout["mode"]; label: string }[] = [
  { mode: "split", label: "Side by side" },
  { mode: "tabs", label: "Tabs" },
];

const empty = "rounded-2xl border border-black/10 px-3 py-10 text-center text-sm text-zinc-500";

const DRAG_TYPE = "application/x-task-id";

// Matches Tailwind's "lg", the width from which the two columns can sit side by side.
const WIDE = "(min-width: 64rem)";

function watchWidth(onChange: () => void) {
  const media = window.matchMedia(WIDE);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** "Thu, Nov 26", with the year added when it isn't this year. */
function dateLabel(day: string, today: string) {
  return day.slice(0, 4) === today.slice(0, 4) ? shortDay(day) : `${shortDay(day)}, ${day.slice(0, 4)}`;
}

function timeLeft(deadline: string, today: string) {
  const n = daysBetween(today, deadline);
  if (n === 0) return "due today";
  if (n === 1) return "due tomorrow";
  if (n > 1) return `${n} days left`;
  return n === -1 ? "1 day overdue" : `${-n} days overdue`;
}

export function TaskList({
  tasks,
  today,
  people,
  meId,
  initialLayout,
}: {
  tasks: Task[];
  today: string;
  people: Person[];
  meId: number;
  initialLayout: Layout;
}) {
  const [items, apply] = useOptimistic(tasks, (state, a: { id: number } & Partial<Pick<Task, "done" | "progress" | "status">>) =>
    // A just-finished task has no finish time until the server sends it.
    state.map((t) => (t.id === a.id ? { ...t, ...a, doneAt: a.done === undefined ? t.doneAt : null } : t)),
  );
  const [, startTransition] = useTransition();
  const [modal, setModal] = useState<Modal | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [tab, setTab] = useState<Tab>("todo");
  const [layout, setLayout] = useState(initialLayout);
  const sideBySide = layout.mode === "split"; // only applies on large screens
  const wide = useSyncExternalStore(
    watchWidth,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
  // Tasks can be dragged between the columns whenever both are on screen.
  const canDrag = sideBySide && wide;
  const [dragged, setDragged] = useState<Task | null>(null);
  const [over, setOver] = useState<Tab | null>(null);
  const [adjusting, setAdjusting] = useState<number | null>(null); // task whose slider is under the pointer
  const [copied, setCopied] = useState<number | null>(null); // task whose prompt was just copied

  const [fileOver, setFileOver] = useState<number | null>(null); // task a file is being dragged onto
  const [uploads, setUploads] = useState<Record<number, { name: string; percent: number }>>({});
  const [uploadError, setUploadError] = useState<string>();

  // A file dropped beside a card would otherwise make the browser leave the page to open it.
  useEffect(() => {
    const block = (e: globalThis.DragEvent) => e.dataTransfer?.types.includes("Files") && e.preventDefault();
    window.addEventListener("dragover", block);
    window.addEventListener("drop", block);
    return () => {
      window.removeEventListener("dragover", block);
      window.removeEventListener("drop", block);
    };
  }, []);

  async function attach(task: Task, files: File[]) {
    if (uploads[task.id]) return setUploadError("Wait for the current upload on that task to finish.");
    setUploadError(undefined);
    const errors: string[] = [];
    for (const file of files) {
      const result = await uploadFile(task.id, file, (percent) =>
        setUploads((u) => ({ ...u, [task.id]: { name: file.name, percent } })),
      );
      if ("error" in result) errors.push(result.error);
    }
    setUploads((u) => {
      const rest = { ...u };
      delete rest[task.id];
      return rest;
    });
    if (errors.length) setUploadError(errors.join(" "));
  }

  function endDrag() {
    setDragged(null);
    setOver(null);
  }

  useEffect(() => {
    document.cookie = layoutCookie(layout);
  }, [layout]);

  const openTodo = useCallback(() => setModal({ done: false }), []);
  const openDone = useCallback(() => setModal({ done: true }), []);
  useAddShortcuts(openTodo, openDone);

  async function copyPrompt(task: Task) {
    const text = claudePrompt(task, today, task.assignees.map(nameOf));
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return; // clipboard blocked (e.g. insecure context)
    }
    setCopied(task.id);
    setTimeout(() => setCopied((c) => (c === task.id ? null : c)), 2000);
  }

  function toggle(task: Task) {
    startTransition(async () => {
      apply({ id: task.id, done: !task.done });
      await setTaskDone(task.id, !task.done);
    });
  }

  function changeStatus(task: Task, status: Status) {
    startTransition(async () => {
      apply({ id: task.id, done: status === "done", ...(status === "done" ? {} : { status }) });
      await setTaskStatus(task.id, status);
    });
  }

  function setProgress(task: Task, progress: number) {
    startTransition(async () => {
      const starts = task.status === "todo" && task.progress === 0 && progress > 0;
      apply({ id: task.id, progress, ...(starts ? { status: "in_progress" as const } : {}) });
      await setTaskProgress(task.id, progress);
    });
  }

  const [filter, setFilter] = useState({ text: "", person: "", status: "", priority: "" });
  const needle = filter.text.trim().toLowerCase();
  const visible = items.filter(
    (t) =>
      (!needle || `${t.title}\n${t.description}`.toLowerCase().includes(needle)) &&
      (!filter.person || t.assignees.includes(Number(filter.person))) &&
      (!filter.status || (t.done ? "done" : t.status) === filter.status) &&
      (!filter.priority || t.priority === Number(filter.priority)),
  );
  const filtering = Object.values(filter).some(Boolean);
  const todo = visible.filter((t) => !t.done);
  const open = prioritize(todo, today);
  // Within a section, higher priority goes first; otherwise the order stays.
  for (const list of Object.values(open)) list.sort((a, b) => b.priority - a.priority);
  const newest = (t: Task) => t.doneAt ?? Number.MAX_SAFE_INTEGER;
  const finished = visible.filter((t) => t.done).sort((a, b) => newest(b) - newest(a));
  const nameOf = (id: number) => (id === meId ? "Me" : (people.find((p) => p.id === id)?.name ?? "?"));

  const row = (t: Task, border: string, due: string) => {
    const assigned = t.assignees.includes(meId);
    const canManage = assigned || t.createdBy === meId;
    // Not while the pointer is on the slider, so moving it can't drag the card.
    const draggable = canDrag && canManage && adjusting !== t.id;
    return (
      <li
        key={t.id}
        draggable={draggable}
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, String(t.id));
          e.dataTransfer.effectAllowed = "move";
          setDragged(t);
        }}
        onDragEnd={endDrag}
        onDragOver={(e) => {
          if (!canManage || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setFileOver(t.id);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setFileOver(null);
        }}
        onDrop={(e) => {
          if (!canManage || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.stopPropagation();
          setFileOver(null);
          attach(t, [...e.dataTransfer.files]);
        }}
        className={`flex items-start gap-3 rounded-xl border border-l-4 border-black/10 bg-white p-3 shadow-sm ${border} ${
          draggable ? "cursor-grab active:cursor-grabbing" : ""
        } ${dragged?.id === t.id ? "opacity-40" : ""} ${fileOver === t.id ? "bg-indigo-50! outline-2 outline-indigo-500" : ""}`}
      >
        <input
          type="checkbox"
          checked={t.done}
          disabled={!canManage}
          onChange={() => toggle(t)}
          aria-label={t.done ? `Reopen ${t.title}` : `Mark ${t.title} as done`}
          title={canManage ? (t.done ? "Reopen" : "Mark as done") : "Only the assignees or the creator can change this"}
          className="mt-1 h-4 w-4 shrink-0 accent-indigo-600 enabled:cursor-pointer"
        />

        <div className="min-w-0 flex-1">
          <p className={`break-words font-medium ${t.done ? "text-zinc-500 line-through" : ""}`}>
            <Link href={`/tasks/${t.groupId}`} draggable={false} className="hover:underline">
              {t.title}
            </Link>
          </p>
          {t.description && <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-zinc-500">{t.description}</p>}
          {t.files.length > 0 && (
            <ul className="mt-1.5 flex flex-wrap gap-1">
              {t.files.map((f) => (
                <li key={f.id} className="min-w-0 max-w-full">
                  <FileLink file={f} />
                </li>
              ))}
            </ul>
          )}
          {uploads[t.id] && <UploadStatus {...uploads[t.id]} />}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
            <StatusSelect
              status={t.done ? "done" : t.status}
              title={t.title}
              disabled={!canManage}
              onChange={(status) => changeStatus(t, status)}
            />
            {t.priority !== NORMAL && (
              <span className={`rounded px-1.5 py-0.5 font-medium ${PRIORITY_STYLE[t.priority]}`}>
                {PRIORITIES[t.priority]}
              </span>
            )}
            <Link
              href={`/tasks/${t.groupId}`}
              draggable={false}
              aria-label={`${t.comments} comments on ${t.title}`}
              title="Comments"
              className="flex items-center gap-1 hover:text-indigo-700"
            >
              <Icon name="comment" size={14} />
              {t.comments}
            </Link>
            <span className={`rounded px-1.5 py-0.5 font-medium ${due}`}>
              Deadline {dateLabel(t.deadline, today)}
              {!t.done && ` · ${timeLeft(t.deadline, today)}`}
            </span>
            <span>
              Added {dateLabel(t.added, today)}
              {t.createdBy !== null && !(t.assignees.length === 1 && t.assignees[0] === t.createdBy) &&
                ` by ${t.createdBy === meId ? "me" : nameOf(t.createdBy)}`}
            </span>
            {t.done && t.doneAt !== null && (
              <span className="text-emerald-700">Done {dateLabel(todayStr(new Date(t.doneAt)), today)}</span>
            )}
            <span className="flex flex-wrap gap-1">
              {t.assignees.map((id) => (
                <span key={id} className="rounded-full bg-indigo-50 px-2 py-0.5 text-indigo-700">
                  {nameOf(id)}
                </span>
              ))}
            </span>
            <span className="ml-auto flex gap-1 text-sm">
              <button
                type="button"
                onClick={() => copyPrompt(t)}
                aria-label={`Copy a Claude prompt for ${t.title}`}
                title="Copy a ready-to-send prompt for Claude"
                className="rounded px-2 py-0.5 text-indigo-700 hover:bg-indigo-50"
              >
                {copied === t.id ? "Copied!" : "Copy Claude prompt"}
              </button>
              {canManage && (
                <>
                <button
                  type="button"
                  onClick={() => setModal({ task: t })}
                  className="rounded px-2 py-0.5 text-zinc-600 hover:bg-black/10"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => setDeleting(t)}
                  aria-label={`Delete ${t.title}`}
                  className="rounded px-2 py-0.5 text-red-600 hover:bg-red-50"
                >
                  Delete
                </button>
                </>
              )}
            </span>
          </div>
          <div onPointerEnter={() => setAdjusting(t.id)} onPointerLeave={() => setAdjusting(null)}>
            <ProgressBar
              title={t.title}
              progress={t.progress}
              done={t.done}
              onChange={assigned ? (progress) => setProgress(t, progress) : undefined}
            />
          </div>
        </div>
      </li>
    );
  };

  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: "todo", label: "To do", count: todo.length },
    { key: "done", label: "Done", count: finished.length },
  ];
  // Below the large breakpoint only the active tab shows; side by side shows both.
  // While a task is dragged, the column it can move to is outlined.
  const panel = (key: Tab) => {
    const target = dragged !== null && dragged.done !== (key === "done");
    const cue = !target
      ? ""
      : over === key
        ? "bg-indigo-500/10 outline-2 outline-offset-4 outline-indigo-500"
        : "outline-1 outline-offset-4 outline-dashed outline-indigo-400/60";
    return `min-w-0 rounded-xl transition-colors ${tab === key ? "block" : "hidden"} ${
      sideBySide ? "lg:block lg:min-h-64" : ""
    } ${cue}`;
  };
  // Dropping a task on the other column finishes or reopens it.
  const dropZone = (key: Tab) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragged || dragged.done === (key === "done") || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setOver(key);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const id = Number(e.dataTransfer.getData(DRAG_TYPE));
      const task = items.find((t) => t.id === id);
      endDrag(); // the dragged card moves away, so its own dragend may never fire
      if (task && task.done !== (key === "done")) toggle(task);
    },
  });
  const columnTitle = `mb-3 hidden text-lg font-semibold ${sideBySide ? "lg:block" : ""}`;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-zinc-500">
          Shortcuts: <kbd className="rounded border px-1">Ctrl</kbd> + <kbd className="rounded border px-1">+</kbd> add to do ·{" "}
          <kbd className="rounded border px-1">Shift</kbd> + <kbd className="rounded border px-1">+</kbd> add done
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden items-center gap-2 text-sm lg:flex">
            {sideBySide && (
              <>
                {layout.split !== DEFAULT_SPLIT && (
                  <button
                    type="button"
                    onClick={() => setLayout({ ...layout, split: DEFAULT_SPLIT })}
                    className="rounded px-1.5 py-1 text-xs text-indigo-700 hover:bg-black/5"
                  >
                    Reset to 50 / 50
                  </button>
                )}
                <span className="text-xs tabular-nums text-zinc-500">
                  {layout.split} / {100 - layout.split}
                </span>
              </>
            )}
            <div role="group" aria-label="Layout" className="flex gap-1 rounded-lg bg-black/5 p-1 font-medium">
              {LAYOUTS.map((o) => (
                <button
                  key={o.mode}
                  type="button"
                  aria-pressed={layout.mode === o.mode}
                  onClick={() => setLayout({ ...layout, mode: o.mode })}
                  className={`rounded-md px-3 py-1 ${layout.mode === o.mode ? "bg-white shadow-sm" : "text-zinc-500"}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={openTodo}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500"
          >
            + Add task
          </button>
        </div>
      </div>

      {uploadError && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {uploadError}
        </p>
      )}

      <div role="search" className="flex flex-wrap gap-2 text-sm">
        <input
          type="search"
          value={filter.text}
          onChange={(e) => setFilter({ ...filter, text: e.target.value })}
          placeholder="Search tasks"
          aria-label="Search tasks"
          className="min-w-40 flex-1 rounded-lg border border-black/15 px-3 py-1.5 outline-none focus:border-indigo-500"
        />
        {[
          { key: "person" as const, all: "Anyone", options: people.map((p) => [String(p.id), p.name]) },
          { key: "status" as const, all: "Any status", options: STATUSES.map((s) => [s.key, s.label]) },
          { key: "priority" as const, all: "Any priority", options: PRIORITIES.map((label, i) => [String(i), label]) },
        ].map((f) => (
          <select
            key={f.key}
            value={filter[f.key]}
            onChange={(e) => setFilter({ ...filter, [f.key]: e.target.value })}
            aria-label={f.all}
            className="rounded-lg border border-black/15 bg-white px-2 py-1.5"
          >
            <option value="">{f.all}</option>
            {f.options.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        ))}
        {filtering && (
          <button
            type="button"
            onClick={() => setFilter({ text: "", person: "", status: "", priority: "" })}
            className="rounded-lg px-3 py-1.5 text-indigo-700 hover:bg-black/5"
          >
            Clear
          </button>
        )}
      </div>

      <div
        role="tablist"
        aria-label="Task status"
        className={`grid grid-cols-2 gap-1 rounded-lg bg-black/5 p-1 text-sm font-medium ${sideBySide ? "lg:hidden" : ""}`}
      >
        {tabs.map((o) => (
          <button
            key={o.key}
            id={`tab-${o.key}`}
            type="button"
            role="tab"
            aria-selected={tab === o.key}
            aria-controls={`panel-${o.key}`}
            onClick={() => setTab(o.key)}
            className={`rounded-md py-2 ${tab === o.key ? "bg-white shadow-sm" : "text-zinc-500"}`}
          >
            {o.label} <span className="font-normal text-zinc-500">{o.count}</span>
          </button>
        ))}
      </div>

      <div
        className={sideBySide ? "lg:grid lg:grid-cols-(--columns)" : ""}
        style={
          {
            "--columns": `minmax(0, ${layout.split}fr) 1.5rem minmax(0, ${100 - layout.split}fr)`,
          } as CSSProperties
        }
      >
        <div id="panel-todo" role="tabpanel" aria-labelledby="tab-todo" className={panel("todo")} {...dropZone("todo")}>
          <h2 className={columnTitle}>
            To do <span className="text-sm font-normal text-zinc-500">{todo.length}</span>
          </h2>
          <div className="space-y-6">
            {todo.length === 0 && <p className={empty}>No open tasks.</p>}
            {SECTIONS.filter((s) => open[s.key].length > 0).map((s) => (
              <section key={s.key}>
                <h3 className={`mb-2 font-medium ${s.heading}`}>
                  {s.title} <span className="text-sm font-normal text-zinc-500">{open[s.key].length}</span>
                </h3>
                <ul className="space-y-2">{open[s.key].map((t) => row(t, s.border, s.due))}</ul>
              </section>
            ))}
          </div>
        </div>

        {sideBySide && (
          <SplitHandle
            split={layout.split}
            onChange={(split) => setLayout((l) => ({ ...l, split }))}
            className="hidden lg:flex"
          />
        )}

        <div id="panel-done" role="tabpanel" aria-labelledby="tab-done" className={panel("done")} {...dropZone("done")}>
          <h2 className={columnTitle}>
            Done <span className="text-sm font-normal text-zinc-500">{finished.length}</span>
          </h2>
          {finished.length === 0 ? (
            <p className={empty}>Nothing finished yet.</p>
          ) : (
            <ul className="space-y-2">{finished.map((t) => row(t, "border-l-emerald-500", "bg-black/5 text-zinc-600"))}</ul>
          )}
        </div>
      </div>

      {modal && (
        <AddTaskModal
          key={modal.task?.id ?? `new-${modal.done}`}
          day={today}
          defaultDone={modal.done}
          task={modal.task}
          people={people}
          meId={meId}
          onClose={() => setModal(null)}
        />
      )}
      {deleting && <DeleteTaskModal key={deleting.id} task={deleting} onClose={() => setDeleting(null)} />}
    </>
  );
}
