"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "@/components/Link";
import { OfficialAvatar } from "@/components/OfficialAvatar";
import { EmailOfficialButton } from "@/modules/compose/EmailOfficialButton";
import { partyLetter, telHref, type CommitteeOfficial } from "@/lib/live-events";

const ROLE_LABEL: Record<string, string> = {
  chair: "Chair",
  vice_chair: "Vice chair",
  ranking_member: "Ranking member",
};

/**
 * Everyone on the committee, with a call button, the email or contact form, and
 * the intel briefing. A signed-in member's own state is picked for them (from
 * /api/me), and their own officials move to the top: offices weigh their own
 * constituents most.
 */
export function CommitteeCallList({ officials, chamberLabel }: { officials: CommitteeOfficial[]; chamberLabel: string }) {
  const [state, setState] = useState("");
  const states = useMemo(() => [...new Set(officials.map((o) => o.state))].sort(), [officials]);

  useEffect(() => {
    let live = true;
    fetch("/api/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((me: { state?: string | null } | null) => {
        if (live && me?.state && /^[A-Z]{2}$/.test(me.state)) setState((s) => s || me.state!);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const mine = officials.filter((o) => o.state === state);
  const rest = officials.filter((o) => o.state !== state);

  return (
    <section aria-labelledby="call-list" className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="call-list" className="text-xl font-bold">
            Call the committee
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            {officials.length} {chamberLabel}. Tap a number to call. If one of yours is on the list, start there.
          </p>
        </div>
        <label className="text-xs text-zinc-400">
          Your state{" "}
          <select
            value={state}
            onChange={(e) => setState(e.target.value)}
            className="ml-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm text-zinc-100"
          >
            <option value="">Pick</option>
            {states.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>

      {state && mine.length === 0 && (
        <p className="mt-3 rounded-md border border-zinc-800 bg-zinc-950/40 p-3 text-sm text-zinc-300">
          None of your own {chamberLabel} sit on this committee. Your own two still count most: use the one-click email above to reach them,
          then call anyone below.
        </p>
      )}

      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {[...mine, ...rest].map((o) => (
          <OfficialCard key={o.id} o={o} yours={o.state === state} />
        ))}
      </ul>
    </section>
  );
}

function OfficialCard({ o, yours }: { o: CommitteeOfficial; yours: boolean }) {
  const tel = telHref(o.phone);
  const party = partyLetter(o.party);
  const roleLabel = ROLE_LABEL[o.committee_role];
  return (
    <li
      className={`flex flex-col gap-3 rounded-lg border p-3 ${
        yours ? "border-emerald-500 bg-emerald-950/30 ring-1 ring-emerald-600" : "border-zinc-800 bg-zinc-950/40"
      }`}
    >
      <div className="flex items-center gap-3">
        <OfficialAvatar name={o.full_name} portraitUrl={o.portrait_url} size="lg" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {yours && (
              <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-zinc-950">
                Yours
              </span>
            )}
            {roleLabel && (
              <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-zinc-950">
                {roleLabel}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate font-semibold text-zinc-100">{o.full_name}</p>
          <p className="text-xs text-zinc-400">
            {party ? `${party}-` : ""}
            {o.state}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {tel && (
          <a
            href={tel}
            className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
          >
            📞 Call {o.phone}
          </a>
        )}
        <EmailOfficialButton
          official={{ id: o.id, name: o.full_name, role: o.role, state: o.state, email: o.email, website: o.website }}
          context={{ kind: "legislator" }}
          source="live_event"
          variant="chip"
        />
        <Link
          href={`/legislators/${o.id}/briefing`}
          className="rounded-md border border-emerald-700 px-2.5 py-1 text-xs font-semibold text-emerald-300 hover:border-emerald-500"
          title="Intel briefing: record, stance, leverage, action plan"
        >
          ◉ Intel brief →
        </Link>
      </div>
    </li>
  );
}
