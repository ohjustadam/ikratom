import type { StateCtx } from "../state-ctx";
import Link from "@/components/Link";
import { SignUpNudge } from "@/components/SignUpNudge";
import { EnablePushNudge } from "@/components/EnablePushNudge";
export function TakebackAndNudges({ ctx }: { ctx: StateCtx }) {
  const { codeUpper, stateName, takebackBill } = ctx;
  return (
    <>
      {/* Takeback intel banner — fires only for the 7 banning states
          (where opposition_summary_md is editorially populated). Surfaces
          the curated repeal plan directly from the state landing so an
          organizer in AL/AR/IN/RI/VT/WI/TN sees it without clicking
          through to /banned first. */}
      {takebackBill && (
        <Link
          href={`/bills/${takebackBill.id}`}
          className="mb-6 block rounded-lg border-2 border-amber-700/50 bg-amber-950/15 p-4 hover:border-amber-400"
        >
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
              🎯 Takeback plan
            </span>
            <span className="text-[10px] text-zinc-500">
              {takebackBill.status === "passed_chamber" ? "imminent ban" : "enacted ban"} · {takebackBill.bill_number}
            </span>
          </div>
          <p className="mt-1 text-sm font-semibold text-zinc-100">
            {stateName} has curated repeal intel — who pushed the ban + named legislators + phased action plan
          </p>
          <p className="mt-1 text-[11px] text-amber-300">Open the full plan →</p>
        </Link>
      )}

      {/* Signup nudge — only renders for anonymous visitors. The state
          hub is a high-intent surface (someone deliberately landed on
          /states/TX), so the value prop is concrete: be the first TX
          advocate notified when something happens. */}
      <SignUpNudge context="state" stateCode={codeUpper} className="mb-8" />
      <EnablePushNudge context="state" stateCode={codeUpper} className="mb-8" />

    </>
  );
}