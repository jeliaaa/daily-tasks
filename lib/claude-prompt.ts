import { daysBetween } from "./dates";

type PromptTask = {
  title: string;
  description: string;
  deadline: string;
  added: string;
  done: boolean;
  progress: number;
  files?: { name: string; driveId: string }[];
};

function timing(deadline: string, today: string) {
  const n = daysBetween(today, deadline);
  if (n === 0) return "due today";
  if (n === 1) return "due tomorrow";
  if (n > 1) return `${n} days left`;
  return n === -1 ? "1 day overdue" : `${-n} days overdue`;
}

/** A self-contained prompt that can be pasted straight into Claude to get help finishing a task. */
export function claudePrompt(task: PromptTask, today: string, assignees: string[]): string {
  const description = task.description.trim();
  const status = task.done
    ? "Already finished (I want to review or build on it)"
    : task.progress > 0
      ? `In progress, about ${task.progress}% done`
      : "Not started";

  const lines = [
    "You are my practical, detail-oriented assistant helping me finish a task from my to-do list. Below is everything I know about it.",
    "",
    "## The task",
    `Title: ${task.title.trim()}`,
    `Details: ${description || "(none given; ask me what you need instead of guessing)"}`,
    "",
    "## Where things stand",
    `- Today: ${today}`,
    `- Deadline: ${task.deadline} (${task.done ? "task is done" : timing(task.deadline, today)})`,
    `- Added on: ${task.added}`,
    `- Status: ${status}`,
    ...(assignees.length > 0 ? [`- Assigned to: ${assignees.join(", ")}`] : []),
    ...(task.files?.length
      ? [
          "",
          "## Attached files",
          "These are private files in Google Drive. Open the ones you need with your Google Drive connector before answering. If you can't open one, tell me and don't guess what's in it.",
          ...task.files.map((f) => `- ${f.name}: https://drive.google.com/file/d/${f.driveId}/view`),
        ]
      : []),
    "",
    "## What I want from you",
    "1. Restate the task in one or two sentences so I can confirm you understood it. If something essential is missing or ambiguous, list at most 3 short questions first and wait for my answers before going on.",
    "2. Define what \"done\" looks like: concrete acceptance criteria I can check off.",
    "3. Break the work into small, ordered steps. For each step give a rough time estimate, and mark which steps I could skip or defer if time is tight.",
    task.done
      ? "4. Since this is already finished, suggest how to verify the result and what follow-ups, if any, are worth doing."
      : `4. Fit the plan to the deadline${task.progress > 0 ? " and to the work already done" : ""}: say what to do first, and flag clearly if the deadline looks unrealistic and what to cut.`,
    "5. Point out risks, blockers and dependencies I might overlook, and how to handle each.",
    "6. Where you can do part of the work directly (a draft, code, an outline, a checklist, a message), do it now instead of just describing it.",
    "",
    "## Format",
    "Be concise and specific. Use headings and numbered lists, no filler. End with the single next action I should take right now.",
  ];
  return lines.join("\n");
}
