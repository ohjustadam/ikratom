/**
 * The "already sent" lock: one letter per official per campaign, per round.
 *
 * A member's send to an official locks that official, for that campaign,
 * until one of these happens:
 *   - the official's email changes after the send (PJ, 2026-11-13: three
 *     Michigan letters bounced off wrong addresses that were fixed next day;
 *     legislators.email_changed_at, migration 0322);
 *   - a campaign admin or leader starts a new round after the send
 *     (PJ round 5, idea 6; campaigns.round_started_at, migration 0347);
 *   - 60 days pass (round 5, idea 5: a second round on a stalled bill);
 *   - the campaign's bill records a new action after the send, once the send
 *     is a week old, so a bill that moves daily in session can't turn the
 *     campaign into a daily mailing (idea 5; bills.last_action_at).
 *
 * Before 2026-12-08 a one-off send locked for 7 days and a batch send locked
 * forever, so the page could offer officials the batch then refused. Both
 * paths and the progress badges now use this one rule.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

const DAY_MS = 24 * 3600 * 1000;
/** A send this old no longer locks: the campaign is open for a second round. */
export const ROUND_DAYS = 60;
/** The floor under the bill-moved reopen. */
export const MIN_RESEND_DAYS = 7;
/** How far back a send can still lock. */
export const LOCK_LOOKBACK_MS = ROUND_DAYS * DAY_MS;

export type CooldownSend = { legislator_id: string | null; sent_at: string };

export type RoundContext = {
  /** campaigns.round_started_at */
  roundStartedAt: string | null;
  /** bills.last_action_at for the campaign's bill */
  billLastActionAt: string | null;
};

const NO_ROUND: RoundContext = { roundStartedAt: null, billLastActionAt: null };
const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);

/** Does this send still lock its official? */
export function sendStillLocks(
  sentAt: string,
  emailChangedAt: string | null | undefined,
  ctx: RoundContext = NO_ROUND,
  now = Date.now(),
): boolean {
  const sent = ms(sentAt);
  if (!Number.isFinite(sent)) return false;
  if (ms(emailChangedAt) > sent) return false;
  if (ms(ctx.roundStartedAt) > sent) return false;
  if (now - sent >= ROUND_DAYS * DAY_MS) return false;
  if (ms(ctx.billLastActionAt) > sent && now - sent >= MIN_RESEND_DAYS * DAY_MS) return false;
  return true;
}

/** Officials still locked, from this member's sends on one campaign. */
export function coolingTargets(
  sends: CooldownSend[],
  emailChangedAt: Map<string, string | null>,
  ctx: RoundContext = NO_ROUND,
  now = Date.now(),
): Set<string> {
  const out = new Set<string>();
  for (const s of sends) {
    if (!s.legislator_id) continue;
    if (sendStillLocks(s.sent_at, emailChangedAt.get(s.legislator_id), ctx, now)) out.add(s.legislator_id);
  }
  return out;
}

/** The member-facing reason a send was refused. */
export const LOCKED_MESSAGE =
  "You already sent this campaign to everyone selected. You can write to them again in 60 days, as soon as the bill moves, or when the campaign starts a new round.";

/** email_changed_at for the given officials. A read error just means "no change known". */
export async function emailChangeTimes(supabase: SupabaseClient, ids: string[]): Promise<Map<string, string | null>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return new Map();
  const { data } = await supabase.from("legislators").select("id, email_changed_at").in("id", unique);
  return new Map(
    ((data ?? []) as { id: string; email_changed_at: string | null }[]).map((r) => [r.id, r.email_changed_at]),
  );
}

/** The campaign's round start and its bill's last action. A read error means "no reopen known". */
export async function roundContext(supabase: SupabaseClient, campaignId: string): Promise<RoundContext> {
  const { data: c } = await supabase
    .from("campaigns")
    .select("round_started_at, bill_id")
    .eq("id", campaignId)
    .maybeSingle();
  const row = (c ?? null) as { round_started_at: string | null; bill_id: string | null } | null;
  if (!row) return NO_ROUND;
  let billLastActionAt: string | null = null;
  if (row.bill_id) {
    const { data: b } = await supabase.from("bills").select("last_action_at").eq("id", row.bill_id).maybeSingle();
    billLastActionAt = (b as { last_action_at: string | null } | null)?.last_action_at ?? null;
  }
  return { roundStartedAt: row.round_started_at, billLastActionAt };
}

/** Officials this member can't write to again yet on this campaign. */
export async function lockedTargets(
  supabase: SupabaseClient,
  userId: string,
  campaignId: string,
): Promise<{ locked: Set<string>; sends: CooldownSend[] }> {
  const since = new Date(Date.now() - LOCK_LOOKBACK_MS).toISOString();
  const [{ data }, ctx] = await Promise.all([
    supabase
      .from("campaign_actions")
      .select("legislator_id, sent_at")
      .eq("user_id", userId)
      .eq("campaign_id", campaignId)
      .gte("sent_at", since)
      .order("sent_at", { ascending: false }),
    roundContext(supabase, campaignId),
  ]);
  const sends = (data ?? []) as CooldownSend[];
  const changed = await emailChangeTimes(supabase, sends.map((s) => s.legislator_id ?? ""));
  return { locked: coolingTargets(sends, changed, ctx), sends };
}
