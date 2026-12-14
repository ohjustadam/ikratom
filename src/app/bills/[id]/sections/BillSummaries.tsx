import type { BillPageCtx } from "../bill-page-data";
import { BillFullText } from "../BillFullText";

export function BillSummaries({ ctx }: { ctx: BillPageCtx }) {
  const { bill } = ctx;
  return (
    <>
      {/* Official abstract, from the database */}
      {bill.summary && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <details open>
            <summary className="cursor-pointer text-sm font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300">
              Official abstract
            </summary>
            <p className="mt-2 whitespace-pre-line text-sm text-zinc-300">{bill.summary}</p>
          </details>
        </section>
      )}

      {/* Official versions + sources (slim — patterns/momentum stay below) */}
      <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
        <details open>
          <summary className="cursor-pointer text-sm font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300">
            Official bill versions &amp; sources
          </summary>
          <div className="mt-3 space-y-2">
            <p className="text-sm text-zinc-400">
              We don&apos;t have direct version links cached. Use the source link
              below to navigate to the official bill text.
            </p>
          </div>
        </details>
      </section>

      {/* Full bill text — every captured version, switchable via tabs.
          Lets readers compare introduced vs amended versions on-site
          instead of bouncing to the state portal. */}
      {bill.bill_text_versions && bill.bill_text_versions.length > 0 && (
        <BillFullText versions={bill.bill_text_versions} />
      )}

    </>
  );
}
