import type { BillPageCtx } from "../bill-page-data";
import { BillTimeline } from "../BillTimeline";
import { YourRepDecidingThisBill } from "../YourRepDecidingThisBill";
import { SessionEndedNotice } from "../SessionEndedNotice";
import { BillLocalActionCard } from "../BillLocalActionCard";

export function StatusNotices({ ctx }: { ctx: BillPageCtx }) {
  const { bill, currentCommitteeName, localOfficials, alertSourceUrl, daysSinceAction, isStale, sessionEnded } = ctx;
  return (
    <>
      {/* "YOUR REP IS DECIDING THIS BILL" — district-level urgency.
          When the bill is in a committee that one of the user's reps
          sits on, this is the highest-leverage moment for that user.
          Renders silently when not applicable (no committee data,
          not signed in, wrong state, no rep match). */}
      <YourRepDecidingThisBill
        billId={bill.id}
        billState={bill.state}
        currentCommitteeName={currentCommitteeName}
      />

      {/* Per-bill timeline — surfaces the legislative-journey stage tracker
          + full action history. Lobbyists know the planned next-step
          calendar; this gives advocates the same intel + a status badge. */}
      <BillTimeline billId={bill.id} currentStatus={bill.status} billActive={(bill as { active?: boolean | null }).active === true && !sessionEnded} />

      {/* The session flag is a fact; the stale warning below is only a guess
          from silence, so it steps aside when the fact is known. */}
      {sessionEnded && <SessionEndedNotice state={bill.state} lastAction={bill.last_action} />}

      {/* Stale warning — most important for SB-1639-style problems */}
      {isStale && !sessionEnded && (
        <div className="mb-6 rounded-lg border border-amber-700/50 bg-amber-950/20 p-4 text-sm">
          <p className="font-semibold text-amber-300">
            ⚠ This bill appears to be from a closed legislative session
          </p>
          <p className="mt-1 text-amber-200/80">
            No legislative activity in {daysSinceAction} days. Most US state sessions
            run 12 months or less, so a bill silent for over a year has almost
            certainly died when its session ended. Emailing legislators about
            dead bills wastes their attention. Verify with the official source
            below before taking action — and if a successor bill exists in the
            current session, search for that instead.
          </p>
        </div>
      )}

      {/* Local action playbook — for city/county ordinances where the
          intel didn't come from LegiScan. Calendar buttons, mailto:
          public-comment links, dial-in numbers, join URLs, officials.
          Renders only when scope is municipal/county AND the AI
          extractor populated local_meta. State bills skip this and go
          straight to Substance Impact. */}
      {(bill.scope === "municipal" || bill.scope === "county") && bill.local_meta && (
        <BillLocalActionCard
          meta={bill.local_meta}
          billId={bill.id}
          billTitle={bill.title ?? ""}
          billState={bill.state}
          billLocality={bill.locality}
          agendaItemNumber={bill.local_meta.agenda_item_number}
          officials={localOfficials}
          sourceUrl={alertSourceUrl}
        />
      )}

    </>
  );
}
