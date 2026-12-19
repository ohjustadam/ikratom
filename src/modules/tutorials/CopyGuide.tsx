"use client";

import { useState } from "react";
import { guideBySlug, SHOTS } from "./guides";

/** A guide as plain text for a post somewhere else: no links, no web address. */
export function guideAsText(slug: string): string {
  const g = guideBySlug(slug);
  if (!g) return "";
  const steps = g.steps.map((s, i) => [
    `${i + 1}. ${s.title}`,
    s.body,
    ...(s.list ?? []).map((x) => `- ${x}`),
    ...(s.shot ? [`(Picture: ${SHOTS[s.shot].title})`] : []),
  ].join("\n"));
  return [g.title, g.summary, ...steps].join("\n\n");
}

export function CopyGuide({ slug }: { slug: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard.writeText(guideAsText(slug)).then(() => setState("done"), () => setState("failed"))}
      className="inline-flex min-h-11 items-center rounded-md border border-zinc-700 px-4 text-sm text-zinc-200 hover:border-emerald-500 hover:text-emerald-300"
    >
      <span aria-live="polite">{state === "done" ? "✓ Copied" : state === "failed" ? "Couldn't copy. Open the guide instead" : "Copy the words"}</span>
    </button>
  );
}
