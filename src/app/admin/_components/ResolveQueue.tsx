"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  analyzeCampaignQueue, applyCampaignQueuePlan,
  analyzeIntelQueue, applyIntelQueuePlan, autoResolveQueue,
} from "@/modules/admin/queue-resolve-actions";
import type { Decision, KeptItem, PlanItem, QueueKind } from "@/modules/admin/queue-resolve-types";
import ResolveReviewPanel from "./ResolveReviewPanel";

const MAX_STEPS = 80;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tally = (a: number, r: number, s: number) => `${a} approved, ${r} rejected${s ? `, ${s} merged as duplicates` : ""}`;

/**
 * Queue resolver. Primary action = one-click FULL AUTO; secondary = "Review
 * each first" (preview panel). Both run as a series of short server steps
 * (queue-resolve-actions.ts): one request per batch of fact-checks, pausing
 * when the free AI search asks us to, so a long queue finishes instead of
 * timing out. Used on both queue pages and the /admin/moderation panel.
 */
export default function ResolveQueue({ kind, compact = false }: { kind: QueueKind; compact?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [kept, setKept] = useState<KeptItem[]>([]);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PlanItem[] | null>(null);
  const stop = useRef(false);

  const analyze = kind === "campaigns" ? analyzeCampaignQueue : analyzeIntelQueue;
  const applyPlan = kind === "campaigns" ? applyCampaignQueuePlan : applyIntelQueuePlan;
  const label = kind === "campaigns" ? "campaign reviews" : "intel queue";

  async function autoResolve() {
    if (!confirm(`Auto-resolve the ${label} now?\n\nConfident decisions are applied automatically: duplicates merged, dead bills closed, real items published (approvals can't be recalled). Anything the checker isn't sure about stays in the queue for you.`)) return;
    setBusy(true); setKept([]); stop.current = false;
    const skip: string[] = [];
    const left: KeptItem[] = [];
    let a = 0, r = 0, s = 0;
    try {
      for (let i = 0; i < MAX_STEPS && !stop.current; i++) {
        const res = await autoResolveQueue(kind, skip);
        if (!res.ok) { setMsg(res.error); return; }
        a += res.approved; r += res.rejected; s += res.superseded;
        for (const k of res.kept ?? []) { skip.push(k.id); left.push(k); }
        setKept([...left]);
        if (!res.remaining) break;
        const wait = res.waitMs ?? 0;
        setMsg(`Working: ${tally(a, r, s)} so far, ${res.remaining} still to check${wait ? `. Pausing ${Math.ceil(wait / 1000)}s for the free AI limit` : ""}…`);
        if (wait) await sleep(wait);
      }
      setMsg(`Done: ${tally(a, r, s)}.${left.length ? ` ${left.length} left for you.` : ""}${stop.current ? " (Stopped.)" : ""}`);
      router.refresh();
    } catch {
      setMsg(`Stopped by a connection error after ${tally(a, r, s)}. Run it again to finish.`);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function openReview() {
    setOpen(true); setItems(null); setMsg(null); stop.current = false;
    const got: PlanItem[] = [];
    try {
      for (let i = 0; i < MAX_STEPS && !stop.current; i++) {
        const res = await analyze(got.map((x) => x.id));
        if (!res.ok) { setItems([...got]); setMsg(res.error); return; }
        got.push(...res.items);
        setItems([...got]);
        if (!res.remaining) break;
        setMsg(`Checked ${got.length}, ${res.remaining} to go${res.waitMs ? ` (pausing ${Math.ceil(res.waitMs / 1000)}s for the free AI limit)` : ""}…`);
        if (res.waitMs) await sleep(res.waitMs);
      }
      setItems([...got]);
      setMsg(got.length ? null : "Queue is empty — nothing to resolve.");
    } catch {
      setItems([...got]);
      setMsg("A connection error stopped the check. Apply what's listed, or close and try again.");
    }
  }

  async function applyAll(list: PlanItem[]) {
    const decisions: Decision[] = list.filter((i) => i.action !== "keep")
      .map((i) => ({ id: i.id, action: i.action, reason: i.reason, supersededBy: i.supersededBy, locality: i.locality }));
    if (!decisions.length) { setMsg("No changes selected."); return; }
    setBusy(true);
    try {
      const res = await applyPlan(decisions);
      if (!res.ok) { setMsg(res.error); return; }
      setMsg(`Applied: ${tally(res.approved, res.rejected, res.superseded)}.`);
      router.refresh();
      setTimeout(() => setOpen(false), 1400);
    } catch {
      setMsg("A connection error stopped it. Refresh the page to see what was applied.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <button onClick={autoResolve} disabled={busy} className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">
          {busy ? "Resolving…" : "✨ Auto-resolve all"}
        </button>
        {busy && !open
          ? <button onClick={() => { stop.current = true; }} className="rounded-md border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-300">Stop</button>
          : <button onClick={openReview} disabled={busy} className="rounded-md border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-300 hover:border-zinc-500">Review each first</button>}
      </div>
      {!compact && !open && msg && <p className="mt-1 text-[11px] text-zinc-400">{msg}</p>}
      {!compact && !open && kept.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-[11px] text-zinc-500">
          {kept.map((k) => <li key={k.id}><span className="text-zinc-300">{k.title}</span>: {k.reason}</li>)}
        </ul>
      )}
      {open && (
        <ResolveReviewPanel
          label={label} items={items} msg={msg} busy={busy}
          onChange={setItems}
          onApply={applyAll}
          onClose={() => { stop.current = true; setOpen(false); }}
        />
      )}
    </>
  );
}
