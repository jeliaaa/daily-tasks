"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

const STEP = 5;

/**
 * A task's progress. With `onChange` it is a slider that saves when released;
 * without it, a read-only bar. Finished tasks always show 100%.
 */
export function ProgressBar({
  title,
  progress,
  done,
  onChange,
}: {
  title: string;
  progress: number;
  done: boolean;
  onChange?: (progress: number) => void;
}) {
  // The value under the thumb while it is being moved, before it is saved.
  const [draft, setDraft] = useState<number | null>(null);
  const value = done ? 100 : (draft ?? progress);
  const editable = !done && onChange !== undefined;
  const slider = useRef<HTMLInputElement>(null);

  // React's onChange fires on every movement; the native "change" event only on release.
  useEffect(() => {
    const input = slider.current;
    if (!input || !onChange) return;
    const save = () => {
      setDraft(null);
      onChange(Number(input.value));
    };
    input.addEventListener("change", save);
    return () => input.removeEventListener("change", save);
  }, [onChange, editable]);

  const fill = done ? "var(--color-emerald-500)" : "var(--color-indigo-600)";

  return (
    <div className="mt-2 flex items-center gap-2">
      {editable ? (
        <input
          ref={slider}
          type="range"
          min={0}
          max={100}
          step={STEP}
          value={value}
          onChange={(e) => setDraft(Number(e.target.value))}
          aria-label={`Progress of ${title}`}
          aria-valuetext={`${value}%`}
          title="Drag to set progress"
          className="progress-slider min-w-0 flex-1"
          style={{ "--progress": `${value}%`, "--fill": fill } as CSSProperties}
        />
      ) : (
        <div
          role="progressbar"
          aria-label={`Progress of ${title}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-black/10"
        >
          <div className="h-full rounded-full" style={{ width: `${value}%`, background: fill }} />
        </div>
      )}
      <span className="w-9 shrink-0 text-right text-xs tabular-nums text-zinc-500">{value}%</span>
    </div>
  );
}
