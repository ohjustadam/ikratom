import { renderMarkdown, mdToPlainText } from "@/lib/markdown";
import { SITE } from "./state-hub-types";
import { getStateHub } from "./state-hub-legislative";
export async function stateCtx1(input: { code: unknown; codeUpper: string; stateName: string }) {
  const { code, codeUpper, stateName } = input;
  const {
    stateStatus,
    statusBillHrefs,
    allBills,
    meetings,
    pastMeetings,
    votes = [],
    alerts,
    campaigns,
    briefing,
    news,
    takebackBill,
    threatStats,
    stateClusters,
    stateOperators,
  } = await getStateHub(codeUpper);
  const actionableThreatCount =
    threatStats.active_opponent +
    threatStats.hostile_decision_maker +
    threatStats.flippable_target +
    threatStats.champion +
    threatStats.sympathetic_ally;
  // Freshness cut over the snapshot's resolved event dates — live now()
  // so a cached snapshot never holds an alert past its 30-day window.
  const STATE_FRESH_DAYS = 30;
  const STATE_FRESH_MS = STATE_FRESH_DAYS * 86_400_000;
  const freshAlerts = alerts.filter((a) =>
    Date.now() - new Date(a.event_at).getTime() <= STATE_FRESH_MS
  ).slice(0, 10);
  // Bucket bills: county/municipal-scope active fights surface FIRST
  // because they're concrete + actionable (a vote is happening soon
  // in your county vs an abstract state-bill-in-committee). State-scope
  // bills are split into "moving recently" (last 90 days) vs "tracked
  // but quiet" so the page doesn't drown a hot local fight under a
  // pile of stale state-scope bills.
  const RECENT_STATE_DAYS = 90;
  const recentCutoff = Date.now() - RECENT_STATE_DAYS * 86_400_000;
  const localFights = allBills.filter(b => b.scope === "county" || b.scope === "municipal");
  const movingStateBills = allBills.filter(b =>
    b.scope === "state"
    && b.last_action_at != null
    && new Date(b.last_action_at).getTime() >= recentCutoff
  );
  const quietStateBills = allBills.filter(b =>
    b.scope === "state"
    && (b.last_action_at == null || new Date(b.last_action_at).getTime() < recentCutoff)
  );
  const totalSignals = allBills.length
    + meetings.length
    + pastMeetings.length
    + freshAlerts.length
    + campaigns.length;
  // Schema.org WebPage with CollectionPage mainEntity — describes this
  // as a state-policy hub for AI summarizers and search engines. The
  // mainEntity carries the actual content classification so AI agents
  // can answer 'what's happening with kratom in TX?' by citing us.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: `Kratom policy in ${stateName}`,
    description: `Every active kratom-policy signal we're tracking for ${stateName}: bills, hearings, municipal meetings, alerts, campaigns.`,
    url: `${SITE}/states/${codeUpper}`,
    inLanguage: "en-US",
    isAccessibleForFree: true,
    isPartOf: { "@type": "WebSite", name: "iKratom", url: SITE },
    about: {
      "@type": "AdministrativeArea",
      name: stateName,
      identifier: codeUpper,
      addressCountry: "US",
    },
    mainEntity: {
      "@type": "CollectionPage",
      numberOfItems: totalSignals,
      itemListElement: [
        ...(allBills.slice(0, 5).map((b: { id: string; bill_number: string; title: string | null }) => ({
          "@type": "Legislation",
          name: `${codeUpper} ${b.bill_number}`,
          description: b.title?.slice(0, 200),
          url: `${SITE}/bills/${b.id}`,
          legislationJurisdiction: { "@type": "AdministrativeArea", name: stateName },
        }))),
        ...(meetings.slice(0, 5).map((m: { id: string; locality: string | null; body_name: string | null; meeting_at: string }) => ({
          "@type": "Event",
          name: `${m.locality ?? codeUpper} ${m.body_name ?? "meeting"}`,
          startDate: m.meeting_at,
          url: `${SITE}/meetings/${m.id}`,
        }))),
      ],
    },
  };
  // Folded AI field briefing (state_briefings) — narrative prose + Kokoro
  // Listen, rendered inline so /briefings/state/[code] can redirect here.
  // The LIVE sections above/below are the actionable meat; this is context.
  const b = briefing;
  const briefingMd = b?.body_md
    ? (b.manual_addendum_md ? `${b.manual_addendum_md}\n\n---\n\n${b.body_md}` : b.body_md)
    : "";
  const briefingHtml = briefingMd ? renderMarkdown(briefingMd) : "";
  const briefingText = briefingMd ? mdToPlainText(briefingMd) : "";
  return { code, codeUpper, stateName, stateStatus, statusBillHrefs, meetings, pastMeetings, votes, alerts, campaigns, briefing, news, takebackBill, threatStats, stateClusters, stateOperators, actionableThreatCount, freshAlerts, localFights, movingStateBills, quietStateBills, totalSignals, jsonLd, b, briefingHtml, briefingText };
}
export type stateStage1 = Awaited<ReturnType<typeof stateCtx1>>;