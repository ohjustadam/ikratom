/**
 * The link report (Share it v2, owner ask 2026-11-28): after a member shares a
 * link, show every part of iKratom that one link touches, which of them we
 * already have, and what the member can do right now. Pure, so tests pin it;
 * modules/link-box/breakdown.ts does the lookups.
 */

/** have = it exists, here it is · new = it will exist once a moderator approves · asked = a person will decide · none = not yet. */
export type PartState = "have" | "new" | "asked" | "none";

export type BreakdownPart = {
  key: "story" | "alert" | "bill" | "campaign" | "meeting" | "officials" | "discussion" | "state" | "share";
  icon: string;
  label: string;
  state: PartState;
  detail: string;
  href?: string;
  /** Button text when the member can act on this part now. */
  action?: string;
};

export type Breakdown = { parts: BreakdownPart[]; have: number; actions: number };

export type BreakdownInput = {
  /** existing = we already had it; pending = waiting for review; added = the member just sent it in; new = looked, not sent yet. */
  mode: "existing" | "pending" | "added" | "new";
  story?: { id: string; title: string } | null;
  alert?: { id: string; approved: boolean } | null;
  bill?: { id: string; label: string; status: string | null; local: boolean; officials: number } | null;
  campaigns: { slug: string; title: string }[];
  /** A held draft was made, or the member asked for a campaign. */
  campaignAsked?: boolean;
  meeting?: { id: string; when: string; body: string | null } | null;
  watch?: { place: string } | null;
  discussion?: { href: string; posts: number } | null;
  state?: string | null;
};

const STATE_RE = /^[A-Z]{2}$/;

export function assembleBreakdown(i: BreakdownInput): Breakdown {
  const parts: BreakdownPart[] = [];
  const later = i.mode === "added" || i.mode === "pending";

  parts.push(i.story
    ? { key: "story", icon: "📰", label: "News story", state: "have", detail: i.story.title, href: `/news/${i.story.id}` }
    : { key: "story", icon: "📰", label: "News story", state: "none", detail: "Not in our news feed." });

  if (i.alert?.approved) {
    parts.push({ key: "alert", icon: "🚨", label: "Intel alert", state: "have", detail: "Members can read it now.", href: `/alerts/${i.alert.id}` });
  } else if (later || i.alert) {
    parts.push({ key: "alert", icon: "🚨", label: "Intel alert", state: "new", detail: "A moderator checks it first, usually within a few hours." });
  } else {
    parts.push({ key: "alert", icon: "🚨", label: "Intel alert", state: "none", detail: i.mode === "new" ? "Press Share it to send it in." : "No alert about it." });
  }

  parts.push(i.bill
    ? { key: "bill", icon: "📜", label: "Bill or ordinance", state: "have", detail: `${i.bill.label}${i.bill.status ? ` · ${i.bill.status}` : ""}`, href: `/bills/${i.bill.id}` }
    : { key: "bill", icon: "📜", label: "Bill or ordinance", state: "none", detail: "No bill we track is named." });

  if (i.campaigns.length) {
    const c = i.campaigns[0];
    parts.push({ key: "campaign", icon: "✉️", label: "Letter campaign", state: "have",
      detail: i.campaigns.length > 1 ? `${c.title} (+${i.campaigns.length - 1} more)` : c.title,
      href: `/campaigns/${c.slug}`, action: "Send your letter" });
  } else if (i.campaignAsked) {
    parts.push({ key: "campaign", icon: "✉️", label: "Letter campaign", state: "asked", detail: "A moderator will decide whether to start one." });
  } else {
    parts.push({ key: "campaign", icon: "✉️", label: "Letter campaign", state: "none", detail: "No letter to send yet." });
  }

  if (i.meeting) {
    parts.push({ key: "meeting", icon: "🏛️", label: "Hearing or vote", state: "have",
      detail: `${i.meeting.body ?? "Public meeting"} · ${i.meeting.when}`, href: `/meetings/${i.meeting.id}`, action: "Plan to go or watch" });
  } else if (i.watch) {
    parts.push({ key: "meeting", icon: "🏛️", label: "Hearing or vote", state: "have",
      detail: `A vote is pending in ${i.watch.place}. We're looking for the date.` });
  } else {
    parts.push({ key: "meeting", icon: "🏛️", label: "Hearing or vote", state: "none", detail: "No hearing or vote on our calendar." });
  }

  const st = i.state && STATE_RE.test(i.state) ? i.state : null;
  if (i.bill?.local && i.bill.officials > 0) {
    parts.push({ key: "officials", icon: "👥", label: "Who decides", state: "have",
      detail: `${i.bill.officials} local official${i.bill.officials === 1 ? "" : "s"}, with how to reach them.`, href: `/bills/${i.bill.id}`, action: "Email who decides" });
  } else if (st) {
    parts.push({ key: "officials", icon: "👥", label: "Who decides", state: "have", detail: `Your ${st} lawmakers and how to reach them.`, href: `/states/${st}`, action: "Email who decides" });
  } else {
    parts.push({ key: "officials", icon: "👥", label: "Who decides", state: "none", detail: "We couldn't tell which state it's about." });
  }

  parts.push(i.discussion
    ? { key: "discussion", icon: "💬", label: "Discussion", state: "have", detail: `${i.discussion.posts} post${i.discussion.posts === 1 ? "" : "s"} in the forum.`, href: i.discussion.href, action: "Join in" }
    : { key: "discussion", icon: "💬", label: "Discussion", state: "none", detail: "No forum thread yet." });

  parts.push(st
    ? { key: "state", icon: "🗺️", label: "State page", state: "have", detail: `Everything on kratom in ${st}.`, href: `/states/${st}` }
    : { key: "state", icon: "🗺️", label: "State page", state: "none", detail: "No single state." });

  const ours = parts.find((p) => p.state === "have" && p.href && (p.key === "alert" || p.key === "story" || p.key === "bill"));
  if (ours) parts.push({ key: "share", icon: "🔗", label: "Pass it on", state: "have", detail: "Send other people our page for it.", href: ours.href, action: "Share our link" });

  return {
    parts,
    have: parts.filter((p) => p.state === "have" && p.key !== "share").length,
    actions: parts.filter((p) => p.action).length,
  };
}

/** A member's optional note: no control characters, one line, at most 280 characters, or null. */
export function cleanNote(raw: unknown): string | null {
  const s = String(raw ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 280);
  return s.length ? s : null;
}
