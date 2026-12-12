import { redirect } from "next/navigation";
import { getAdminContext } from "@/modules/admin/actions";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { AddressReportRow, type AddressReportItem } from "./AddressReportRow";

export const metadata = { title: "Admin · Address reports" };
export const dynamic = "force-dynamic";

/**
 * Members report an official whose auto-reply asks to be written at another
 * address (PJ round 5, bug 11; migration 0347). Nothing changes until an
 * admin applies a report here. Reporters stay anonymous on this page: only
 * how many members sent the same address is shown.
 */
export default async function AddressReportsPage() {
  const ctx = await getAdminContext({ require: "edit_legislators" });
  if (!ctx.ok) redirect("/dashboard");

  const svc = createServiceRoleClient();
  const { data: reports } = await svc
    .from("official_address_corrections")
    .select("id, legislator_id, reported_email, note, created_at")
    .eq("status", "open")
    .order("created_at", { ascending: true })
    .limit(200);
  const rows = (reports ?? []) as { id: string; legislator_id: string; reported_email: string; note: string | null; created_at: string }[];
  const ids = [...new Set(rows.map((r) => r.legislator_id))];
  const { data: legs } = ids.length
    ? await svc.from("legislators").select("id, full_name, state, role, district, email").in("id", ids)
    : { data: [] };
  const legById = new Map(((legs ?? []) as { id: string; full_name: string; state: string; role: string; district: string | null; email: string | null }[]).map((l) => [l.id, l]));

  // One card per official + address; several members may report the same one.
  const items = new Map<string, AddressReportItem>();
  for (const r of rows) {
    const key = `${r.legislator_id}|${r.reported_email}`;
    const leg = legById.get(r.legislator_id);
    const cur = items.get(key);
    if (cur) {
      cur.reporters += 1;
      if (r.note && cur.notes.length < 3) cur.notes.push(r.note);
      continue;
    }
    items.set(key, {
      id: r.id,
      legislatorId: r.legislator_id,
      official: leg ? `${leg.full_name} (${leg.state} ${leg.role.replace(/_/g, " ")}${leg.district ? ` ${leg.district}` : ""})` : "Unknown official",
      currentEmail: leg?.email ?? null,
      reportedEmail: r.reported_email,
      notes: r.note ? [r.note] : [],
      reporters: 1,
      firstAt: r.created_at,
    });
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
      <a href="/admin" className="text-xs text-zinc-500 hover:text-emerald-400">← Admin</a>
      <h1 className="mt-2 text-3xl font-bold">Address reports</h1>
      <p className="mt-2 text-sm text-zinc-400">
        Members report an official whose auto-reply asks to be written at another address. Check the reply&apos;s
        wording, then apply or dismiss. Applying switches the official&apos;s email, keeps the old one from coming
        back on the next sync, and lets members who wrote to the old inbox send again.
      </p>
      {items.size === 0 ? (
        <p className="mt-8 text-sm text-zinc-500">No open reports.</p>
      ) : (
        <ul className="mt-6 space-y-3">
          {[...items.values()].map((it) => <AddressReportRow key={it.id} item={it} />)}
        </ul>
      )}
    </div>
  );
}
