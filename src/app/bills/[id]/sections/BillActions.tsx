import type { BillPageCtx } from "../bill-page-data";
import Link from "@/components/Link";
import { ActionsTakenLine, FederalEmailOfficials } from "../BillViewerSections";

export function BillActions({ ctx }: { ctx: BillPageCtx }) {
  const { bill, campaigns, billAlerts, billStance } = ctx;
  return (
    <>
      {/* ── Action + reference group: Take action / past campaigns /
          official abstracts / official versions — placed ABOVE the full
          bill text per owner spec (2026-06-11), reference boxes
          collapsible for small screens. ── */}

      {/* Linked campaigns */}
      {campaigns.length > 0 && campaigns.some((c) => c.active) && (
        <section className="mb-6 rounded-lg border-2 border-emerald-700/50 bg-gradient-to-br from-emerald-950/30 to-zinc-950/40 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-emerald-300">
            Take action
          </h2>
          <ul className="mt-3 space-y-2">
            {campaigns
              .filter((c) => c.active)
              .map((c) => (
                <li key={c.id}>
                  <a
                    href={`/campaigns/${c.slug}`}
                    className="flex items-center justify-between gap-3 rounded-md border border-emerald-700/40 bg-emerald-950/20 px-4 py-3 hover:border-emerald-500"
                  >
                    <span className="text-sm font-medium text-zinc-100">{c.title}</span>
                    <span className="text-xs text-emerald-300">Open campaign →</span>
                  </a>
                </li>
              ))}
          </ul>
          <ActionsTakenLine billId={bill.id} />
        </section>
      )}

      {/* Email your officials about this bill — direct action outside a
          campaign. Pick a target group (all Representatives / all Senators /
          the executive trio for a state bill; your U.S. delegation for a
          federal bill) → AI-drafted, personalized letter → send via
          Gmail/Outlook/mail app. Recipients are always populated (fixes the
          empty-"To" the old alert-response panel produced on bill pages). */}
      {/* Federal "email your officials" needs the reader's own delegation, so it
          is fetched client-side. State/local scopes are viewer-independent and
          render from the cached snapshot elsewhere on this page. */}
      <FederalEmailOfficials billId={bill.id} stance={billStance} />

      {/* Alerts for this bill. (The old empty-recipient DraftResponsePanel was
          removed from bill pages — the "Email your officials" section above is
          the working, recipient-populated send. DraftResponsePanel still lives
          on /alerts/[id] for genuine regulatory public-comment.) */}
      {(billAlerts.length > 0 || bill.active === true) && (
        <section id="draft-response" className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
            📡 Alerts &amp; your response
          </h2>
          {billAlerts.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {billAlerts.map((a) => (
                <li key={a.id}>
                  <Link
                    href={`/alerts/${a.id}`}
                    className="flex flex-wrap items-baseline gap-2 rounded-md border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs hover:border-emerald-600/60"
                  >
                    <span>
                      {a.severity === "critical" ? "🚨" : a.severity === "alert" ? "⚠️" : "👁"}
                    </span>
                    <span className="font-medium text-zinc-100">{a.title.slice(0, 110)}</span>
                    <span className="ml-auto text-[10px] text-zinc-500">
                      {new Date(a.occurs_at ?? a.created_at).toLocaleDateString()}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {billAlerts[0] ? (
            <p className="mt-3 text-xs text-zinc-400">
              Open an alert above to draft a public-comment response — or use{" "}
              <a href="#email-officials" className="text-emerald-400 hover:underline">✉ Email your officials</a>{" "}
              above to write the officials deciding this bill directly.
            </p>
          ) : (
            <p className="mt-3 text-xs text-zinc-400">
              No alerts yet for this bill. Spotted movement we missed?{" "}
              <Link href="/alerts/submit" className="text-emerald-400 hover:underline">
                Submit intel →
              </Link>
            </p>
          )}
        </section>
      )}

      {/* Inactive linked campaigns (legacy, for transparency) */}
      {campaigns.some((c) => !c.active) && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <details>
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300">
              Past campaigns for this bill (inactive) ▾
            </summary>
            <ul className="mt-2 space-y-1">
              {campaigns
                .filter((c) => !c.active)
                .map((c) => (
                  <li key={c.id} className="text-xs text-zinc-500">
                    <span className="font-mono">{c.slug}</span>
                    <span className="ml-2 text-zinc-600">
                      created {new Date(c.created_at).toLocaleDateString()}
                    </span>
                  </li>
                ))}
            </ul>
          </details>
        </section>
      )}

    </>
  );
}
