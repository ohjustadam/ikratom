"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { assertNotReadOnly } from "@/lib/read-only-mode";
import { decideLink, isOwnSite } from "@/lib/link-box";
import { cleanNote, type Breakdown } from "@/lib/link-breakdown";
import { billDisplayStatus } from "@/lib/bill-status";
import { liveCampaignsFor, type LiveCampaign } from "@/modules/news/story-campaigns";
import { inspectLink } from "./inspect";
import { findBillFor, findExisting, type FullBill } from "./lookup";
import { readLink } from "./classify";
import { addNewLink } from "./create";
import { loadBreakdown, type BreakdownContext } from "./breakdown";
import { bump } from "./telemetry";
import { joinPending, recordRequestOnLive } from "./sharers";
import { lookMedia, type MediaAnswer } from "./media";

/**
 * The smart link box (owner ask 2026-11-25; v2 2026-11-28): a member pastes or
 * shares a link, and the site says either "we already have this, here it is"
 * or "thanks, it's new, we're adding it", with a link report of every part of
 * iKratom the link touches and what they can do now.
 *
 * checkLink only looks. shareLink looks again (never trusting the client) and
 * adds the link only when nothing matched. A link already waiting for review
 * records the member as a co-sharer, so they get credit and the outcome too.
 * Signed-in members only. Limits: 30 looks an hour per member and 60 a day per
 * network, because each look fetches an outside page; 6 new links an hour and
 * 20 a day per member. Every answer bumps a daily counter (telemetry.ts).
 */
type BillCard = { id: string; label: string; status: string | null };
type Report = { breakdown?: Breakdown };
export type ShareOptions = { requestCampaign?: boolean; note?: string };
export type LinkBoxResult =
  | { status: "invalid" | "signin" | "busy" | "error"; message: string }
  | ({ status: "existing"; what: "story"; story: { id: string; title: string; source: string | null }; campaigns: LiveCampaign[]; requested?: boolean } & Report)
  | ({ status: "existing"; what: "alert"; alert: { id: string; title: string }; campaigns: LiveCampaign[]; requested?: boolean } & Report)
  | ({ status: "existing"; what: "pending"; joined: boolean; requested: boolean } & Report)
  | { status: "existing"; what: "seen" }
  | ({ status: "existing"; what: "bill"; bill: BillCard; campaigns: LiveCampaign[]; requested?: boolean } & Report)
  | { status: "existing"; what: "ours"; path: string }
  | ({ status: "new"; bill: BillCard | null; campaigns: LiveCampaign[] } & Report)
  | { status: "not_kratom" }
  | MediaAnswer
  | ({ status: "added"; bill: BillCard | null; campaigns: LiveCampaign[]; draft: boolean; requested: boolean } & Report);

const INVALID = "That doesn't look like a web link. Copy the link from the address bar and paste it here.";
const BUSY = "You've shared a lot today. Thank you! Please try again a little later.";

const card = (b: FullBill): BillCard => ({ id: b.id, label: `${b.state} ${b.bill_number}`, status: billDisplayStatus(b) });

async function look(raw: string, mode: "check" | "share", opts: ShareOptions = {}): Promise<LinkBoxResult> {
  const m = mode === "check" ? "look" : "share";
  const input = String(raw ?? "").slice(0, 2000).trim();
  if (!/https?:\/\/\S+\.\S+/i.test(input)) { await bump("invalid", m); return { status: "invalid", message: INVALID }; }

  const userClient = await createClient();
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) { await bump("signin", m); return { status: "signin", message: "Sign in to share a link. It's free." }; }

  if (!(await checkRateLimit(`link-box:look:user:${user.id}`, 30, 3_600))
    || !(await checkRateLimit(`link-box:look:ip:${await getClientIp()}`, 60, 86_400))) {
    await bump("busy", m);
    return { status: "busy", message: BUSY };
  }

  const ownUrl = input.match(/https?:\/\/\S+/i)?.[0] ?? "";
  if (isOwnSite(ownUrl)) {
    try { const path = new URL(ownUrl).pathname.slice(0, 300) || "/"; await bump("ours", m); return { status: "existing", what: "ours", path }; } catch { /* fall through */ }
  }

  // A video or podcast show goes to the library, not the news (video library v2).
  const media = await lookMedia(createServiceRoleClient(), ownUrl, mode, user.id);
  if (media) { await bump(media.outcome, m, media.outcome === "error_save" ? { stage: "save_media", url: ownUrl } : undefined); return media.answer; }

  const ins = await inspectLink(input);
  if (!ins) { await bump("invalid", m, { stage: "inspect", detail: "link could not be read", url: ownUrl }); return { status: "invalid", message: INVALID }; }

  const asked = mode === "share" && opts.requestCampaign === true;
  const note = mode === "share" ? cleanNote(opts.note) : null;
  const sb = createServiceRoleClient();
  const report = (c: BreakdownContext) => loadBreakdown(sb, c);
  const verdict = decideLink(await findExisting(sb, ins));

  if (verdict.kind === "story") {
    const s = verdict.story;
    const campaigns = await liveCampaignsFor(sb, { billId: s.bill_id, state: s.state });
    if (asked && !campaigns.length) await bump("campaign_request", m, { stage: "request_on_story", detail: `story ${s.id}`, url: ins.publisherUrl });
    await bump("existing_story", m);
    return { status: "existing", what: "story", story: { id: s.id, title: s.title, source: s.source_name }, campaigns, requested: asked && !campaigns.length,
      breakdown: await report({ mode: "existing", story: { id: s.id, title: s.title }, billId: s.bill_id, state: s.state, campaigns, campaignAsked: asked }) };
  }
  if (verdict.kind === "alert") {
    const a = verdict.alert;
    const ctx = { billId: a.bill_id, state: a.locality, place: a.specific_locality ?? null };
    if (a.moderation_status !== "approved") {
      const joined = mode === "share" ? await joinPending(sb, a, user.id, asked, note) : false;
      await bump(joined ? "shared_again" : "existing_pending", m);
      return { status: "existing", what: "pending", joined, requested: asked,
        breakdown: await report({ mode: "pending", alert: { id: a.id, approved: false }, ...ctx, campaigns: [], campaignAsked: asked }) };
    }
    const campaigns = await liveCampaignsFor(sb, { billId: a.bill_id, state: a.locality });
    const requested = asked && !campaigns.length && !a.campaign_id;
    if (requested) { await recordRequestOnLive(sb, a.id, user.id, note); await bump("campaign_request", m, { stage: "request_on_alert", detail: `alert ${a.id}` }); }
    await bump("existing_alert", m);
    return { status: "existing", what: "alert", alert: { id: a.id, title: a.title }, campaigns, requested,
      breakdown: await report({ mode: "existing", alert: { id: a.id, approved: true }, ...ctx, campaigns, campaignAsked: requested }) };
  }
  if (verdict.kind === "seen") { await bump("existing_seen", m); return { status: "existing", what: "seen" }; }
  if (verdict.kind === "bill") {
    const b = verdict.bill as FullBill;
    const campaigns = await liveCampaignsFor(sb, { billId: b.id, state: b.state });
    if (asked && !campaigns.length) await bump("campaign_request", m, { stage: "request_on_bill", detail: `bill ${b.id}`, url: ins.publisherUrl });
    await bump("existing_bill", m);
    return { status: "existing", what: "bill", bill: card(b), campaigns, requested: asked && !campaigns.length,
      breakdown: await report({ mode: "existing", bill: card(b), state: b.state, campaigns, campaignAsked: asked }) };
  }

  // Nothing matched: the link is new.
  if (mode === "check") {
    const bill = await findBillFor(sb, ins);
    const campaigns = bill ? await liveCampaignsFor(sb, { billId: bill.id }) : [];
    await bump("looked_new", m);
    return { status: "new", bill: bill ? card(bill) : null, campaigns,
      breakdown: await report({ mode: "new", bill: bill ? card(bill) : null, state: bill?.state ?? null, campaigns }) };
  }
  return addIt({ userClient, userId: user.id, sb, ins, asked, note, report });
}

async function addIt(a: {
  userClient: Awaited<ReturnType<typeof createClient>>; userId: string; sb: ReturnType<typeof createServiceRoleClient>;
  ins: NonNullable<Awaited<ReturnType<typeof inspectLink>>>; asked: boolean; note: string | null;
  report: (c: BreakdownContext) => Promise<Breakdown>;
}): Promise<LinkBoxResult> {
  const { userClient, userId, sb, ins, asked, note } = a;
  const ro = await assertNotReadOnly();
  if (ro) { await bump("error_read_only", "share"); return { status: "error", message: ro }; }
  const { data: profile } = await userClient.from("profiles").select("username, state").eq("id", userId).maybeSingle();
  const p = (profile ?? { username: null, state: null }) as { username: string | null; state: string | null };

  const reading = await readLink({ url: ins.publisherUrl, ...ins.meta });
  if (reading.fallback) await bump("ai_fallback", "share", { stage: "read", detail: "AI reading timed out; keyword fallback used", url: ins.publisherUrl });
  // Only turn a link away when we could read the page and it isn't about kratom.
  if (!reading.kratom && ins.meta.title) { await bump("not_kratom", "share", { url: ins.publisherUrl }); return { status: "not_kratom" }; }

  if (!(await checkRateLimit(`link-box:new:user:${userId}`, 6, 3_600)) || !(await checkRateLimit(`link-box:new:day:${userId}`, 20, 86_400))) {
    await bump("busy", "share");
    return { status: "busy", message: BUSY };
  }

  const bill = await findBillFor(sb, ins, reading.locality);
  const r = await addNewLink({ userClient, userId, profile: p, ins, reading, bill, request: { campaign: asked, note } });
  if (!r.ok) { await bump("error_save", "share", { stage: "save", detail: r.detail ?? r.error, url: ins.publisherUrl }); return { status: "error", message: r.error }; }

  revalidatePath("/admin/intel-queue");
  if (r.added.draft) revalidatePath("/admin/campaigns/pending");
  await bump(r.added.draft ? "added_draft" : "added", "share");
  const campaigns = bill ? await liveCampaignsFor(sb, { billId: bill.id }) : [];
  return { status: "added", bill: bill ? card(bill) : null, draft: r.added.draft, requested: asked, campaigns,
    breakdown: await a.report({ mode: "added", alert: { id: r.added.tipId, approved: false }, bill: bill ? card(bill) : null,
      state: r.added.locality, campaigns, campaignAsked: asked || r.added.draft }) };
}

/** Look only: is this link already on iKratom? Used when a link arrives from the share sheet. */
export async function checkLink(raw: string): Promise<LinkBoxResult> {
  try { return await look(raw, "check"); } catch (e) {
    await bump("error_unexpected", "look", { stage: "check", detail: String((e as Error)?.message ?? e) });
    return { status: "error", message: "Something went wrong. Please try again." };
  }
}

/** The "Share it" button: look, and add the link only if it is new. */
export async function shareLink(raw: string, opts: ShareOptions = {}): Promise<LinkBoxResult> {
  try { return await look(raw, "share", opts); } catch (e) {
    await bump("error_unexpected", "share", { stage: "share", detail: String((e as Error)?.message ?? e) });
    return { status: "error", message: "Something went wrong. Please try again." };
  }
}
