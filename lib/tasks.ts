// Task vocabulary shared by the server and the browser.

export const STATUSES = [
  { key: "todo", label: "To do" },
  { key: "in_progress", label: "In progress" },
  { key: "blocked", label: "Blocked" },
  { key: "review", label: "In review" },
  { key: "done", label: "Done" },
] as const;

export type Status = (typeof STATUSES)[number]["key"];

export const statusLabel = (s: string) => STATUSES.find((x) => x.key === s)?.label ?? s;
export const isStatus = (s: unknown): s is Status => STATUSES.some((x) => x.key === s);

/** Index is the stored value. */
export const PRIORITIES = ["Low", "Normal", "High", "Urgent"] as const;
export const NORMAL = 1;

export const PRIORITY_STYLE = [
  "bg-black/5 text-zinc-500",
  "bg-black/5 text-zinc-600",
  "bg-amber-100 text-amber-800",
  "bg-red-100 text-red-700",
];

/** How a person is shown and @mentioned: the part of their email before the @. */
export const nameOf = (username: string) => username.split("@")[0];
