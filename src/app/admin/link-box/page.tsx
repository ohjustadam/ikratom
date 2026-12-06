import { redirect } from "next/navigation";
import { getAdminContext } from "@/modules/admin/actions";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { outcomeWords, healthChecks } from "./words";

export const metadata = { title: "Admin" };
export const dynamic = "force-dynamic";

/**
 * /admin/link-box — "Share it health" (Share it v2, migration 0345). How the
 * smart link box is used, what went wrong, and the daily self-check, so the
 * owner can see it working without a developer. Access is checked first: a
 * layout cannot protect a page (AGENTS.md pitfall 9).
 */
type Row = { day: string; outcome: string; n: number };
type Log = { at: string; outcome: string; stage: string | null; detail: string | null; host: string | null };

export default async function LinkBoxHealthPage() {
  const ctx = await getAdminContext({ require: "moderate_intel_queue" });
  if (!ctx.ok) redirect("/dashboard");
  const sb = createServiceRoleClient();
  const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const since7 = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const [daily, log, health, run, asks] = await Promise.all([
    sb.from("link_box_daily").select("day, outcome, n").gte("day", since30).limit(1000),
    sb.from("link_box_log").select("at, outcome, stage, detail, host").order("at", { ascending: false }).limit(25),
    sb.rpc("link_box_health"),
    sb.from("scraper_runs").select("finished_at, status, notes").eq("source", "check_link_box").order("finished_at", { ascending: false }).limit(1).maybeSingle(),
    sb.from("link_box_sharers").select("alert_id, policy_alerts(title, moderation_status, campaign_id)").eq("campaign_requested", true).gte("shared_at", `${since30}T00:00:00Z`).limit(200),
  ]);

  const totals = new Map<string, { d7: number; d30: number }>();
  for (const r of (daily.data ?? []) as Row[]) {
    const t = totals.get(r.outcome) ?? { d7: 0, d30: 0 };
    t.d30 += r.n; if (r.day >= since7) t.d7 += r.n;
    totals.set(r.outcome, t);
  }
  const rows = [...totals.entries()].sort((a, b) => b[1].d30 - a[1].d30);
  const sum7 = rows.reduce((s, [, t]) => s + t.d7, 0);
  const openAsks = new Map<string, { title: string; n: number }>();
  for (const a of (asks.data ?? []) as unknown as { alert_id: string; policy_alerts: { title: string; moderation_status: string; campaign_id: string | null } | null }[]) {
    if (!a.policy_alerts || a.policy_alerts.campaign_id || a.policy_alerts.moderation_status !== "approved") continue;
    const e = openAsks.get(a.alert_id) ?? { title: a.policy_alerts.title, n: 0 };
    e.n++; openAsks.set(a.alert_id, e);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10 sm:px-6">
      <a href="/admin/intel-queue" className="text-xs text-zinc-500 hover:text-emerald-400">← Intel queue</a>
      <header>
        <h1 className="text-3xl font-bold">Share it health</h1>
        <p className="mt-1 text-zinc-400">{sum7} answers from the link box in the last 7 days. Counts only: no member names, no full links.</p>
      </header>

      <section>
        <h2 className="text-xl font-semibold">Self-check</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {healthChecks(health.data as Record<string, unknown> | null).map((c) => (
            <li key={c.label} className={c.ok ? "text-emerald-300" : "text-red-300"}>{c.ok ? "✓" : "✗"} {c.label}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-zinc-500">
          Daily job: {run.data ? `${new Date(run.data.finished_at as string).toLocaleString()} · ${run.data.status} · ${run.data.notes ?? ""}` : "has not run yet."}
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold">What the box answered</h2>
        {rows.length === 0 ? <p className="mt-2 text-zinc-500">Nothing yet in the last 30 days.</p> : (
          <table className="mt-2 w-full text-sm">
            <thead className="text-left text-zinc-500"><tr><th className="py-1">Answer</th><th>7 days</th><th>30 days</th></tr></thead>
            <tbody>{rows.map(([o, t]) => (
              <tr key={o} className="border-t border-zinc-900"><td className="py-1">{outcomeWords(o)}</td><td>{t.d7}</td><td>{t.d30}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>

      {openAsks.size > 0 && (
        <section>
          <h2 className="text-xl font-semibold">Campaign requests on live alerts</h2>
          <ul className="mt-2 space-y-1 text-sm">{[...openAsks.entries()].map(([id, a]) => (
            <li key={id}><a href={`/alerts/${id}`} className="text-emerald-400 hover:underline">{a.title}</a> · {a.n} ask{a.n === 1 ? "" : "s"}</li>
          ))}</ul>
        </section>
      )}

      <section>
        <h2 className="text-xl font-semibold">Debug log</h2>
        <p className="text-xs text-zinc-500">Errors and slow AI readings only. Kept 14 days.</p>
        {(log.data ?? []).length === 0 ? <p className="mt-2 text-zinc-500">Nothing logged.</p> : (
          <ul className="mt-2 space-y-1 font-mono text-xs text-zinc-300">{((log.data ?? []) as Log[]).map((l, i) => (
            <li key={i}>{new Date(l.at).toLocaleString()} · {outcomeWords(l.outcome)} · {l.stage ?? "-"} · {l.host ?? "-"} · {l.detail ?? ""}</li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}
