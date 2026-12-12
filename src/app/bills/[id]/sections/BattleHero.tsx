import type { BillPageCtx } from "../bill-page-data";
import { RemindMeButton } from "@/components/RemindMeButton";
import { SignUpNudge } from "@/components/SignUpNudge";
import { EnablePushNudge } from "@/components/EnablePushNudge";
import { IntelTipForm } from "../IntelTipForm";

export function BattleHero({ ctx }: { ctx: BillPageCtx }) {
  const { bill } = ctx;
  return (
    <>
      {/* Active battle hero — shows prominently when this is an
          ongoing anti-kratom fight at the local level. Suffolk's
          tabled-resolution case is the prototype. */}
      {bill.kratom_relevance === "anti"
        && (bill.scope === "county" || bill.scope === "municipal")
        && (bill.status === "committee" || bill.status === "introduced") && (
        <section className="mb-6 rounded-lg border-2 border-red-600/60 bg-red-950/25 p-5">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-red-300">⚠ Active battle</p>
          <h2 className="mt-1 text-lg font-bold text-zinc-100">
            {bill.locality ?? bill.state} kratom ban — fight is ongoing
          </h2>
          {bill.last_action && (
            <p className="mt-2 text-sm text-zinc-300">
              <span className="text-zinc-500">Most recent:</span> {bill.last_action}
            </p>
          )}
          <p className="mt-2 text-[12px] text-zinc-400">
            This is an active local-level kratom-restriction fight. The sponsors are listed below;
            the &quot;Take action&quot; section has emails and call scripts; and the &quot;People of interest&quot; section
            below names experts, journalists, and allies who can amplify a counter-narrative.
            {bill.locality?.includes("Suffolk") && " — Vote was tabled; we are watching the next General Meeting agenda automatically."}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <RemindMeButton
              targetKind="bill"
              targetId={bill.id}
              defaultTitle={`Check ${bill.state} ${bill.bill_number} status`}
              defaultMessage={`Tabled / pending. Re-check site for next-meeting date.`}
            />
            <IntelTipForm
              billId={bill.id}
              billTitle={bill.title ?? bill.bill_number}
              billState={bill.state}
              billLocality={bill.locality}
            />
          </div>
        </section>
      )}

      {/* Signup nudge for anonymous visitors. Bills are high-intent
          — someone reading a specific bill detail is the ideal target
          for "get pushed when this bill changes status". */}
      <SignUpNudge context="bill" stateCode={bill.state} className="mb-6" />
      <EnablePushNudge context="bill" stateCode={bill.state} className="mb-6" />
    </>
  );
}
