import type { BillPageCtx } from "../bill-page-data";
import { Markdown } from "@/components/Markdown";
import { mdToPlainText } from "@/lib/markdown";
import { AudioReader } from "@/components/AudioReader";

export function TakebackPlaybook({ ctx }: { ctx: BillPageCtx }) {
  const { bill } = ctx;
  return (
    <>
      {/* Takeback playbook — editorial content for enacted-ban + imminent-ban
          bills. Two sections: who pushed the ban (opposition_summary_md) and
          the concrete plan to repeal (repeal_plan_md). Rendered as a single
          composite section so the analytical context and the action plan stay
          adjacent. Only fires when at least one column is populated, which is
          by-design only for the 7 banning states + imminent TN. */}
      {(bill.opposition_summary_md || bill.repeal_plan_md) && (
        <details open className="group mb-6 rounded-lg border-2 border-amber-700/40 bg-gradient-to-br from-zinc-950/60 to-amber-950/15 p-5">
          <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-2 [&::-webkit-details-marker]:hidden">
            <span className="inline-block text-[10px] text-amber-300/70 transition-transform group-open:rotate-90">▸</span>
            <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-amber-300">
              🎯 Takeback intel
            </span>
            <span className="text-[10px] text-zinc-500">
              who pushed this · what the political trail looks like · how to repeal
            </span>
          </summary>
          <p className="mt-3 text-[11px] leading-relaxed text-zinc-400">
            Editorial-curated political-action intel for this {bill.status === "enacted" ? "enacted ban" : "imminent ban"}. Sources, named legislators, and a phased repeal plan. Most of the work of repealing a state ban is naming the right allies and constraints — that&apos;s what this section is for.
          </p>

          {bill.opposition_summary_md && (
            <div className="mt-4 rounded-md border border-red-800/40 bg-red-950/15 p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-red-300">
                  ⚠ Who pushed this ban
                </p>
                <AudioReader
                  id={`bill-${bill.id}-opposition`}
                  text={mdToPlainText(bill.opposition_summary_md)}
                  label="Listen"
                  compact
                />
              </div>
              <Markdown>{bill.opposition_summary_md}</Markdown>
            </div>
          )}

          {bill.repeal_plan_md && (
            <div className="mt-4 rounded-md border border-emerald-800/40 bg-emerald-950/15 p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                  🛠 Repeal action plan
                </p>
                <AudioReader
                  id={`bill-${bill.id}-repeal`}
                  text={mdToPlainText(bill.repeal_plan_md)}
                  label="Listen"
                  compact
                />
              </div>
              <Markdown>{bill.repeal_plan_md}</Markdown>
            </div>
          )}

          <p className="mt-4 text-[10px] uppercase tracking-wider text-zinc-600">
            Editorial — submit corrections + additional intel via the &quot;Add local intel&quot; button on the people-of-interest section below.
          </p>
        </details>
      )}

    </>
  );
}
