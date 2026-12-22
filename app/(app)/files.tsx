"use client";

import { useState } from "react";
import { removeAttachment } from "@/lib/attachment-actions";
import { fileSize, type Attachment } from "@/lib/files";
import { Icon } from "./nav-link";

/** A link that opens or downloads one attachment. */
export function FileLink({ file }: { file: Attachment }) {
  return (
    <a
      href={`/api/files/${file.id}`}
      target="_blank"
      rel="noreferrer"
      draggable={false} // otherwise dragging the link would drag the task around it
      title={`${file.name} (${fileSize(file.size)})`}
      className="inline-flex max-w-full items-center gap-1 rounded border border-black/10 bg-black/[0.03] px-2 py-0.5 align-bottom text-xs text-indigo-700 hover:bg-indigo-50"
    >
      <span className="shrink-0">
        <Icon name="paperclip" size={12} />
      </span>
      <span className="truncate">{file.name}</span>
    </a>
  );
}

export function UploadStatus({ name, percent }: { name: string; percent: number }) {
  return (
    <p role="status" className="truncate text-xs text-zinc-500">
      Uploading {name}… {percent}%
    </p>
  );
}

/** Remove button that asks for a second click. */
export function RemoveFile({ file, onRemoved, onError }: { file: Attachment; onRemoved: () => void; onError: (e: string) => void }) {
  const [state, setState] = useState<"idle" | "confirm" | "busy">("idle");
  return (
    <button
      type="button"
      disabled={state === "busy"}
      onBlur={() => setState((s) => (s === "confirm" ? "idle" : s))}
      onClick={async () => {
        if (state === "idle") return setState("confirm");
        setState("busy");
        const result = await removeAttachment(file.id).catch(() => ({ error: "Couldn't remove the file." }));
        if (result.error) {
          onError(result.error);
          setState("idle");
        } else onRemoved();
      }}
      aria-label={`Remove ${file.name}`}
      className="shrink-0 rounded px-2 py-0.5 text-xs text-red-600 hover:bg-red-50 disabled:opacity-60"
    >
      {state === "idle" ? "Remove" : state === "confirm" ? "Click again to remove" : "Removing..."}
    </button>
  );
}
