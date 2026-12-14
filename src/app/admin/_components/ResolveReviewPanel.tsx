"use client";

import type { PlanItem, ProposedAction } from "@/modules/admin/queue-resolve-types";

const ACTIONS: ProposedAction[] = ["approve", "reject", "supersede", "keep"];
const CONF: Record<PlanItem["confidence"], string> = { high: "text-emerald-400", medium: "text-amber-400", low: "text-zinc-500" };

/** The "Review each first" pop-up: every proposal with its reason, editable, then one Apply. */
export default function ResolveReviewPanel({
  label, items, msg, busy, onChange, onApply, onClose,
}: {
  label: string;
  items: PlanItem[] | null;
  msg: string | null;
  busy: boolean;
  onChange: (items: PlanItem[]) => void;
  onApply: (items: PlanItem[]) => void;
  onClose: () => void;
}) {
  const counts = (items ?? []).reduce<Record<string, number>>((a, i) => ({ ...a, [i.action]: (a[i.action] ?? 0) + 1 }), {});
  const setAction = (id: string, action: ProposedAction) =>
    items && onChange(items.map((i) => (i.id === id ? { ...i, action } : i)));

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4">
      <div className="mt-8 w-full max-w-3xl rounded-lg border border-zinc-800 bg-zinc-950 p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-zinc-100">Review {label}</h2>
          <button onClick={onClose} className="text-zinc-500 hover:text-zinc-300" aria-label="Close">✕</button>
        </div>
        <p className="mt-1 text-xs text-zinc-500">Web fact-checked proposals (free-tier AI). Adjust any row, then apply.</p>
        {!items && <p className="py-10 text-center text-sm text-zinc-400">Analyzing + fact-checking…</p>}
        {items && items.length > 0 && (
          <>
            <div className="mt-3 flex flex-wrap gap-3 text-xs">
              <span className="text-emerald-400">{counts.approve ?? 0} approve</span>
              <span className="text-red-400">{counts.reject ?? 0} reject</span>
              <span className="text-amber-400">{counts.supersede ?? 0} supersede</span>
              <span className="text-zinc-500">{counts.keep ?? 0} keep</span>
            </div>
            <div className="mt-3 max-h-[55vh] space-y-2 overflow-y-auto pr-1">
              {items.map((i) => (
                <div key={i.id} className="rounded-md border border-zinc-800 bg-zinc-900/40 p-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-zinc-200">{i.title}</p>
                      <p className="text-[11px] text-zinc-500">{i.subtitle} · <span className={CONF[i.confidence]}>{i.confidence} confidence</span></p>
                      <p className="mt-0.5 text-[11px] text-zinc-400">{i.reason}</p>
                    </div>
                    <select value={i.action} onChange={(e) => setAction(i.id, e.target.value as ProposedAction)} className="shrink-0 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1 text-xs text-zinc-200">
                      {ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="mt-4 flex items-center justify-between gap-3">
          <span className="text-xs text-zinc-400">{msg}</span>
          {items && items.length > 0 && (
            <button onClick={() => onApply(items)} disabled={busy} className="shrink-0 rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">
              {busy ? "Applying…" : "Apply all"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
