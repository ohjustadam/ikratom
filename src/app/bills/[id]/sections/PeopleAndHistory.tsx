import type { BillPageCtx } from "../bill-page-data";
import { IntelTipForm } from "../IntelTipForm";
import { EmailOfficialButton } from "@/modules/compose/EmailOfficialButton";
import { StanceChips, roleMeta, orderedDisplayRoles, displayRole, type StanceValue } from "@/lib/stakeholder-stance";
import type { StakeholderRow } from "../bill-types";

export function PeopleAndHistory({ ctx }: { ctx: BillPageCtx }) {
  const { bill, stakeholders, detail } = ctx;
  return (
    <>
      {/* Sponsors */}
      {detail?.sponsorships && detail.sponsorships.length > 0 && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-500">
            Sponsors
          </h2>
          <ul className="mt-3 grid gap-1 sm:grid-cols-2">
            {detail.sponsorships.map((s, i) => (
              <li key={i} className="text-sm text-zinc-300">
                {s.primary && <span className="text-emerald-400">★ </span>}
                {s.name}
                {s.party && <span className="ml-2 text-zinc-500">({s.party})</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* People of interest (bill_stakeholders) — NEUTRAL TRACKER (mig 0243).
          Each figure's documented position on the natural leaf and on 7-OH,
          with evidence. No ally/opponent verdict; grouped by neutral role. */}
      {stakeholders.length > 0 && (() => {
        const grouped = new Map<string, StakeholderRow[]>();
        for (const s of stakeholders) {
          const dr = displayRole(s.role_type);
          if (!grouped.has(dr)) grouped.set(dr, []);
          grouped.get(dr)!.push(s);
        }
        const order = orderedDisplayRoles(stakeholders.map(s => s.role_type));
        return (
          <section className="mb-6 rounded-lg border border-violet-700/30 bg-zinc-950/40 p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-violet-300">
                People of interest ({stakeholders.length})
              </h2>
              <IntelTipForm
                billId={bill.id}
                billTitle={bill.title ?? bill.bill_number}
                billState={bill.state}
                billLocality={bill.locality}
              />
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              Named figures tied to this bill, with each one&apos;s <strong className="text-zinc-300">documented position</strong> on the natural leaf and on 7-OH (two separate axes, with sources). We state where people stand as fact — not as &quot;ally&quot; or &quot;opponent.&quot; Submit intel with the button above to grow this list.
            </p>
            <div className="mt-4 space-y-3">
              {order.flatMap(role => {
                const rows = grouped.get(role) ?? [];
                if (rows.length === 0) return [];
                const meta = roleMeta(role);
                return [(
                  <div key={role} className={`rounded-md border p-3 ${meta.cls}`}>
                    <p className={`mb-2 text-[11px] font-semibold uppercase tracking-wider ${meta.valueCls}`}>
                      {meta.emoji} {meta.label} ({rows.length})
                    </p>
                    <ul className="space-y-2">
                      {rows.map(s => (
                        <li key={s.id} className="text-[12px]">
                          <p className="font-semibold text-zinc-100">{s.name}</p>
                          {(s.title || s.organization) && (
                            <p className="text-[11px] text-zinc-400">
                              {s.title}{s.title && s.organization ? " · " : ""}{s.organization}
                            </p>
                          )}
                          <StanceChips
                            leafStance={s.leaf_stance as StanceValue}
                            sevenOhStance={s.seven_oh_stance as StanceValue}
                            leafUrl={s.leaf_evidence_url}
                            sevenOhUrl={s.seven_oh_evidence_url}
                            summary={s.stance_summary}
                          />
                          <p className="mt-1 text-[11px] leading-snug text-zinc-300">{s.reasoning}</p>
                          {(s.email || s.phone || s.website || s.twitter_handle || s.linkedin_url) && (
                            <p className="mt-1 flex flex-wrap gap-2 text-[10px]">
                              <EmailOfficialButton
                                official={{ id: null, name: s.name, title: s.title, email: s.email, website: s.website }}
                                context={{ kind: "stakeholder", billId: bill.id }}
                                source="bill_stakeholder"
                                variant="inline"
                              />
                              {s.phone && <a href={`tel:${s.phone}`} className="text-emerald-400 hover:underline">{s.phone}</a>}
                              {s.website && <a href={s.website} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">website</a>}
                              {s.twitter_handle && <a href={`https://twitter.com/${s.twitter_handle.replace(/^@/, "")}`} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">@{s.twitter_handle.replace(/^@/, "")}</a>}
                              {s.linkedin_url && <a href={s.linkedin_url} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">LinkedIn</a>}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )];
              })}
            </div>
          </section>
        );
      })()}

      {/* Action history */}
      {detail?.actions && detail.actions.length > 0 && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-500">
            Action history
          </h2>
          <ol className="mt-3 space-y-2">
            {detail.actions.slice(0, 30).map((a, i) => (
              <li key={i} className="text-xs text-zinc-300">
                <span className="font-mono text-zinc-500">{a.date}</span>
                {" — "}
                <span>{a.description}</span>
                {a.organization?.name && (
                  <span className="ml-1 text-zinc-600">({a.organization.name})</span>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

    </>
  );
}
