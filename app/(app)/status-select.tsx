"use client";

import { STATUSES, type Status } from "@/lib/tasks";

const STYLE: Record<Status, string> = {
  todo: "bg-black/5 text-zinc-700",
  in_progress: "bg-sky-100 text-sky-800",
  blocked: "bg-red-100 text-red-700",
  review: "bg-violet-100 text-violet-800",
  done: "bg-emerald-100 text-emerald-800",
};

export function StatusSelect({
  status,
  title,
  disabled,
  onChange,
}: {
  status: Status;
  title: string;
  disabled: boolean;
  onChange: (status: Status) => void;
}) {
  return (
    <select
      value={status}
      disabled={disabled}
      aria-label={`Status of ${title}`}
      onChange={(e) => onChange(e.target.value as Status)}
      className={`rounded px-1 py-0.5 text-xs font-medium enabled:cursor-pointer ${STYLE[status]}`}
    >
      {STATUSES.map((s) => (
        <option key={s.key} value={s.key}>
          {s.label}
        </option>
      ))}
    </select>
  );
}
