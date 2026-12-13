"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveIntelTip, rejectIntelTip } from "@/modules/alerts/actions";
import { US_STATE_CODES } from "@/lib/state-names";

const KIND_OPTIONS: { id: string; label: string }[] = [
  { id: "bill_event", label: "Bill / ordinance" },
  { id: "bop_hearing", label: "Pharmacy board" },
  { id: "ag_enforcement", label: "AG enforcement" },
  { id: "fda_action", label: "FDA action" },
  { id: "dea_action", label: "DEA action" },
  { id: "news_break", label: "News break" },
];
const SEVERITY_OPTIONS = ["watch", "alert", "critical"] as const;
type Severity = (typeof SEVERITY_OPTIONS)[number];
const PLACES = ["FED", ...US_STATE_CODES];
const SELECT = "mt-1 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs";
const LABEL = "block text-[10px] font-semibold uppercase tracking-wider text-zinc-500";

/**
 * One pending intel item's controls. Every field starts at the item's OWN value
 * and is sent only when changed: until 2026-12-12 the type always started at
 * "Bill / ordinance", so each approve silently relabeled a DEA or news story,
 * and the relabel changed its duplicate key into one that was already published.
 */
export function ModerateIntelRow({
  alertId, initialSeverity, initialActionRequired, initialKind, initialLocality,
}: {
  alertId: string;
  initialSeverity: Severity;
  initialActionRequired: boolean;
  initialKind: string;
  initialLocality: string;
}) {
  const router = useRouter();
  const [kind, setKind] = useState(initialKind);
  const [place, setPlace] = useState(initialLocality);
  const [severity, setSeverity] = useState<Severity>(initialSeverity);
  const [actionRequired, setActionRequired] = useState(initialActionRequired);
  const [msg, setMsg] = useState<{ err: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const kinds = KIND_OPTIONS.some((k) => k.id === initialKind)
    ? KIND_OPTIONS
    : [{ id: initialKind, label: `Keep: ${initialKind.replace(/_/g, " ")}` }, ...KIND_OPTIONS];
  const places = PLACES.includes(initialLocality) ? PLACES : [initialLocality, ...PLACES];

  function approve() {
    setMsg(null);
    startTransition(async () => {
      const r = await approveIntelTip({
        alertId,
        reassignKind: kind !== initialKind ? (kind as never) : undefined,
        locality: place !== initialLocality ? place : undefined,
        severity,
        actionRequired,
      });
      if ("error" in r) { setMsg({ err: true, text: r.error ?? "Failed" }); return; }
      if (r.closedAsDuplicate) setMsg({ err: false, text: r.message });
      router.refresh();
    });
  }

  function reject() {
    const note = prompt("Reason (audit log only, not sent to anyone):", "Not relevant");
    if (note === null) return;
    setMsg(null);
    startTransition(async () => {
      const r = await rejectIntelTip({ alertId, note: note.trim() || "Not relevant" });
      if ("error" in r) setMsg({ err: true, text: r.error ?? "Failed" });
      else router.refresh();
    });
  }

  return (
    <div className="rounded-md border border-zinc-800 bg-zinc-950/60 p-3">
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="block">
          <span className={LABEL}>Type</span>
          <select value={kind} onChange={(e) => setKind(e.target.value)} className={SELECT}>
            {kinds.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </label>
        <label className="block">
          <span className={LABEL}>Where</span>
          <select value={place} onChange={(e) => setPlace(e.target.value)} className={SELECT}>
            {places.map((p) => <option key={p} value={p}>{p === "FED" ? "Federal" : p}</option>)}
          </select>
        </label>
        <label className="block">
          <span className={LABEL}>Severity</span>
          <select value={severity} onChange={(e) => setSeverity(e.target.value as Severity)} className={`${SELECT} capitalize`}>
            {SEVERITY_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="flex cursor-pointer items-end gap-2">
          <input type="checkbox" checked={actionRequired} onChange={(e) => setActionRequired(e.target.checked)} className="mb-1.5 h-4 w-4 rounded border-zinc-700 bg-zinc-950" />
          <span className="pb-1.5 text-xs text-zinc-200">Also make a campaign</span>
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button onClick={approve} disabled={pending} className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">
          {pending ? "…" : "Approve + publish"}
        </button>
        <button onClick={reject} disabled={pending} className="rounded-md border border-red-900/50 px-3 py-1.5 text-xs text-red-300 hover:border-red-700 disabled:opacity-50">
          Reject
        </button>
        {msg && <span className={`text-xs ${msg.err ? "text-red-300" : "text-emerald-300"}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
